import assert from 'node:assert/strict';
import { afterEach, test, vi } from 'vitest';
import { isOptimizableImageType, optimizeImageForStorage, STANDARD_IMAGE_OPTIMIZATION, webpFileName } from '../../src/core/images/optimizeImage';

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

test('byte budget recompresses a heavy WebP even at 1024px, preserving resolution first', async () => {
  const qualities: number[] = [];
  const bitmap = { width: 1024, height: 1024, close: vi.fn() };
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: vi.fn() }),
    toBlob: (cb: (blob: Blob) => void, _type: string, quality: number) => {
      qualities.push(quality);
      cb(new Blob([new Uint8Array(quality > 0.60 ? 530000 : 400000)], { type: 'image/webp' }));
    } };
  vi.stubGlobal('document', { createElement: () => canvas });
  vi.stubGlobal('createImageBitmap', async () => bitmap);
  const source = new Blob([new Uint8Array(1354658)], { type: 'image/webp' });
  const options = { maxBytes: 512 * 1024, maxDimension: 1024, resizeWebp: true };
  const result = await optimizeImageForStorage(source, 'heavy.webp', options);
  assert.equal(result.optimized, true);
  assert.equal(result.blob.size, 400000);
  assert.equal(canvas.width, 1024);
  assert.equal(canvas.height, 1024);
  assert.deepEqual(qualities, [0.84, 0.72, 0.60]);
  assert.equal((await optimizeImageForStorage(source, 'map.webp')).blob, source);
  const light = new Blob(['original'], { type: 'image/webp' });
  assert.equal((await optimizeImageForStorage(light, 'compact.webp', options)).blob, light);
  assert.equal(qualities.length, 3);
});

test('portrait budget retries downscaling and never returns an oversize original or result', async () => {
  const sizes: number[] = [];
  let impossible = false;
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: vi.fn() }),
    toBlob: (cb: (blob: Blob) => void) => {
      sizes.push(canvas.width);
      cb(new Blob([new Uint8Array(impossible || canvas.width > 768 ? 600000 : 300000)], { type: 'image/webp' }));
    } };
  vi.stubGlobal('document', { createElement: () => canvas });
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1024, height: 1024, close() {} }));
  const options = { maxBytes: 512 * 1024, maxDimension: 1024, resizeWebp: true, failureMessage: 'Portrait compression failed' };
  const source = new Blob([new Uint8Array(1354658)], { type: 'image/webp' });
  const result = await optimizeImageForStorage(source, 'heavy.webp', options);
  assert.equal(result.blob.size, 300000);
  assert.deepEqual(sizes, [1024, 1024, 1024, 768]);
  impossible = true;
  await assert.rejects(optimizeImageForStorage(source, 'heavy.webp', options), /Portrait compression failed/);
  assert.deepEqual(sizes.slice(4), [1024, 1024, 1024, 768, 512]);
});

test('fresh WebP imports attempt normalization and do not grow a compact file', async () => {
  const bitmap = { width: 1024, height: 1024, close: vi.fn() };
  let encodedSize = 500;
  const encode = vi.fn((cb: (blob: Blob) => void) =>
    cb(new Blob([new Uint8Array(encodedSize)], { type: 'image/webp' })));
  vi.stubGlobal('createImageBitmap', async () => bitmap);
  vi.stubGlobal('document', { createElement: () => ({
    getContext: () => ({ drawImage() {} }), toBlob: encode
  }) });
  const source = new Blob([new Uint8Array(1000)], { type: 'image/webp' });
  const opts = { maxDimension: 3072, maxBytes: 3 * 1024 * 1024, resizeWebp: true, reencodeWebp: true };
  assert.equal((await optimizeImageForStorage(source, 'new.webp', opts)).blob.size, 500);
  encodedSize = 1200;
  assert.equal((await optimizeImageForStorage(source, 'new.webp', opts)).blob, source);
  assert.equal(encode.mock.calls.length, 2);
  assert.equal((await optimizeImageForStorage(source, 'received.webp')).blob, source);
  assert.equal(encode.mock.calls.length, 2);
});

test('fresh animated WebP is not silently flattened into a still image', async () => {
  const header = new Uint8Array(21);
  header.set(new TextEncoder().encode('RIFF'), 0);
  header.set(new TextEncoder().encode('WEBPVP8X'), 8);
  header[20] = 2;
  const source = new Blob([header], { type: 'image/webp' });
  const decode = vi.fn();
  vi.stubGlobal('createImageBitmap', decode);
  vi.stubGlobal('document', {});
  const options = { resizeWebp: true, reencodeWebp: true };
  assert.equal((await optimizeImageForStorage(source, 'animated.webp', options)).blob, source);
  await assert.rejects(optimizeImageForStorage(source, 'animated.webp', { ...options, maxBytes: 10 }));
  assert.equal(decode.mock.calls.length, 0);
});


test('budgeted WebKit imports use JPEG only for opaque images, preserve alpha in PNG, and retain compact WebP', async () => {
  let alpha = 255;
  const encodings: string[] = [];
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1024, height: 1024, close() {} }));
  const context = { drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray([2, 3, 4, alpha]) }) };
  vi.stubGlobal('document', { createElement: () => ({
    getContext: () => context,
    toBlob: (cb: (blob: Blob) => void, type: string) => {
      encodings.push(type);
      cb(new Blob([new Uint8Array(type === 'image/jpeg' ? 100000 : 300000)], { type: type === 'image/webp' ? 'image/png' : type }));
    }
  }) });
  const opts = { maxDimension: 1024, maxBytes: 512 * 1024, resizeWebp: true, reencodeWebp: true };
  const heavy = new Blob([new Uint8Array(1354658)], { type: 'image/webp' });
  const opaque = await optimizeImageForStorage(heavy, 'opaque.webp', opts);
  assert.equal(opaque.blob.type, 'image/jpeg');
  assert.equal(opaque.blob.size, 100000);
  assert.equal(opaque.name, 'opaque.jpg');
  assert.deepEqual(encodings, ['image/webp', 'image/jpeg']);
  alpha = 128;
  const transparent = await optimizeImageForStorage(heavy, 'transparent.webp', opts);
  assert.equal(transparent.blob.type, 'image/png');
  assert.equal(transparent.name, 'transparent.png');
  assert.deepEqual(encodings.slice(2), ['image/webp']);
  const small = new Blob(['compact'], { type: 'image/webp' });
  assert.equal((await optimizeImageForStorage(small, 'small.webp', opts)).blob, small);
});


test('standard imports resize once to 1600px at 80%; the byte ceiling never lowers quality', async () => {
  const attempts: Array<[number, number, string, number]> = [];
  let encodedSize = 800_000;
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage() {} }),
    toBlob: (cb: (blob: Blob) => void, type: string, quality: number) => {
      attempts.push([canvas.width, canvas.height, type, quality]);
      cb(new Blob([new Uint8Array(encodedSize)], { type }));
    } };
  vi.stubGlobal('document', { createElement: () => canvas });
  vi.stubGlobal('createImageBitmap', async () => ({ width: 2400, height: 1600, close() {} }));
  const source = new Blob(['png'], { type: 'image/png' });
  const result = await optimizeImageForStorage(source, 'map.png', STANDARD_IMAGE_OPTIMIZATION);
  assert.equal(result.blob.size, 800_000);
  assert.deepEqual(attempts, [[1600, 1067, 'image/webp', 0.8]]);
  encodedSize = 4 * 1024 * 1024;
  await assert.rejects(optimizeImageForStorage(source, 'map.png', STANDARD_IMAGE_OPTIMIZATION), /3 МиБ/);
  assert.deepEqual(attempts, [[1600, 1067, 'image/webp', 0.8], [1600, 1067, 'image/webp', 0.8]]);
});

test('standard WebKit fallback retains resolution and alpha without quality retries', async () => {
  const attempts: Array<[number, number, string, number]> = [];
  let alpha = 255;
  const canvas = { width: 0, height: 0,
    getContext: () => ({ drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray([2, 3, 4, alpha]) }) }),
    toBlob: (cb: (blob: Blob) => void, type: string, quality: number) => {
      attempts.push([canvas.width, canvas.height, type, quality]);
      cb(new Blob([new Uint8Array(800_000)], { type: type === 'image/webp' ? 'image/png' : type }));
    } };
  vi.stubGlobal('document', { createElement: () => canvas });
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1800, height: 2400, close() {} }));
  const source = new Blob(['png'], { type: 'image/png' });
  assert.equal((await optimizeImageForStorage(source, 'portrait.png', STANDARD_IMAGE_OPTIMIZATION)).blob.type, 'image/jpeg');
  alpha = 128;
  assert.equal((await optimizeImageForStorage(source, 'portrait.png', STANDARD_IMAGE_OPTIMIZATION)).blob.type, 'image/png');
  assert.deepEqual(attempts, [[1200,1600,'image/webp',0.8],[1200,1600,'image/jpeg',0.8],[1200,1600,'image/webp',0.8]]);
});

test('legacy PNG and JPEG retain smaller originals after one attempted pass; new uploads still encode', async () => {
  const bitmap={width:1200,height:900,close(){}};
  const encode=vi.fn((cb:(blob:Blob)=>void)=>cb(new Blob([new Uint8Array(700_000)],{type:'image/webp'})));
  vi.stubGlobal('createImageBitmap',async()=>bitmap);
  vi.stubGlobal('document',{createElement:()=>({getContext:()=>({drawImage(){}}),toBlob:encode})});
  const legacy={...STANDARD_IMAGE_OPTIMIZATION,legacyThresholdBytes:500_000};
  for(const type of ['image/png','image/jpeg']){
    const source=new Blob([new Uint8Array(600_000)],{type});
    const optimized=await optimizeImageForStorage(source,'old',legacy);
    assert.equal(optimized.blob,source);
    assert.equal(optimized.normalized,true);
    const fresh=await optimizeImageForStorage(source,'new',STANDARD_IMAGE_OPTIMIZATION);
    assert.equal(fresh.blob.size,700_000);
    assert.equal(fresh.blob.type,'image/webp');
  }
  assert.equal(encode.mock.calls.length,4);
  bitmap.width=1800;
  const source=new Blob([new Uint8Array(150_000)],{type:'image/png'});
  const wide=await optimizeImageForStorage(source,'wide.png',legacy);
  assert.equal(wide.width,1600);
  assert.equal(wide.blob.size,700_000);
  assert.equal(encode.mock.calls.length,5);
});

test('legacy acceptable animated WebP is hashed as-is without flattening, large animation remains untouched and unmarked', async () => {
  const header=new Uint8Array(21);
  header.set(new TextEncoder().encode('RIFF'),0);
  header.set(new TextEncoder().encode('WEBPVP8X'),8);
  header[20]=2;
  const small=new Blob([header],{type:'image/webp'});
  const big=new Blob([header,new Uint8Array(600_000)],{type:'image/webp'});
  vi.stubGlobal('createImageBitmap',async()=>({width:500,height:400,close(){}}));
  const encode=vi.fn();
  vi.stubGlobal('document',{createElement:encode});
  const options={...STANDARD_IMAGE_OPTIMIZATION,legacyThresholdBytes:500_000};
  assert.equal((await optimizeImageForStorage(small,'small.webp',options)).normalized,true);
  const skipped=await optimizeImageForStorage(big,'big.webp',options);
  assert.equal(skipped.blob,big);
  assert.equal(skipped.normalized,undefined);
  assert.equal(encode.mock.calls.length,0);
});
