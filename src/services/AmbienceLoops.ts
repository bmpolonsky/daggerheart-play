import { playbackIssue, resumeAudio, type AudioIssue } from './audioPlayback';
import { ambience } from '../domain/audio/ambience';
import { layers, positionAt, type BardSnapshot, type Layer } from '../domain/audio/bard';

interface Loop {
  request: AbortController;
  gain: GainNode;
  source: AudioBufferSourceNode;
  start: number;
}

/** HTML media seeks at each wrap. A looping buffer stays on the audio clock
 * across the seam. Decode only active layers and release them on stop. */
export class AmbienceLoops {
  private readonly active = new Map<Layer, Loop>();
  private bus?: { context: AudioContext; output: GainNode };

  constructor(private readonly clock: () => number,
    private readonly report: (key: Layer, issue?: AudioIssue | 'loading') => void) {}

  sync(state: BardSnapshot) {
    for (const key of layers) {
      const start = state.ambience[key].startedAtMs;
      if (this.active.get(key)?.start !== start) this.stop(key);
      if (start !== null && !this.active.has(key)) void this.start(key, start);
    }
    if (!this.active.size) this.close();
  }

  mix(state: BardSnapshot, volume: number, muted: boolean) {
    if (this.bus) this.bus.output.gain.value = muted ? 0 : 1;
    for (const [key, loop] of this.active) {
      loop.gain.gain.value = Math.max(0, Math.min(1, volume * state.ambience[key].volume));
    }
  }

  private async start(key: Layer, start: number) {
    this.report(key, 'loading');
    const request = new AbortController();
    try {
      if (!this.bus) {
        const context = new AudioContext();
        const output = context.createGain();
        output.connect(context.destination);
        this.bus = { context, output };
      }
      const { context, output } = this.bus;
      const source = context.createBufferSource();
      const gain = context.createGain();
      this.active.set(key, { source, gain, request, start });
      source.connect(gain).connect(output);
      // Request playback during the gesture. Browsers may keep resume()
      // pending until the listener explicitly enables audio.
      if (context.state !== 'running') {
        await resumeAudio(context, () => {
          if (!request.signal.aborted) this.report(key, 'blocked');
        });
        if (request.signal.aborted) return;
        this.report(key, 'loading');
      }
      const response = await fetch(ambience[key].url, { signal: request.signal });
      if (!response.ok) throw new Error('Missing ambience');
      const buffer = await context.decodeAudioData(await response.arrayBuffer());
      if (request.signal.aborted) return;
      source.buffer = buffer;
      source.loop = true;
      const offset = positionAt({ startedAtMs: start, position: 0, repeat: true }, this.clock(), buffer.duration);
      source.start(0, offset);
      this.report(key);
    } catch (error) {
      if (!request.signal.aborted) this.report(key, playbackIssue(error));
    }
  }

  stop(key: Layer) {
    const loop = this.active.get(key);
    if (!loop) return;
    this.active.delete(key);
    loop.request.abort();
    if (loop.source.buffer) loop.source.stop();
    loop.source.disconnect();
    loop.gain.disconnect();
    this.report(key);
  }

  close() {
    for (const key of this.active.keys()) this.stop(key);
    if (this.bus) void this.bus.context.close();
    this.bus = undefined;
  }
}
