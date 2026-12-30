import assert from 'node:assert/strict';
import { afterEach, test, vi } from 'vitest';
import sharp from 'sharp';
import { hasProcessedImageMarker, markProcessedImage } from '../../src/core/images/imageProcessingMarker';
import { optimizeImageForStorage } from '../../src/core/images/optimizeImage';

afterEach(() => vi.unstubAllGlobals());

for (const format of ['webp', 'jpeg', 'png'] as const) {
  test(`${format} marker binds to bytes and keeps decoded pixels`, async () => {
    const source = await sharp({ create: { width: 32, height: 24, channels: 3, background: '#b97c29' } }).toFormat(format).toBuffer();
    const blob = new Blob([new Uint8Array(source)], { type: `image/${format}` });
    assert.equal(await hasProcessedImageMarker(blob), false);
    const marked = await markProcessedImage(blob);
    assert.equal(await hasProcessedImageMarker(marked), true);
    const bytes = Buffer.from(await marked.arrayBuffer());
    assert.deepEqual(await sharp(bytes).raw().toBuffer(), await sharp(source).raw().toBuffer());
    assert.ok(marked.size > blob.size && marked.size <= blob.size + 48);
    assert.equal(await markProcessedImage(blob, blob.size), blob);
    // A same-sized mutation, even if still decodable, must not qualify.
    bytes[format === 'jpeg' ? bytes.length - 10 : 16] ^= 1;
    assert.equal(await hasProcessedImageMarker(new Blob([new Uint8Array(bytes)], { type: blob.type })), false);
  });
}

test('marker skips re-encoding only while current dimensions and bytes are within budget', async () => {
  const source = await sharp({ create: { width: 32, height: 24, channels: 3, background: '#d8a76c' } }).webp().toBuffer();
  const marked = await markProcessedImage(new Blob([new Uint8Array(source)], { type: 'image/webp' }));
  const encode = vi.fn((cb: (blob: Blob) => void) => cb(new Blob(['small'], { type: 'image/webp' })));
  const bitmap = { width: 32, height: 24, close: vi.fn() };
  vi.stubGlobal('createImageBitmap', async () => bitmap);
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ drawImage() {} }), toBlob: encode }) });
  const options = { maxDimension: 32, maxBytes: 1024, resizeWebp: true, reencodeWebp: true };
  assert.equal((await optimizeImageForStorage(marked, 'renamed.webp', options)).blob, marked);
  assert.equal(encode.mock.calls.length, 0);
  await optimizeImageForStorage(marked, 'renamed.webp', { ...options, maxDimension: 16 });
  assert.equal(encode.mock.calls.length, 1);
  await optimizeImageForStorage(marked, 'renamed.webp', { ...options, maxBytes: 20 });
  assert.equal(encode.mock.calls.length, 2);
});
