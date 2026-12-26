// The service worker asks the originating tab for a byte range. It never sees
// credentials, stores the file, or makes a separate network request.
type Waiter = { offset: number; end: number; port: MessagePort };
const listeners = new Map<string, (prefix: Blob) => void>();

export function bufferTrack(id: string, prefix: Blob) {
  listeners.get(id)?.(prefix);
}

export function watchTrack(id: string, mime: string, size: number, ready: (url: string) => void) {
  const worker = navigator.serviceWorker;
  const scope = new URL(import.meta.env.BASE_URL, window.location.origin);
  if (!worker?.controller || worker.controller.scriptURL.split('?')[0] !== new URL('offline-sw.js', scope).href ||
      !Number.isSafeInteger(size) || size <= 0 || !/^audio\/[a-z0-9.+-]+$/i.test(mime)) return;
  const url = new URL('roomstep-audio/' + crypto.randomUUID() + '/' + size + '/' + mime.slice(6), scope).href;
  let bytes: Blob | undefined;
  const waiting = new Set<Waiter>();
  const supply = (item: Waiter) => {
    if (!bytes || bytes.size <= item.offset) return;
    waiting.delete(item);
    item.port.postMessage(bytes.slice(item.offset, Math.min(item.end + 1, item.offset + 256 * 1024)));
    item.port.close();
  };
  const onRequest = (event: MessageEvent) => {
    if (event.source !== worker.controller || event.data?.type !== 'track-range' || event.data.url !== url) return;
    const { offset, end } = event.data;
    const item = { offset, end, port: event.ports[0] };
    waiting.add(item);
    supply(item);
  };
  const update = (prefix: Blob) => {
    if (prefix.size > size || (!bytes && prefix.size === size)) return;
    if (!bytes) ready(url);
    bytes = prefix;
    waiting.forEach(supply);
  };
  listeners.set(id, update);
  worker.addEventListener('message', onRequest);
  return () => {
    if (listeners.get(id) === update) listeners.delete(id);
    worker.removeEventListener('message', onRequest);
    waiting.forEach(({ port }) => { port.postMessage(null); port.close(); });
    waiting.clear();
  };
}
