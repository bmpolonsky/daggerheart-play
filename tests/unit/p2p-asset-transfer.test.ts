import assert from 'node:assert/strict';
import { afterEach, test, vi } from 'vitest';
import type { AssetBlobStore } from '../../src/core/persistence/assetBlobStore';
import { createMapAsset } from '../../src/domain/tabletop/factories';
import { AssetService } from '../../src/services/AssetService';
import { P2PAssetTransferService } from '../../src/services/P2PAssetTransferService';
import type { P2PRoomConnection } from '../../src/services/p2p/P2PRoomConnection';
import { SceneTableService } from '../../src/services/SceneTableService';
import type { AssetMessage, SyncService } from '../../src/services/SyncService';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('asset transfer idle timeout is extended by real progress', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  const blobs = new Map<string, Blob>();
  const assetService = new AssetService({
    get: async (id) => blobs.get(id) ?? null,
    put: async (id, blob) => { blobs.set(id, blob); },
    delete: async (id) => { blobs.delete(id); }
  } satisfies AssetBlobStore);
  const publishedMessages: AssetMessage[] = [];
  let progressListener = (_percent: number, _peerId: string, _metadata: unknown) => undefined;
  let binaryListener = (_data: ArrayBuffer, _peerId: string, _metadata: unknown) => undefined;
  const sync = {
    publishAssetMessage: async (message: AssetMessage) => {
      publishedMessages.push(message);
      return true;
    },
    subscribeAssetMessages: () => () => undefined
  } as unknown as SyncService;
  const connection = {
    gmPeerId: () => 'gm-peer',
    subscribeBinary: (listener: typeof binaryListener) => {
      binaryListener = listener;
      return () => undefined;
    },
    subscribeBinaryProgress: (listener: typeof progressListener) => {
      progressListener = listener;
      return () => undefined;
    }
  } as unknown as P2PRoomConnection;
  const service = new P2PAssetTransferService(
    sync,
    assetService,
    new SceneTableService(),
    () => ({ connected: true, role: 'player' }),
    () => connection,
    () => undefined
  );
  service.subscribePlayer(connection);

  const result = service.request('slow-audio', 'scene-music');
  await flushMicrotasks();
  const published = publishedMessages[0];
  assert.equal(published?.type, 'request');
  if (!published || published.type !== 'request') throw new Error('Asset request was not published.');
  const asset = createMapAsset({
    id: 'slow-audio',
    name: 'slow.mp3',
    mimeType: 'audio/mpeg',
    storage: 'indexeddb'
  });
  const metadata = { type: 'asset', requestId: published.requestId, asset };

  await vi.advanceTimersByTimeAsync(14_000);
  progressListener(0.1, 'gm-peer', metadata);
  await vi.advanceTimersByTimeAsync(14_000);
  progressListener(0.4, 'gm-peer', metadata);
  await vi.advanceTimersByTimeAsync(14_000);
  binaryListener(new Uint8Array([1, 2, 3]).buffer, 'gm-peer', metadata);

  assert.equal(await result, true);
  assert.deepEqual(Array.from(new Uint8Array(await (await assetService.getBlob(asset.id))!.arrayBuffer())), [1, 2, 3]);
});

test('repeated non-increasing progress cannot bypass the asset idle timeout', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  const assetService = new AssetService(null);
  const publishedMessages: AssetMessage[] = [];
  let progressListener = (_percent: number, _peerId: string, _metadata: unknown) => undefined;
  const sync = {
    publishAssetMessage: async (message: AssetMessage) => {
      publishedMessages.push(message);
      return true;
    },
    subscribeAssetMessages: () => () => undefined
  } as unknown as SyncService;
  const connection = {
    gmPeerId: () => 'gm-peer',
    subscribeBinary: () => () => undefined,
    subscribeBinaryProgress: (listener: typeof progressListener) => {
      progressListener = listener;
      return () => undefined;
    }
  } as unknown as P2PRoomConnection;
  const service = new P2PAssetTransferService(
    sync,
    assetService,
    new SceneTableService(),
    () => ({ connected: true, role: 'player' }),
    () => connection,
    () => undefined
  );
  service.subscribePlayer(connection);

  const result = service.request('stalled-audio', 'scene-music');
  await flushMicrotasks();
  const published = publishedMessages[0];
  if (!published || published.type !== 'request') throw new Error('Asset request was not published.');
  const metadata = {
    type: 'asset',
    requestId: published.requestId,
    asset: createMapAsset({ id: 'stalled-audio', name: 'stalled.mp3', mimeType: 'audio/mpeg', storage: 'indexeddb' })
  };
  progressListener(0.2, 'gm-peer', metadata);
  await vi.advanceTimersByTimeAsync(10_000);
  progressListener(0.2, 'gm-peer', metadata);
  await vi.advanceTimersByTimeAsync(5_001);

  assert.equal(await result, false);
});

test('increasing progress cannot bypass the asset hard timeout', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  const assetService = new AssetService(null);
  const publishedMessages: AssetMessage[] = [];
  let progressListener = (_percent: number, _peerId: string, _metadata: unknown) => undefined;
  const sync = {
    publishAssetMessage: async (message: AssetMessage) => {
      publishedMessages.push(message);
      return true;
    },
    subscribeAssetMessages: () => () => undefined
  } as unknown as SyncService;
  const connection = {
    gmPeerId: () => 'gm-peer',
    subscribeBinary: () => () => undefined,
    subscribeBinaryProgress: (listener: typeof progressListener) => {
      progressListener = listener;
      return () => undefined;
    }
  } as unknown as P2PRoomConnection;
  const service = new P2PAssetTransferService(
    sync,
    assetService,
    new SceneTableService(),
    () => ({ connected: true, role: 'player' }),
    () => connection,
    () => undefined
  );
  service.subscribePlayer(connection);

  const result = service.request('endless-audio', 'scene-music');
  await flushMicrotasks();
  const published = publishedMessages[0];
  if (!published || published.type !== 'request') throw new Error('Asset request was not published.');
  const metadata = {
    type: 'asset',
    requestId: published.requestId,
    asset: createMapAsset({ id: 'endless-audio', name: 'endless.mp3', mimeType: 'audio/mpeg', storage: 'indexeddb' })
  };
  for (let step = 1; step <= 21; step += 1) {
    await vi.advanceTimersByTimeAsync(14_000);
    progressListener(step / 100, 'gm-peer', metadata);
  }
  await vi.advanceTimersByTimeAsync(6_001);

  assert.equal(await result, false);
});

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

test('only trusted-room linked hidden media can be preloaded; transfer leaks no file metadata', async () => {
  const { resetAllStores, sceneTableStore, gameStore } = await import('../../src/stores/gameStores');
  resetAllStores();
  const blob = new Blob([new Uint8Array([1, 2, 3, 4])], {type:'image/webp'});
  const assets = Object.fromEntries(['future','unlinked','handout'].map(id=>[id,createMapAsset({id,name:'SECRET '+id,
    mimeType: blob.type, storage:'indexeddb', byteSize:blob.size, resourcePath:'SECRET path'})]));
  sceneTableStore.update(state=>{
    const current=state.scenes[state.liveSceneId];
    return {...state,assets,scenes:{...state.scenes,future:{...current,id:'future',name:'SECRET scene',backgroundAssetId:'future'}}};
  });
  gameStore.update(state => ({ ...state, handouts: [{id:'handout',title:'SECRET clue',body:'',imageUrl:'asset:handout',visibleToPlayers:false,createdAt:'',updatedAt:''}] }));
  const svc = new AssetService({get:async id=>assets[id]?blob:null,put:async()=>undefined,delete:async()=>undefined});
  const messages:AssetMessage[]=[];
  const sent:unknown[]=[];
  let listener:((message:AssetMessage,_event:unknown,context:unknown)=>void)|undefined;
  const sync={subscribeAssetMessages:(fn:typeof listener)=>{listener=fn;return ()=>undefined},
    publishAssetMessage:async (message:AssetMessage)=>{messages.push(message);return true}} as unknown as SyncService;
  const connection={sessionMode:()=> 'roomstep',sendBinary:async(_blob:Blob,metadata:unknown)=>{sent.push(metadata)}} as unknown as P2PRoomConnection;
  let enabled=false;
  const transfer=new P2PAssetTransferService(sync,svc,new SceneTableService(),()=>({role:'gm',connected:true,preloadRoomMedia:enabled}),()=>connection,()=>undefined);
  transfer.subscribeGm();
  const send=async(id:string,reason:'preload'|'portrait')=>{
    const requestId = id+reason+messages.length+sent.length;
    const before = sent.length;
    listener!({type:'request',requestId,assetId:id,reason,requestedAt: ''},undefined,{sourcePeerId:'guest'});
    await vi.waitFor(()=>assert.ok(messages.some(m=>m.type==='unavailable'&&m.requestId===requestId)||sent.length>before));
  };
  await send('future','preload');
  assert.equal(sent.length,0);
  enabled=true;
  await send('future','portrait');
  assert.equal(sent.length,0);
  await send('unlinked','preload');
  assert.equal(sent.length,0);
  await send('handout','preload');
  assert.equal(sent.length,0);
  gameStore.update(state => ({ ...state, handouts: state.handouts.map(handout => ({ ...handout, visibleToPlayers:true })) }));
  await send('handout','preload');
  assert.equal(sent.length,1);
  gameStore.update(state => ({ ...state, handouts: state.handouts.map(handout => ({ ...handout, visibleToPlayers:false })) }));
  await send('handout','preload');
  assert.equal(sent.length,1);
  await send('future','preload');
  await vi.waitFor(()=>assert.equal(sent.length,2));
  assert.ok(!JSON.stringify(sent).includes('SECRET'));
  assert.deepEqual((sent[1] as {asset:unknown}).asset,{
    id:'future',name:'Медиа игры',mimeType:'image/webp',byteSize:4,storage:'indexeddb',createdAt:''
  });
  resetAllStores();
});

test('playing an audio file already preloading reuses its prefix and does not start another upload', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  const buffers = await import('../../src/services/roomstep/bufferedTrack');
  const buffer = vi.spyOn(buffers, 'bufferTrack');
  const blobs = new Map<string, Blob>();
  const assets = new AssetService({ get: async id => blobs.get(id) ?? null,
    put: async (id, blob) => { blobs.set(id, blob); }, delete: async id => { blobs.delete(id); } });
  const messages: AssetMessage[] = [];
  let progress = (_fraction: number, _peerId: string, _metadata: unknown, _prefix?: Blob) => undefined;
  let binary = (_data: ArrayBuffer, _peerId: string, _metadata: unknown) => undefined;
  const sync = { publishAssetMessage: async (message: AssetMessage) => { messages.push(message); return true; },
    subscribeAssetMessages: () => () => undefined } as unknown as SyncService;
  const connection = { gmPeerId: () => 'gm', subscribeBinary: (fn: typeof binary) => { binary = fn; return () => undefined; },
    subscribeBinaryProgress: (fn: typeof progress) => { progress = fn; return () => undefined; } } as unknown as P2PRoomConnection;
  const service = new P2PAssetTransferService(sync, assets, new SceneTableService(), () => ({ role: 'player', connected: true }), () => connection, () => undefined);
  service.subscribePlayer(connection);
  try {
    const asset = createMapAsset({ id: 'music', name: 'track.wav', mimeType: 'audio/wav', byteSize: 4, storage: 'indexeddb' });
    const preload = service.request(asset.id, 'preload', {id: asset.id, mimeType: asset.mimeType, byteSize: 4});
    await flushMicrotasks();
    const request = messages[0];
    assert.equal(request.type, 'request');
    if (request.type !== 'request') throw new Error('missing request');
    const metadata = { type: 'asset', requestId: request.requestId, asset };
    const prefix = new Blob([new Uint8Array([1])], {type: asset.mimeType});
    progress(0.25, 'gm', metadata, prefix);
    assert.equal(buffer.mock.calls.length, 0);
    const playback = service.request(asset.id, 'scene-music');
    await flushMicrotasks();
    assert.deepEqual(buffer.mock.calls, [[asset.id, prefix]]);
    assert.equal(messages.length, 1);
    const next = new Blob([new Uint8Array([1, 2])], {type: asset.mimeType});
    progress(0.5, 'gm', metadata, next);
    assert.deepEqual(buffer.mock.calls.at(-1), [asset.id, next]);
    binary(new Uint8Array([1, 2, 3, 4]).buffer, 'gm', metadata);
    assert.equal(await preload, true);
    assert.equal(await playback, true);
    assert.equal(messages.length, 1);
  } finally { buffer.mockRestore(); service.clear(false); }
});
