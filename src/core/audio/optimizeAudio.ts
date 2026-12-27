import { mediaDuration } from './localAudio';
import { losslessInfo, type LosslessInfo } from './lossless';

type Report = (fraction: number) => void;
function encode(file: File, info: LosslessInfo, signal?: AbortSignal, report?: Report) {
  return new Promise<Blob>((resolve, reject) => {
    const worker = new Worker(new URL('./opus.worker.ts', import.meta.url), { type: 'module' });
    const fail = () => finish();
    let timer = setTimeout(fail, 30000);
    function finish(blob?: Blob) {
      clearTimeout(timer);
      worker.terminate();
      signal?.removeEventListener('abort', fail);
      if (blob instanceof Blob) resolve(blob);
      else reject(Error('Audio conversion unavailable'));
    }
    worker.onerror = fail;
    worker.onmessageerror = fail;
    worker.onmessage = ({ data }) => {
      if (typeof data !== 'number') return finish(data);
      clearTimeout(timer);
      timer = setTimeout(fail, 30000);
      report?.(data * 0.95);
    };
    signal?.addEventListener('abort', fail, { once: true });
    try { worker.postMessage({ file, info }); } catch { fail(); }
  });
}

async function optimize(file: File, signal?: AbortSignal, report?: Report) {
  try {
    if (signal?.aborted || !new Audio().canPlayType('audio/webm; codecs="opus"')) return file;
    const info = losslessInfo(await file.slice(0, 65536).arrayBuffer(), file.size);
    if (!info || signal?.aborted) return file;
    const encoded = await encode(file, info, signal, report);
    if (signal?.aborted || !encoded.size || encoded.size > file.size * 0.8) return file;
    const output = new File([encoded], file.name.replace(/\.[^.]+$/, '') + '.webm', {
      type: 'audio/webm', lastModified: file.lastModified
    });
    // The worker counts every decoded frame and validates packet timing.
    // Check the final container without decoding the entire track again.
    if (Math.abs((await mediaDuration(output)) - info.seconds) <= .001 && !signal?.aborted) return output;
  } catch { /* Unsupported input or encoder: keep the original. */ }
  return file;
}

let pending = Promise.resolve();
export function optimizeAudio(file: File, signal?: AbortSignal, report?: Report) {
  const result = pending.then(() => optimize(file, signal, report));
  pending = result.then(() => undefined);
  return result;
}
