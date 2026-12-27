import { mediaDuration } from './localAudio';

// Decode only bounded, known lossless sources. The size of a compressed FLAC
// alone says very little about the size of the PCM it expands to.
const maxSeconds = 180;
const rate = 48000;
const mime = 'audio/webm';

export function losslessInfo(bytes: ArrayBuffer, fileSize: number) {
  const view = new DataView(bytes);
  if (view.byteLength < 42) return;
  let channels: number, sourceRate: number, frames: number;
  if (view.getUint32(0) === 0x664c6143 && (view.getUint32(4) & 0x7fffffff) === 34) {
    // FLAC STREAMINFO: sample rate (20), channels minus one (3), depth (5), sample count (36).
    const format = view.getUint32(18);
    channels = ((format >>> 9) & 7) + 1;
    sourceRate = format >>> 12;
    frames = (format & 15) * 2 ** 32 + view.getUint32(22);
  } else if (view.getUint32(0) === 0x52494646 && view.getUint32(8) === 0x57415645) {
    let offset = 12;
    let stride = 0;
    let count = 0;
    channels = sourceRate = 0;
    while (offset + 8 <= view.byteLength) {
      const tag = view.getUint32(offset);
      const length = view.getUint32(offset + 4, true);
      offset += 8;
      if (offset + length > fileSize) return;
      if (tag === 0x666d7420) {
        if (length < 16 || offset + length > view.byteLength || ![1, 3].includes(view.getUint16(offset, true))) return;
        channels = view.getUint16(offset + 2, true);
        sourceRate = view.getUint32(offset + 4, true);
        stride = view.getUint16(offset + 12, true);
        if (stride * 8 !== channels * view.getUint16(offset + 14, true)) return;
      }
      if (tag === 0x64617461) { count = length; break; }
      offset += length + length % 2;
    }
    frames = count / stride;
  } else return;
  if (![1, 2].includes(channels) || sourceRate < 24000 || sourceRate > 96000 ||
      !Number.isInteger(frames) || frames < sourceRate || frames > maxSeconds * sourceRate) return;
  return { channels, seconds: frames / sourceRate };
}

function encode(input: AudioBuffer, signal?: AbortSignal) {
  return new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
    const worker = new Worker(new URL('./opus.worker.ts', import.meta.url), { type: 'module' });
    const fail = () => finish();
    const timer = setTimeout(fail, 30000);
    function finish(bytes?: Uint8Array<ArrayBuffer>) {
      clearTimeout(timer);
      worker.terminate();
      signal?.removeEventListener('abort', fail);
      if (bytes instanceof Uint8Array) resolve(bytes);
      else reject(Error('Audio conversion unavailable'));
    }
    worker.onerror = fail;
    worker.onmessageerror = fail;
    worker.onmessage = event => finish(event.data);
    signal?.addEventListener('abort', fail, { once: true });
    try {
      // The decoder's PCM is no longer needed on this thread. Transfer
      // ownership rather than copying both full-length channels.
      const planes = Array.from({ length: input.numberOfChannels }, (_, i) => input.getChannelData(i));
      worker.postMessage({ planes, bitrate: planes.length === 2 ? 160000 : 96000 }, planes.map(p => p.buffer));
    } catch { fail(); }
  });
}

async function optimize(file: File, signal?: AbortSignal) {
  try {
    if (signal?.aborted || !new Audio().canPlayType('audio/webm; codecs="opus"')) return file;
    const info = losslessInfo(await file.slice(0, 65536).arrayBuffer(), file.size);
    if (!info) return file;
    const context = new OfflineAudioContext(info.channels, 1, rate);
    const source = await context.decodeAudioData(await file.arrayBuffer());
    if (signal?.aborted || source.numberOfChannels !== info.channels ||
        Math.abs(source.duration - info.seconds) > 1 / rate) return file;
    const { length, duration, numberOfChannels } = source;
    const bytes = await encode(source, signal);
    if (signal?.aborted || bytes.length > file.size * 0.8) return file;
    const output = new File([bytes], file.name.replace(/\.[^.]+$/, '') + '.webm', {
      type: mime, lastModified: file.lastModified
    });
    // Validate both the buffered loop and the media-element seek/stream path.
    const decoded = await context.decodeAudioData(bytes.buffer);
    if (decoded.numberOfChannels !== numberOfChannels || decoded.length !== length) return file;
    const mediaSeconds = await mediaDuration(output);
    return !signal?.aborted && Math.abs(mediaSeconds - duration) <= 0.001 ? output : file;
  } catch {
    return file;
  }
}

// Concurrent uploads should not keep several full-size PCM buffers in memory.
let pending = Promise.resolve();
export function optimizeAudio(file: File, signal?: AbortSignal) {
  const result = pending.then(() => optimize(file, signal));
  pending = result.then(() => undefined);
  return result;
}
