import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, test, vi } from 'vitest';
import sharp from 'sharp';
import { AssetService } from '../../src/services/AssetService';
import { ImportExportService } from '../../src/services/ImportExportService';
import { BrowserGameDocumentStore, GameDocumentConflictError, worldAssetUsageCounts } from '../../src/core/persistence/gameDocumentStore';
import { createGameDocument, emptyCustomContent } from '../../src/domain/game/gameDocument';
import { createGameHandout, createCharacter } from '../../src/domain/rules/factories';
import { createMapAsset } from '../../src/domain/tabletop/factories';
import { resetAllStores } from '../../src/stores/gameStores';
import { snapshotPersistedState } from '../../src/stores/persistedState';
import type { KeyValueDocumentStore } from '../../src/core/persistence/keyValueStore';
import type { FeedEntry } from '../../src/domain/rules/types';

beforeEach(() => resetAllStores());
afterEach(() => vi.unstubAllGlobals());

function installBrowser(tabs: () => number) {
  vi.stubGlobal('window',{localStorage:{}});
  vi.stubGlobal('navigator',{locks:{
    request: async (_name: string, callback: () => unknown) => callback(),
    query: async ()=>({held:Array.from({length:tabs()},()=>({name:'daggerheart-play:open-workspace'})),pending:[]})
  }});
  // The browser receives an actual image. In a unit test emulate its single
  // canvas encode with sharp, capturing the input size and requested quality.
  const attempts: Array<{width:number;height:number;type:string;quality:number}> = [];
  vi.stubGlobal('createImageBitmap',async (blob:Blob)=>{
    const bytes=Buffer.from(await blob.arrayBuffer());
    const metadata=await sharp(bytes).metadata();
    return {width:metadata.width!,height:metadata.height!,bytes,close(){}};
  });
  vi.stubGlobal('document',{createElement:()=>{
    let input:Buffer;
    const canvas={
      width:0,height:0,
      getContext:()=>({drawImage:(bitmap:{bytes:Buffer})=>{input=bitmap.bytes}}),
      toBlob:(callback:(blob:Blob|null)=>void,type:string,quality:number)=>{
        attempts.push({width:canvas.width,height:canvas.height,type,quality});
        void sharp(input).resize(canvas.width,canvas.height,{fit:'fill'}).webp({quality:Math.round(quality*100)}).toBuffer()
          .then(bytes=>callback(new Blob([new Uint8Array(bytes)],{type:'image/webp'})),()=>callback(null));
      }
    };
    return canvas;
  }});
  return attempts;
}

async function makeFixture() {
  // Noise makes the old lossless WebP > 500 kB at dimensions already <=1600.
  const pixels=Buffer.alloc(1100*850*3);
  let seed=1639;
  for(let i=0;i<pixels.length;i++){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;pixels[i]=(seed>>>0)&255;}
  const big=await sharp(pixels,{raw:{width:1100,height:850,channels:3}}).webp({lossless:true}).toBuffer();
  const wide=await sharp({create:{width:2100,height:1200,channels:3,background:'#486381'}}).png().toBuffer();
  const small=await sharp({create:{width:500,height:300,channels:3,background:'#a97936'}}).png().toBuffer();
  const bad=Buffer.from('corrupt legacy image');
  assert.ok(big.length>500_000);assert.ok(wide.length<500_000);assert.ok(small.length<500_000);
  const blobs=new Map<string,Blob>([['large',big],['wide',wide],['okay',small],['bad',bad]].map(([id,bytes])=>[
    id as string,new Blob([new Uint8Array(bytes as Buffer)],{type:id==='large'?'image/webp':'image/png'})
  ]));
  const assetService=new AssetService({get:async id=>blobs.get(id)??null,put:async(id,blob)=>{blobs.set(id,blob);},delete:async id=>{blobs.delete(id);}});
  let saved:unknown=null;
  const kv:KeyValueDocumentStore={get:async<T>()=>structuredClone(saved) as T|null,put:async(_key,value)=>{saved=structuredClone(value);},delete:async()=>{saved=null;},subscribe:()=>()=>{}};
  const store=new BrowserGameDocumentStore(kv,undefined);
  const state=snapshotPersistedState();
  state.sceneTable.assets=Object.fromEntries([...blobs].map(([id,blob])=>[id,createMapAsset({id,name:id+(id==='large'?'.webp':'.png'),mimeType:blob.type,storage:'indexeddb',byteSize:blob.size})]));
  state.sceneTable.scenes[state.sceneTable.activeSceneId].backgroundAssetId='wide';
  state.sceneTable.scenes[state.sceneTable.activeSceneId].layers=[{
    id:'layer',kind:'overlay',name:'clue',assetId:'large',x:0,y:0,width:10,height:10,opacity:1,visible:true,gridType:'none',gridSize:52
  }];
  state.game.handouts=[createGameHandout({id:'clue',title:'Clue',imageUrl:'asset:large',visibleToPlayers:true})];
  state.characters.entities={hero:createCharacter({id:'hero',portraitUrl:'asset:large',changeHistory:[{
    id:'history',actor:{id:'gm',name:'GM',role:'gm'},changedAt:'2026-12-30',kind:'edit',summary:'Portrait',
    changes:[{path:['portraitUrl'],beforeExists:true,afterExists:true,before:'asset:okay',after:'asset:large'}]
  }]})};state.characters.order=['hero'];
  state.feed=[{id:'chat',type:'handout',body:'Clue',title:'Clue',createdAt:'',authorName:'GM',visibility:'public',
    publication:'public',handout:{id:'clue',title:'Clue',body:'',imageUrl:'asset:large'}} as FeedEntry];
  const custom=emptyCustomContent();custom.adversaries=[{id:'custom',name:'Custom',image_url:'asset:large'}];
  const doc=createGameDocument(state,custom);
  const world=await store.createWorld(doc,'Original');
  await store.create({...doc,manifest:{...doc.manifest,name:'Second game'}});
  const other=await store.createWorld(doc,'Other');
  await store.setActiveWorld(world);
  const archives=new ImportExportService(assetService,{
    importGameDocument:async()=>{},importGameAsWorldDocument:async()=>{},importWorldDocument:async()=>{},
    exportWorldDocument:()=>store.exportWorld(),
    replaceWorldAssets:async(expected,replacement,check)=>{await store.replaceWorldAssets(expected,replacement,check);}
  });
  return {blobs,assetService,store,archives,world,other,big,wide,small};
}

test('old resources are handled once in the same world; unchanged bytes and IDs, references across games, history and other world survive',async()=>{
  const attempts=installBrowser(()=>1);
  const f=await makeFixture();
  const source=(await f.store.exportWorld())!;
  const collect=vi.spyOn(f.assetService,'collectUnused').mockResolvedValue();
  const otherBefore=(await f.store.exportWorld(f.other))!.world;
  const result=await f.archives.optimizeLegacyWorldImages(source,()=>true);
  assert.equal(result.accepted,1);
  assert.equal(result.replaced,2);
  assert.deepEqual(collect.mock.calls,[[['large','wide']]]);
  assert.deepEqual(result.skipped,['bad.png']);
  assert.equal(attempts.length,2);
  assert.ok(attempts.every(a=>a.quality===.8 && a.type==='image/webp'));
  assert.ok(attempts.some(x=>x.width===1600));
  const after=(await f.store.exportWorld())!.world;
  assert.equal(after.id,source.world.id);
  assert.deepEqual(after.order,source.world.order);
  assert.equal(after.activeGameId,source.world.activeGameId);
  assert.equal((await f.store.listWorlds()).length,2);
  assert.deepEqual((await f.store.exportWorld(f.other))!.world,otherBefore);
  const large=Object.values(after.shared.assets).find(a=>a.name==='large.webp')!;
  const wide=Object.values(after.shared.assets).find(a=>a.name==='wide.webp')!;
  const okay=after.shared.assets.okay;
  assert.notEqual(large.id,'large');assert.notEqual(wide.id,'wide');
  assert.equal(okay.id,'okay');
  assert.equal(okay.optimizedSha256,createHash('sha256').update(f.small).digest('hex'));
  assert.deepEqual(Buffer.from(await f.blobs.get('okay')!.arrayBuffer()),f.small);
  assert.deepEqual(Buffer.from(await f.blobs.get('large')!.arrayBuffer()),f.big);
  assert.deepEqual(Buffer.from(await f.blobs.get('wide')!.arrayBuffer()),f.wide);
  assert.ok(large.byteSize!<f.big.length);
  assert.equal(wide.width,1600);
  assert.equal(large.optimizedSha256,createHash('sha256').update(Buffer.from(await f.blobs.get(large.id)!.arrayBuffer())).digest('hex'));
  assert.equal(worldAssetUsageCounts(after).large,undefined);
  assert.equal(worldAssetUsageCounts(after).wide,undefined);
  for(const game of Object.values(after.games)){
    assert.equal(game.state.game.handouts[0].imageUrl,'asset:'+large.id);
    assert.equal(game.state.characters.entities.hero.portraitUrl,'asset:'+large.id);
    assert.equal(game.state.characters.entities.hero.changeHistory![0].changes[0].before,'asset:okay');
    assert.equal(game.state.characters.entities.hero.changeHistory![0].changes[0].after,'asset:'+large.id);
    const scene=game.state.sceneTable.scenes[game.state.sceneTable.activeSceneId];
    assert.equal(scene.backgroundAssetId,wide.id);
    assert.equal(scene.layers[0].assetId,large.id);
    assert.equal(game.state.feed[0].type,'handout');
    if(game.state.feed[0].type==='handout') assert.equal(game.state.feed[0].handout.imageUrl,'asset:'+large.id);
  }
  assert.equal(after.shared.customContent.adversaries[0].image_url,'asset:'+large.id);
  assert.equal(after.shared.assets.bad.optimizedSha256,undefined);
  const next=await f.archives.optimizeLegacyWorldImages((await f.store.exportWorld())!,()=>true);
  assert.equal(next.accepted,0);assert.equal(next.replaced,0);
  assert.equal(collect.mock.calls.length,1);
  assert.equal(attempts.length,2);
  assert.deepEqual((await f.store.exportWorld())!.world,after);
});

test('a later world edit or newly opened tab prevents the commit, without touching original bytes',async()=>{
  let tabs=1;
  installBrowser(()=>tabs);
  const f=await makeFixture();
  const original=(await f.store.exportWorld())!;
  const collect=vi.spyOn(f.assetService,'collectUnused').mockResolvedValue();
  // The maintenance confirmation referred to a now-stale backup.
  const changed=(await f.store.load())!;changed.files['data/game.json'].fear=4;
  await f.store.save(changed);
  const later=(await f.store.exportWorld())!;
  await assert.rejects(f.archives.optimizeLegacyWorldImages(original,()=>true),GameDocumentConflictError);
  assert.deepEqual((await f.store.exportWorld())!.world,later.world);
  assert.equal(collect.mock.calls[0][0].length,2);
  assert.ok(!collect.mock.calls[0][0].some(id=>original.world.shared.assets[id]));
  await assert.rejects(f.archives.optimizeLegacyWorldImages(later,()=>true,(done,total)=>{if(done===total)tabs=2;}),/Закройте остальные вкладки/);
  assert.deepEqual((await f.store.exportWorld())!.world,later.world);
  assert.deepEqual(Buffer.from(await f.blobs.get('large')!.arrayBuffer()),f.big);
});

test('storage failure rolls back the whole catalog and never rewrites an old ID',async()=>{
  installBrowser(()=>1);
  const f=await makeFixture();
  const before=(await f.store.exportWorld())!;
  const collect=vi.spyOn(f.assetService,'collectUnused').mockResolvedValue();
  const stage=f.assetService.stageArchiveFile.bind(f.assetService);let count=0;
  vi.spyOn(f.assetService,'stageArchiveFile').mockImplementation(async(id,blob)=>{
    if(++count===2)throw Error('Storage quota');
    return stage(id,blob);
  });
  await assert.rejects(f.archives.optimizeLegacyWorldImages(before,()=>true),/Storage quota/);
  assert.deepEqual((await f.store.exportWorld())!.world,before.world);
  assert.deepEqual(Buffer.from(await f.blobs.get('large')!.arrayBuffer()),f.big);
  assert.equal(collect.mock.calls[0][0].length,1);
  assert.ok(!before.world.shared.assets[collect.mock.calls[0][0][0]]);
});
