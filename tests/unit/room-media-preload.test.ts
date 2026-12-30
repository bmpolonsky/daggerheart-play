import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { standardTracks } from '../../src/domain/audio/standardTracks';
import { resetAllStores } from '../../src/stores/gameStores';
import { snapshotPersistedState } from '../../src/stores/persistedState';
import { characterService, sceneTableService } from '../../src/services/serviceRegistry';
import { createMapAsset, createTableScene } from '../../src/domain/tabletop/factories';
import { publicTable } from '../../src/domain/roomstep/publicTable';
import { fields, materialize, changes, emptyBoard, boardModel } from '../../src/domain/roomstep/board';
import { roomMediaPlan, readRoomMediaPlan, type RoomMediaAsset } from '../../src/domain/roomstep/roomMedia';
import { RoomMediaPreloader } from '../../src/services/roomstep/RoomMediaPreloader';
import type { Entry } from '@bmpolonsky/roomstep';

function fixture() {
  resetAllStores();
  const hero = characterService.createCharacter({ name: 'SECRET hero' });
  sceneTableService.createPlayerSeat({ name: 'Player', characterId: hero.id });
  const state = structuredClone(snapshotPersistedState());
  const table = state.sceneTable;
  state.characters.entities[hero.id].portraitUrl = 'asset:hero';
  state.characters.entities[hero.id].notes = 'asset:private_note';
  const future = createTableScene({
    name: 'SECRET future', notes: 'SECRET notes', backgroundAssetId: 'future',
    music: { ...table.scenes[table.liveSceneId].music, assetId: 'bard:v1:F' }
  });
  table.scenes[future.id] = future;
  table.sceneOrder.push(future.id);
  future.layers.push({
    id: 'notes', kind: 'annotation', assetId: 'annotation', name: 'SECRET annotation', opacity: 1, visible: true,
    gridType: 'none', gridSize: 52, x: 0, y: 0, width: 100, height: 100
  });
  state.game.handouts = [{ id: 'future-handout', visibleToPlayers: false, title: 'SECRET handout', body: 'SECRET', imageUrl: 'asset:handout', createdAt: '', updatedAt: '' }];
  const live = table.scenes[table.liveSceneId];
  live.backgroundAssetId = 'current';
  table.bardLibrary = { hiddenBuiltins: standardTracks.filter(track=>track.id!=='bard:v1:F').map(track=>track.id), localIds:['bard-local'] };
  table.assets = Object.fromEntries(['hero','private_note','future','annotation','handout','current','unlinked','bard-local']
    .map(id => [id, createMapAsset({ id, byteSize: 10, name: 'SECRET ' + id, mimeType: 'image/webp', storage: 'indexeddb', resourcePath: 'SECRET path' })]));
  return state;
}

test('preload grants linked binary media only after opt-in, never titles, hidden scenes or unrelated world assets', () => {
  const world = fixture();
  const base = publicTable(world, null);
  assert.equal(readRoomMediaPlan(base), null);
  assert.ok(!base.sceneTable.assets.future);
  assert.equal(base.game.handouts.length, 0);
  const view = publicTable(world, null, true);
  const plan = readRoomMediaPlan(view)!;
  assert.deepEqual(plan.assets.map(asset => asset.id), ['bard-local','current', 'future', 'hero']);
  assert.deepEqual(plan.tracks, ['bard:v1:F']);
  assert.ok(!JSON.stringify(plan).includes('SECRET'));
  assert.ok(!view.sceneTable.assets.future && !view.sceneTable.assets.handout);
  assert.equal(view.game.handouts.length, 0);
  assert.deepEqual(Object.keys(view.sceneTable.scenes), [world.sceneTable.liveSceneId]);
  assert.deepEqual(roomMediaPlan(world), plan);
  const board=emptyBoard();
  for (const chunk of changes(board,fields(view))) boardModel.apply(board,chunk,{seat:'gm'} as Entry,'gm');
  assert.deepEqual(readRoomMediaPlan(materialize(boardModel.decode(boardModel.encode(board)).fields)),plan);
  assert.equal(readRoomMediaPlan({roomMediaV1:{...plan,images:['https://private.invalid/SECRET.png']}}),null);
  assert.equal(readRoomMediaPlan({roomMediaV1:{...plan,assets:[...plan.assets,plan.assets[0]]}}),null);
  // A uniquely referenced hidden handout stays out of even trusted preload.
  world.game.handouts[0].visibleToPlayers = true;
  assert.ok(roomMediaPlan(world).assets.some(asset => asset.id === 'handout'));
  world.game.handouts[0].visibleToPlayers = false;
  assert.ok(!roomMediaPlan(world).assets.some(asset => asset.id === 'handout'));
  // A different permitted use of the same image (e.g. a scene) is independent.
  world.sceneTable.scenes[world.sceneTable.liveSceneId].backgroundAssetId = 'handout';
  assert.ok(roomMediaPlan(world).assets.some(asset => asset.id === 'handout'));

});

test('cache size and MIME must match; two workers, byte progress, failure, retry and reconnect retain good bytes', async () => {
  const assets: RoomMediaAsset[] = ['cached','wrong','slow','bad'].map(id => ({ id, mimeType:'image/webp', byteSize:4 }));
  const make = (n: number, type = 'image/webp') => new Blob([new Uint8Array(n)],{type});
  const blobs = new Map([['cached',make(4)],['wrong',make(4,'image/png')],['slow',make(1)]]);
  let inFlight=0, peak=0, fail=true;
  const requests:string[]=[];
  let release!:()=>void;
  const held=new Promise<void>(resolve=>{release=resolve});
  const service = new RoomMediaPreloader(async id=>blobs.get(id)??null, async asset=>{
    requests.push(asset.id); peak=Math.max(peak,++inFlight);
    if(asset.id==='wrong') await held;
    const ok=asset.id!=='bad'||!fail;
    if(ok) blobs.set(asset.id,make(4));
    inFlight--;
    return ok;
  }, async()=>undefined);
  const plan={assets,tracks:[],images:[]};
  service.setPlan('room/game',plan);
  await vi.waitFor(()=>assert.ok(requests.includes('wrong')));
  service.receivedBytes('wrong',2);
  assert.ok(service.progress$.get().bytes>=6);
  service.continueInBackground();
  release();
  await vi.waitFor(()=>assert.equal(service.progress$.get().active,false));
  assert.deepEqual(requests.sort(),['bad','slow','wrong']);
  assert.equal(peak,2);
  assert.deepEqual(service.progress$.get(),{active:false,background:true,bytes:12,totalBytes:16,completed:4,total:4,failed:1});
  fail=false;
  service.retry();
  await vi.waitFor(()=>assert.equal(service.progress$.get().active,false));
  assert.equal(service.progress$.get().bytes,16);
  assert.equal(requests.filter(id=>id==='bad').length,2);
  const count=requests.length;
  service.clear();
  service.setPlan('room/game',plan);
  await vi.waitFor(()=>assert.equal(service.progress$.get().active,false));
  assert.equal(requests.length,count);
  assert.equal(service.progress$.get().bytes,16);
});

test('replaced rooms cannot initiate obsolete requests or update new progress', async () => {
  let release!: (value: Blob | null) => void;
  const held=new Promise<Blob | null>(resolve=>{release=resolve});
  const called:string[]=[];
  const service=new RoomMediaPreloader(async()=>held, async asset=>{called.push(asset.id);return false},async()=>undefined);
  const plan = {assets:[{id:'old',mimeType:'image/webp',byteSize:4}],tracks:[],images:[]};
  service.setPlan('old',plan);
  service.clear();
  release(null);
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(called,[]);
  assert.equal(service.progress$.get().total,0);
});


test('public media starts while the master relay is blocked; both queues are bounded and count every result', async () => {
  const assets: RoomMediaAsset[] = ['a','b','c'].map(id => ({id, mimeType:'image/webp', byteSize:4}));
  const images = Array.from({length:5}, (_, index) => './image/test-' + index + '.webp');
  const blobs = new Map<string, Blob>();
  let releaseRoom!: () => void, releaseStatic!: () => void;
  const roomGate = new Promise<void>(resolve => { releaseRoom = resolve; });
  const staticGate = new Promise<void>(resolve => { releaseStatic = resolve; });
  let roomActive = 0, staticActive = 0, roomPeak = 0, staticPeak = 0, staticRequests = 0, fail = true;
  const service = new RoomMediaPreloader(async id => blobs.get(id) ?? null, async asset => {
    roomPeak = Math.max(roomPeak, ++roomActive);
    await roomGate;
    roomActive--;
    blobs.set(asset.id, new Blob([new Uint8Array(4)], {type:asset.mimeType}));
    return true;
  }, async url => {
    staticRequests++;
    staticPeak = Math.max(staticPeak, ++staticActive);
    await staticGate;
    staticActive--;
    if (fail && url.endsWith('test-4.webp')) throw Error('network');
  });
  service.setPlan('room/game', {assets, tracks:[], images});
  try {
    await vi.waitFor(() => {
      assert.equal(roomActive, 2);
      assert.equal(staticActive, 3);
    });
    releaseStatic();
    await vi.waitFor(() => assert.equal(service.progress$.get().completed, 5));
    assert.equal(service.progress$.get().failed, 1);
    assert.equal(service.progress$.get().total, 8);
    assert.equal(service.progress$.get().bytes, 0);
    assert.equal(service.progress$.get().active, true);
    releaseRoom();
    await vi.waitFor(() => assert.equal(service.progress$.get().active, false));
    assert.equal(roomPeak, 2);
    assert.equal(staticPeak, 3);
    assert.equal(service.progress$.get().completed - service.progress$.get().failed, 7);
    fail = false;
    service.retry();
    await vi.waitFor(() => assert.equal(service.progress$.get().active, false));
    assert.equal(service.progress$.get().completed - service.progress$.get().failed, 8);
    assert.equal(staticRequests, 6);
  } finally {
    releaseRoom();
    releaseStatic();
    service.clear();
  }
});
