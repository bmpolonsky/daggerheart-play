import assert from 'node:assert/strict';
import { afterEach, test, vi } from 'vitest';
import { isOptimizableImageType, optimizeImageForStorage, webpFileName } from '../../src/core/images/optimizeImage';

test('only raw JPEG and PNG uploads enter the WebP optimization pipeline', () => {
  assert.equal(isOptimizableImageType('image/png'), true);
  assert.equal(isOptimizableImageType('image/jpeg'), true);
  assert.equal(isOptimizableImageType('image/webp'), false);
  assert.equal(isOptimizableImageType('image/avif'), false);
  assert.equal(isOptimizableImageType('image/gif'), false);
  assert.equal(isOptimizableImageType('image/svg+xml'), false);
});

test('optimized image names become stable WebP names', () => {
  assert.equal(webpFileName('large.scene.PNG'), 'large.scene.webp');
  assert.equal(webpFileName('portrait'), 'portrait.webp');
});

afterEach(() => vi.unstubAllGlobals());

test('portrait optimization resizes large WebP but preserves an already compact WebP byte for byte', async () => {
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: vi.fn() }),
    toBlob: (cb: (blob: Blob) => void) => cb(new Blob(['compressed'], { type: 'image/webp' })) };
  const close = vi.fn();
  const bitmap = { width: 3072, height: 1536, close };
  vi.stubGlobal('document', { createElement: () => canvas });
  const decode = vi.fn(async () => bitmap);
  vi.stubGlobal('createImageBitmap', decode);
  const source = new Blob(['original'], { type: 'image/webp' });
  const result = await optimizeImageForStorage(source, 'portrait.webp', { maxDimension: 1024, resizeWebp: true });
  assert.equal(result.optimized, true);
  assert.equal(canvas.width, 1024);
  assert.equal(canvas.height, 512);
  assert.equal(await result.blob.text(), 'compressed');
  bitmap.width = 1024;
  bitmap.height = 512;
  const compact = await optimizeImageForStorage(source, 'portrait.webp', { maxDimension: 1024, resizeWebp: true });
  assert.equal(compact.blob, source);
  assert.equal(compact.optimized, false);
  assert.equal(close.mock.calls.length, 2);
  // Normal image assets still keep already-encoded WebP untouched.
  assert.equal((await optimizeImageForStorage(source, 'scene.webp')).blob, source);
  assert.equal(decode.mock.calls.length, 2);
});

test('portrait encoding failure rejects rather than sending the original; other images retain their fallback', async () => {
  const bitmap = { width: 2304, height: 1536, close: vi.fn() };
  vi.stubGlobal('createImageBitmap', async () => bitmap);
  vi.stubGlobal('document', { createElement: () => ({
    getContext: () => ({ drawImage() {} }),
    toBlob: (callback: (blob: Blob | null) => void) => callback(null)
  }) });
  const source = new Blob(['original'], { type: 'image/png' });
  await assert.rejects(optimizeImageForStorage(source, 'portrait.png', {
    maxDimension: 1024, resizeWebp: true, failureMessage: 'Portrait compression failed'
  }), /Portrait compression failed/);
  assert.equal((await optimizeImageForStorage(source, 'map.png')).blob, source);
  assert.equal(bitmap.close.mock.calls.length, 2);
});
