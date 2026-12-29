import { expect, test, beforeEach } from 'vitest';
import { AssetService } from '../../src/services/AssetService';
import { gameStore, feedStore, sceneTableStore, resetAllStores } from '../../src/stores/gameStores';
import { snapshotPersistedState } from '../../src/stores/persistedState';
import { publicTable } from '../../src/domain/roomstep/publicTable';
import { changes, emptyBoard, fields } from '../../src/domain/roomstep/board';
import { assetReference } from '../../src/domain/game/assetReferences';

beforeEach(resetAllStores);
function legacyData() {
  let state=98765;
  const bytes=Uint8Array.from({length:190000},()=>{
    state=(Math.imul(state,1664525)+1013904223)>>>0;return state>>>24;
  });
  return 'data:image/webp;base64,'+Buffer.from(bytes).toString('base64');
}
function setup() {
  const blobs=new Map<string,Blob>();
  const assets=new AssetService({get:async id=>blobs.get(id)??null,put:async(id,blob)=>{blobs.set(id,blob);},delete:async id=>{blobs.delete(id);}});
  const imageUrl=legacyData();
  const handout={id:'map',title:'Map',body:'text',imageUrl,visibleToPlayers:true,createdAt:'',updatedAt:''};
  gameStore.update(g=>({...g,handouts:[handout,{...handout,id:'copy',visibleToPlayers:false}]}));
  feedStore.set([{id:'event',type:'handout',createdAt:'',visibility:'public',authorName:'GM',title:'map',body:'text',handout}]);
  return {assets,blobs,imageUrl};
}
test('legacy handout and published chat copy normalize into one binary asset before Roomstep checkpoint',async()=>{
  const {assets,blobs,imageUrl}=setup();
  expect(()=>changes(emptyBoard(),fields(publicTable(snapshotPersistedState())))).toThrow(/Слишком большая сцена/);
  expect(await assets.normalizeEmbeddedSceneAssets()).toBe(true);
  expect(blobs.size).toBe(1);
  const [id,blob]=[...blobs][0];
  expect(Buffer.from(await blob.arrayBuffer()).toString('base64')).toBe(imageUrl.split(',')[1]);
  expect(gameStore.get().handouts.map(h=>h.imageUrl)).toEqual([assetReference(id),assetReference(id)]);
  const entry=feedStore.get()[0];
  expect(entry.type==='handout'&&entry.handout.imageUrl).toBe(assetReference(id));
  expect(sceneTableStore.get().assets[id].byteSize).toBe(blob.size);
  const view=publicTable(snapshotPersistedState());
  expect(view.sceneTable.assets[id]).toBeTruthy();
  expect(()=>changes(emptyBoard(),fields(view))).not.toThrow();
  expect(await assets.normalizeEmbeddedSceneAssets()).toBe(false);
  expect(blobs.size).toBe(1);
});
test('failed blob write leaves the original handout and chat unchanged',async()=>{
  const {imageUrl}=setup();
  const assets=new AssetService({get:async()=>null,put:async()=>{throw new Error('disk');},delete:async()=>{}});
  await expect(assets.normalizeEmbeddedSceneAssets()).rejects.toThrow('disk');
  expect(gameStore.get().handouts[0].imageUrl).toBe(imageUrl);
  expect(Object.keys(sceneTableStore.get().assets)).toHaveLength(0);
});
test('world switch during conversion never deletes a reused file',async()=>{
  const {imageUrl}=setup();
  const existing = {id:'existing',name:'Shared map.webp',mimeType:'image/webp',storage:'indexeddb' as const,createdAt:'',byteSize:190000};
  sceneTableStore.update(state=>({...state,assets:{existing}}));
  gameStore.update(state=>({...state,handouts:[...state.handouts,{...state.handouts[0],id:'other',imageUrl:'data:image/webp;base64,YmFy'}]}));
  const removed:string[]=[];
  const assets=new AssetService({
    get:async id=>id==='existing'?new Blob([Buffer.from(imageUrl.split(',')[1],'base64')],{type:'image/webp'}):null,
    put:async()=>{resetAllStores();gameStore.update(g=>({...g,id:'new-game'}));},
    delete:async id=>{removed.push(id)}
  });
  await expect(assets.normalizeEmbeddedHandoutAssets()).rejects.toThrow('Мир изменился');
  expect(removed).toHaveLength(1);
  expect(removed).not.toContain('existing');
  expect(gameStore.get().id).toBe('new-game');
});
