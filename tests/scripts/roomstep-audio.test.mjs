import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const scope = 'https://play.test/sub/';
const url = scope + 'roomstep-audio/aa-bb/8/wav';
const source = await readFile(new URL('../../public/offline-sw.js', import.meta.url), 'utf8');

function worker(serve) {
  let handle;
  const self = {
    location: new URL(scope), registration: { scope },
    addEventListener(name, fn) { if (name === 'fetch') handle = fn; },
    clients: { get: async id => id === 'player' && { postMessage: serve } }
  };
  runInNewContext(source, { self, URL, Headers, MessageChannel, Response, ReadableStream, Uint8Array, setTimeout, clearTimeout });
  return (range, clientId = 'player', destination = 'audio') => new Promise(resolve => {
    const headers = new Headers(range ? { range } : {});
    handle({ request: { url, method: 'GET', destination, headers }, clientId, respondWith: resolve });
  });
}

test('service worker streams the prefix before the tail, supports seek and never handles another tab’s track', async () => {
  let releaseTail;
  const pending = new Promise(resolve => { releaseTail = resolve; });
  const data = new Blob(['abcdefgh']);
  const read = worker(async ({ url: actual, offset, end }, [port]) => {
    assert.equal(actual, url);
    if (offset >= 4) await pending;
    port.postMessage(data.slice(offset, Math.min(offset + 4, end + 1)));
    port.close();
  });
  const response = await read('bytes=0-');
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), 'bytes 0-7/8');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const reader = response.body.getReader();
  assert.equal(Buffer.from((await reader.read()).value).toString(), 'abcd');
  releaseTail();
  assert.equal(Buffer.from((await reader.read()).value).toString(), 'efgh');
  assert.equal((await reader.read()).done, true);
  assert.equal(await (await read('bytes=2-5')).text(), 'cdef');
  assert.equal(await (await read('bytes=-2')).text(), 'gh');
  assert.equal((await read('bytes=9-')).status, 416);
  assert.equal((await read('', 'unrelated')).status, 404);
  assert.equal((await read('', 'player', 'document')).status, 404);
});

test('stopping a track closes an incomplete stream instead of caching a partial file', async () => {
  const read = worker((_, [port]) => { port.postMessage(null); port.close(); });
  const response = await read('');
  assert.equal(response.status, 200);
  await assert.rejects(response.arrayBuffer(), /Audio buffer unavailable/);
});
