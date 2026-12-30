import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, test, vi } from 'vitest';
import sharp from 'sharp';
import { optimizedImageSha256 } from '../../src/core/images/optimizedImageHash';
import { optimizeImageForStorage, STANDARD_IMAGE_OPTIMIZATION } from '../../src/core/images/optimizeImage';
import { AssetService } from '../../src/services/AssetService';
import { resetAllStores, sceneTableStore } from '../../src/stores/gameStores';

beforeEach(() => resetAllStores());
afterEach(() => vi.unstubAllGlobals());

function harness() {
  const blobs = new Map<string, Blob>();
  const service = new AssetService({
    get: async id => blobs.get(id) ?? null,
    put: async (id, blob) => { blobs.set(id, blob); },
    delete: async id => { blobs.delete(id); }
  });
  return { blobs, service };
}

for (const format of ['webp','jpeg','png'] as const) {
  test(`${format}: the stored file is the encoder output; SHA-256 in catalog recognizes renamed identical bytes`, async () => {
    const bytes = await sharp({ create: { width: 32, height: 24, channels: 3, background: '#b97c29' } }).toFormat(format).toBuffer();
    const source = new Blob([new Uint8Array(bytes)], { type: `image/${format}` });
    const expected = createHash('sha256').update(bytes).digest('hex');
    const { service, blobs } = harness();
    const encode = vi.fn((callback: (blob: Blob) => void, mime: string) => callback(
      // A Safari fallback may return PNG for the WebP encode request.
      format === 'jpeg' && mime === 'image/webp' ? new Blob(['fake PNG'], { type:'image/png' }) : source
    ));
    vi.stubGlobal('createImageBitmap', async () => ({ width: 32, height: 24, close() {} }));
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ drawImage() {}, getImageData: () => ({ data: [0,0,0,format === 'png' ? 128 : 255] }) }), toBlob: encode }) });
    const asset = await service.saveFile(new File(['raw'], 'first.png', { type: 'image/png' }));
    assert.equal(asset.optimizedSha256, expected);
    assert.equal(sceneTableStore.get().assets[asset.id].optimizedSha256, expected);
    assert.notEqual(asset.id, expected);
    assert.deepEqual(new Uint8Array(await blobs.get(asset.id)!.arrayBuffer()), new Uint8Array(bytes));
    const calls = encode.mock.calls.length;
    const uploadedAgain = new File([source], 'renamed.bin', { type: source.type });
    const second = await service.saveFile(uploadedAgain);
    assert.notEqual(asset.id, second.id);
    assert.equal(second.optimizedSha256, expected);
    assert.equal(second.name, 'renamed.bin');
    assert.equal(encode.mock.calls.length, calls);
    assert.deepEqual(new Uint8Array(await blobs.get(second.id)!.arrayBuffer()), new Uint8Array(bytes));
    const reused = await service.saveFile(uploadedAgain, { reuseIdentical: true });
    assert.equal(reused.id, asset.id);
    assert.equal(encode.mock.calls.length, calls);
    // Same name/type/size with different bytes is not an optimization grant.
    const mutated = new Uint8Array(bytes);
    mutated[mutated.length - 1] ^= 1;
    await service.saveFile(new File([mutated], 'renamed.bin', { type: source.type }));
    assert.ok(encode.mock.calls.length > calls);
  });
}

test('known SHA from a missing or different local Blob does not skip encoding; neither does another world', async () => {
  const { blobs, service } = harness();
  const original = new Blob(['optimized'], { type: 'image/webp' });
  const encode = vi.fn((cb: (blob: Blob) => void) => cb(original));
  vi.stubGlobal('createImageBitmap', async () => ({ width: 32, height: 24, close() {} }));
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ drawImage() {} }), toBlob: encode }) });
  const first = await service.saveFile(new File(['raw'], 'first.png', {type:'image/png'}));
  assert.equal(encode.mock.calls.length,1);
  blobs.set(first.id,new Blob(['corrupted'],{type:'image/webp'}));
  const second = await service.saveFile(new File([original], 'again.webp', {type:'image/webp'}));
  assert.equal(encode.mock.calls.length,2);
  blobs.delete(second.id);
  const third = await service.saveFile(new File([original], 'again.webp', {type:'image/webp'}));
  assert.equal(encode.mock.calls.length,3);
  assert.ok(blobs.has(third.id));
  // The byte store may be global, but only the active world catalog is searched.
  resetAllStores();
  const other = await service.saveFile(new File([original], 'again.webp', {type:'image/webp'}));
  assert.equal(encode.mock.calls.length,4);
  assert.notEqual(other.id, third.id);
});

test('known optimization skips only within current dimensions and bytes, and no metadata reaches raw bytes', async () => {
  const source = new Blob([new Uint8Array(100)], { type:'image/webp' });
  const encode = vi.fn((cb: (blob: Blob) => void) => cb(new Blob(['small'], { type:'image/webp' })));
  const bitmap = { width:1600,height:1200,close:vi.fn() };
  vi.stubGlobal('createImageBitmap',async()=>bitmap);
  vi.stubGlobal('document',{createElement:()=>({getContext:()=>({drawImage(){}}),toBlob:encode})});
  const options = {...STANDARD_IMAGE_OPTIMIZATION, knownOptimized:true};
  assert.equal((await optimizeImageForStorage(source,'map.webp',options)).blob,source);
  assert.equal(encode.mock.calls.length,0);
  await optimizeImageForStorage(source,'map.webp',{...options,maxDimension:1000});
  await optimizeImageForStorage(source,'map.webp',{...options,maxBytes:20});
  assert.equal(encode.mock.calls.length,2);
});

test('missing SHA API is a harmless hint miss, not a failed image upload', async () => {
  vi.stubGlobal('crypto', {});
  assert.equal(await optimizedImageSha256(new Blob(['x'], {type:'image/webp'})),undefined);
  const encode = vi.fn((cb:(blob:Blob)=>void)=>cb(new Blob(['encoded'],{type:'image/webp'})));
  vi.stubGlobal('createImageBitmap',async()=>({width:32,height:32,close(){}}));
  vi.stubGlobal('document',{createElement:()=>({getContext:()=>({drawImage(){}}),toBlob:encode})});
  const {service}=harness();
  const asset=await service.saveFile(new File(['raw'],'first.png',{type:'image/png'}));
  assert.equal(asset.optimizedSha256,undefined);
  assert.equal(encode.mock.calls.length,1);
});
