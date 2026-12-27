import { playbackIssue, resumeAudio, type AudioIssue } from './audioPlayback';
import type { DecodedAudio } from 'stb-vorbis';
import { positionAt, type BardSnapshot } from '../domain/audio/bard';
import { mp3Timing, musicBounds } from '../domain/audio/mp3Gapless';

// WebKit can reject Vorbis, while Chromium can retain the last packet's
// padding. Use the Ogg granule length on both, outside the UI thread.
async function decodeVorbis(context: AudioContext, bytes: ArrayBuffer, signal: AbortSignal) {
  const worker = new Worker(new URL('./vorbis.worker.ts', import.meta.url), { type: 'module' });
  const events = new AbortController();
  try {
    const { channels, sampleRate } = await new Promise<DecodedAudio>((resolve, reject) => {
      const fail = () => reject(new Error('Vorbis decode failed'));
      signal.addEventListener('abort', fail, { signal: events.signal });
      worker.onerror = fail;
      worker.onmessage = ({ data }) => data ? resolve(data) : fail();
      worker.postMessage(bytes, [bytes]);
    });
    const audio = context.createBuffer(channels.length, channels[0].length, sampleRate);
    channels.forEach((samples, i) => audio.getChannelData(i).set(samples));
    if (sampleRate === context.sampleRate) return audio;
    const length = Math.round(audio.duration * context.sampleRate);
    const offline = new OfflineAudioContext(channels.length, length, context.sampleRate);
    const node = offline.createBufferSource();
    node.buffer = audio;
    node.connect(offline.destination);
    node.start();
    return offline.startRendering();
  } finally {
    events.abort();
    worker.terminate();
  }
}

export async function decodeMusic(context: AudioContext, source: Blob | string, signal: AbortSignal) {
  let bytes: ArrayBuffer;
  if (typeof source === 'string') {
    const response = await fetch(source, { signal });
    if (!response.ok) throw new Error('Missing music');
    bytes = await response.arrayBuffer();
  } else bytes = await source.arrayBuffer();
  signal.throwIfAborted();
  const timing = mp3Timing(bytes);
  const header = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 35));
  const vorbis = String.fromCharCode(...header).startsWith('OggS')
    && String.fromCharCode(...header.subarray(28)) === '\x01vorbis';
  if (vorbis) {
    try {
      return await decodeVorbis(context, bytes.slice(0), signal);
    } catch {
      // Unsupported channel layout or WASM unavailable: try the native codec.
      signal.throwIfAborted();
    }
  }
  const buffer = await context.decodeAudioData(bytes);
  signal.throwIfAborted();
  const { start, end } = musicBounds(timing, buffer.sampleRate, buffer.length);
  if (start === 0 && end === buffer.length) return buffer;
  // Whole-buffer loop boundaries avoid fractional loopStart rounding in WebKit.
  const track = context.createBuffer(buffer.numberOfChannels, end - start, buffer.sampleRate);
  for (let i = 0; i < buffer.numberOfChannels; i++) {
    track.getChannelData(i).set(buffer.getChannelData(i).subarray(start, end));
  }
  return track;
}

/** Only the active track owns a decoded buffer. The audio clock, not UI
 * updates or HTMLMediaElement end events, handles all subsequent wraps. */
export class BufferedMusic {
  private readonly volume: GainNode;
  private readonly output: GainNode;
  private node?: AudioBufferSourceNode;
  private timer?: ReturnType<typeof setInterval>;
  private revision = 0;
  private anchor = 0;
  private pausedAt = 0;
  readonly duration: number;

  constructor(private context: AudioContext, private track: AudioBuffer,
    private now: () => number, private progress: (time: number) => void,
    private report: (issue?: AudioIssue) => void, private ended: () => void) {
    this.duration = track.duration;
    this.volume = context.createGain();
    this.output = context.createGain();
    this.volume.connect(this.output).connect(context.destination);
  }

  mix(volume: number, muted: boolean) {
    this.volume.gain.value = volume;
    this.output.gain.value = muted ? 0 : 1;
  }

  get position() {
    if (!this.node || this.context.state !== 'running') return this.pausedAt;
    const time = Math.max(0, this.context.currentTime - this.anchor);
    return this.node.loop ? time % this.duration : Math.min(time, this.duration);
  }

  async sync(state: BardSnapshot) {
    this.stop();
    const revision = this.revision;
    const paused = state.startedAtMs === null;
    this.pausedAt = Math.min(state.position, this.duration);
    this.progress(this.pausedAt);
    this.report();
    try {
      if (paused) {
        if (this.context.state === 'running') await this.context.suspend();
      } else {
        // A resume can remain pending until the listener explicitly opts in.
        await resumeAudio(this.context, () => {
          if (revision === this.revision) this.report('blocked');
        });
      }
      if (revision !== this.revision) return;
      this.report();
      const offset = paused ? this.pausedAt : positionAt(state, this.now(), this.duration);
      const node = this.context.createBufferSource();
      node.buffer = this.track;
      node.loopEnd = this.duration;
      node.loop = state.repeat;
      node.connect(this.volume);
      node.onended = () => {
        if (node !== this.node || paused) return;
        this.stop();
        this.pausedAt = this.duration;
        this.progress(this.duration);
        this.ended();
      };
      this.anchor = this.context.currentTime - offset;
      this.node = node;
      node.start(0, offset);
      if (!paused) {
        this.progress(offset);
        this.timer = setInterval(() => this.progress(this.position), 200);
      }
    } catch (error) {
      if (revision === this.revision && !paused) this.report(playbackIssue(error));
    }
  }

  private stop() {
    ++this.revision;
    clearInterval(this.timer);
    if (this.node) {
      this.node.onended = null;
      this.node.stop();
      this.node.disconnect();
      this.node = undefined;
    }
  }

  dispose() {
    this.stop();
    this.volume.disconnect();
    this.output.disconnect();
  }
}
