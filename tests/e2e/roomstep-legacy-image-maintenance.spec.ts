import { expect, test, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { writeZip } from '../../src/core/archive/zip';
import { createPopulatedGameDocument } from './filled-game-helpers';
import { openGameLibrary, selectWorkspaceOption } from './tools-helpers';
import type { StoredWorld, WorldLibraryDocument } from '../../src/core/persistence/gameDocumentStore';

async function readLibrary(page:Page):Promise<WorldLibraryDocument>{
  return page.evaluate(async()=>{
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{const r=indexedDB.open('daggerheart-play-game');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
    try{return await new Promise<any>((resolve,reject)=>{const r=db.transaction('documents').objectStore('documents').get('current-game');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});}finally{db.close()}
  });
}
async function bytes(page:Page,id:string){
  return Buffer.from(await page.evaluate(async id=>{
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{const r=indexedDB.open('daggerheart-play-assets');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
    try{const value=await new Promise<Blob|{bytes:ArrayBuffer}>((resolve,reject)=>{const r=db.transaction('assets').objectStore('assets').get(id);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
      return value ? Array.from(new Uint8Array(value instanceof Blob?await value.arrayBuffer(): value.bytes)) : [];
    }finally{db.close()}
  },id));
}
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');

test('legacy images optimize automatically on a quiet single-tab world opening, preserving referenced old bytes',async({browser})=>{
  test.setTimeout(90000);
  const context=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'});
  try{
    await context.addInitScript(()=>{HTMLMediaElement.prototype.play=async()=>{}});
    await context.route('**/*',r=>{const u=new URL(r.request().url());return u.hostname==='127.0.0.1'||u.protocol==='data:'||(u.protocol==='blob:'&&u.origin.startsWith('http://127.0.0.1:'))?r.continue():r.abort()});
    const page=await context.newPage();
    let downloads=0;page.on('download',()=>downloads++);
    await page.goto('/');
    await page.getByRole('button',{name:'Мастер',exact:true}).click();
    await page.getByRole('button',{name:'Открыть игру',exact:true}).click();
    const library=await openGameLibrary(page);
    await selectWorkspaceOption(library,'Разделы библиотеки','Настройки');
    await selectWorkspaceOption(library,'Разделы настроек','Миры');

    const px=Buffer.alloc(900*850*3);let seed=1357;
    for(let i=0;i<px.length;i++){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;px[i]=(seed>>>0)&255;}
    const large=await sharp(px,{raw:{width:900,height:850,channels:3}}).webp({lossless:true}).toBuffer();
    const small=await sharp({create:{width:320,height:200,channels:3,background:'#a17a52'}}).png().toBuffer();
    const wide=await sharp({create:{width:2100,height:1000,channels:3,background:'#325e84'}}).png().toBuffer();
    const recover=await sharp({create:{width:1900,height:900,channels:3,background:'#b06042'}}).png().toBuffer();
    const outbox=await sharp({create:{width:1900,height:900,channels:3,background:'#637aaa'}}).png().toBuffer();
    expect(large.length).toBeGreaterThan(500_000);expect(wide.length).toBeLessThan(500_000);
    const files=createPopulatedGameDocument().files;
    const {assets:_ignored,...table}=files['data/scene-table.json'];
    const gameState={game:{...files['data/game.json'],handouts:[{id:'clue',title:'Clue',body:'',imageUrl:'asset:large',visibleToPlayers:false,createdAt:'',updatedAt:''}]},
      characters:files['data/characters.json'],encounter:files['data/encounter.json'],rollLog:[],feed:[],ui:files['data/ui.json'],sceneTable:table};
    gameState.characters.entities['e2e-character-cadsuane'].portraitUrl='asset:large';
    table.scenes[table.liveSceneId].backgroundAssetId='wide';
    const now=new Date().toISOString();
    const catalog = Object.fromEntries([['large',large,'image/webp'],['small',small,'image/png'],['wide',wide,'image/png'],['recover',recover,'image/png'],['outbox',outbox,'image/png']].map(([id,data,mime])=>[id as string,{id:id as string,name:id+(mime==='image/webp'?'.webp':'.png'),mimeType:mime as string,storage:'indexeddb' as const,byteSize:(data as Buffer).length,createdAt:now,resourcePath:'resources/images/'+id+(mime==='image/webp'?'.webp':'.png')}]));
    const world:StoredWorld={id:'legacy-world',name:'Старые изображения QA',createdAt:now,updatedAt:now,shared:{customContent:{ancestries:[],communities:[],subclasses:[],domainCards:[],cardDomains:[],adversaries:[],environments:[],classes:[],equipment:[],beastforms:[]},assets:catalog},activeGameId:'game-a',order:['game-a','game-b'],
      games:Object.fromEntries(['game-a','game-b'].map(id=>[id,{id,createdAt:now,updatedAt:now,state:{...structuredClone(gameState),game:{...gameState.game,id,name:id}}}]))};
    const buffers={large,small,wide,recover,outbox};
    const importWorld=async(w:StoredWorld)=>{
      const archive=await writeZip([{path:'manifest.json',data:JSON.stringify({kind:'daggerheart-play:world-archive',version:1,name:w.name,exportedAt:now})},{path:'data/world.json',data:JSON.stringify(w)},
        ...Object.values(w.shared.assets).map(asset=>({path:asset.resourcePath!,data:new Uint8Array(buffers[asset.id as keyof typeof buffers])}))]);
      await library.locator('input[type=file][accept*=".dhworld"]').setInputFiles({name:'legacy.dhworld',mimeType:'application/zip',buffer:Buffer.from(await archive.arrayBuffer())});
      await expect(library.getByText(/Мир импортирован/)).toBeVisible();
    };
    const sharedWorld=structuredClone(world);
    sharedWorld.name='Другой мир QA';sharedWorld.shared.assets={large:catalog.large};
    for(const game of Object.values(sharedWorld.games))delete game.state.sceneTable.scenes[game.state.sceneTable.liveSceneId].backgroundAssetId;
    await importWorld(sharedWorld);
    await importWorld(world);
    await selectWorkspaceOption(library,'Разделы настроек','Файлы');
    const action=library.getByRole('button',{name:/Оптимизировать старые изображения/});
    await expect(action).toHaveCount(0);
    const before=await readLibrary(page);
    const original=before.worlds[before.activeWorldId!];
    const old=Object.values(original.shared.assets);
    const largeId=old.find(x=>x.name==='large.webp')!.id;
    const smallId=old.find(x=>x.name==='small.png')!.id;
    const wideId=old.find(x=>x.name==='wide.png')!.id;

    const recoverId=old.find(x=>x.name==='recover.png')!.id;
    const outboxId=old.find(x=>x.name==='outbox.png')!.id;
    const shared=Object.values(before.worlds).find(w=>w.name===sharedWorld.name)!;
    expect(shared.shared.assets[largeId]).toBeTruthy();
    // Existing recovery journal and persisted outbox must independently retain
    // otherwise-unreferenced original bytes; fixture only, not a live room.
    await page.evaluate(async({recoverId,outboxId})=>{
      localStorage.setItem('daggerheart-play:recovery:v1:qa',JSON.stringify({kind:'daggerheart-play:recovery',version:1,id:'qa',document:{portraitUrl:'asset:'+recoverId}}));
      const db=await new Promise<IDBDatabase>((resolve,reject)=>{const r=indexedDB.open('daggerheart-play-p2p-outbox',10);r.onupgradeneeded=()=>r.result.createObjectStore('documents');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
      try{await new Promise<void>((resolve,reject)=>{const tx=db.transaction('documents','readwrite');tx.objectStore('documents').put({draft:{portraitUrl:'asset:'+outboxId}},'player-character-updates');tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);});}finally{db.close();}
    },{recoverId,outboxId});

    // A second open workspace defers automatic processing. Reopening the
    // local GM world after closing it requires no further user action.
    const other=await context.newPage();await other.goto('/');
    await expect.poll(()=>page.evaluate(async()=> (await navigator.locks.query()).held?.filter(x=>x.name==='daggerheart-play:open-workspace').length)).toBe(2);
    await page.waitForTimeout(4000);
    expect((await readLibrary(page)).worlds[original.id].shared.assets[smallId].optimizedSha256).toBeUndefined();
    // Start a real disposable Roomstep game while the second tab is still
    // blocking the pass; a single remaining tab must not convert mid-game.
    await library.getByRole('button',{name:'Закрыть библиотеку'}).click();
    await page.getByRole('button',{name:/Сетевая игра:/}).click();
    const network=page.getByRole('dialog',{name:'Сетевая игра'});
    await network.getByRole('button',{name:'Запустить сетевую игру'}).click();
    await expect(network.getByRole('textbox',{name:'Ссылка приглашения'})).toHaveValue(/^http:\/\/127\.0\.0\.1:/,{timeout:20000});
    await other.close();
    await page.waitForTimeout(4000);
    expect((await readLibrary(page)).worlds[original.id].shared.assets[smallId].optimizedSha256).toBeUndefined();
    await network.getByRole('button',{name:'Остановить сетевую игру'}).click();
    await network.getByRole('button',{name:'Закрыть',exact:true}).click();
    // Reopen the world after stopping; no manual maintenance UI.
    await page.reload();
    await openGameLibrary(page);

    await expect.poll(async()=>{
      const assets=Object.values((await readLibrary(page)).worlds[original.id].shared.assets);
      return assets.filter(asset=>asset.optimizedSha256).length;
    },{timeout:30000}).toBe(5);
    expect(downloads).toBe(0);
    await expect.poll(async()=>(await bytes(page,wideId)).length).toBe(0);
    const after=await readLibrary(page);
    expect(after.order).toEqual(before.order);expect(after.activeWorldId).toBe(original.id);
    const updated=after.worlds[original.id];
    expect(updated.order).toEqual(original.order);expect(updated.activeGameId).toBe(original.activeGameId);
    expect(updated.shared.assets[smallId].optimizedSha256).toBe(sha(small));
    expect(await bytes(page,smallId)).toEqual(small);
    expect(await bytes(page,largeId)).toEqual(large); // shared in independent world
    expect(await bytes(page,recoverId)).toEqual(recover);
    expect(await bytes(page,outboxId)).toEqual(outbox);
    expect(await bytes(page,wideId)).toHaveLength(0); // physically reclaimed, no reference
    const newLarge=Object.values(updated.shared.assets).find(a=>a.name.startsWith('large.'))!;
    const newWide=Object.values(updated.shared.assets).find(a=>a.name.startsWith('wide.'))!;
    expect(newLarge.id).not.toBe(largeId);expect(newWide.id).not.toBe(wideId);
    expect(newWide.width).toBe(1600);
    expect(newLarge.optimizedSha256).toBe(sha(await bytes(page,newLarge.id)));
    for(const game of Object.values(updated.games)){
      expect(game.state.game.handouts[0].imageUrl).toBe('asset:'+newLarge.id);
      expect(game.state.characters.entities['e2e-character-cadsuane'].portraitUrl).toBe('asset:'+newLarge.id);
      expect(game.state.sceneTable.scenes[game.state.sceneTable.liveSceneId].backgroundAssetId).toBe(newWide.id);
    }
    await expect(action).toHaveCount(0);
    await page.goto('/#/game');
    await expect(page.locator('[data-vtt-root]')).toBeVisible();
    await openGameLibrary(page);
    await selectWorkspaceOption(library,'Разделы библиотеки','Настройки');
    await selectWorkspaceOption(library,'Разделы настроек','Файлы');
    await expect(library.getByRole('button',{name:/Оптимизировать старые изображения/})).toHaveCount(0);
    expect((await readLibrary(page)).worlds[original.id].shared.assets).toEqual(updated.shared.assets);
    const fresh=await sharp({create:{width:300,height:120,channels:3,background:'#347a6d'}}).png().toBuffer();
    await library.getByLabel('Загрузить файлы мира').setInputFiles({name:'fresh.png',mimeType:'image/png',buffer:fresh});
    await expect(library.getByRole('heading',{name:/^fresh\./})).toBeVisible();
    await expect.poll(async()=>Object.values((await readLibrary(page)).worlds[original.id].shared.assets).find(a=>a.name.startsWith('fresh.'))?.optimizedSha256).toMatch(/^[a-f0-9]{64}$/);
    await expect(library.getByRole('button',{name:/Оптимизировать старые изображения/})).toHaveCount(0);
  }finally{await context.close();}
});
