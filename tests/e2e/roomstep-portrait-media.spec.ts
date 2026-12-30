import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';
import { randomBytes, createHash } from 'node:crypto';
import { createPopulatedGameDocument, importGameDocument, filledCharacterName } from './filled-game-helpers';
import { openSharedGmGame, openSharedPlayerGame } from './game-route-helpers';
import { readStoredGameState } from './persistence-helpers';
import { selectWorkspaceOption, openGameLibrary } from './tools-helpers';
import { probeRoomstep } from './roomstep-probe';

async function bytesFromAsset(page:Page,id:string) {
  const bytes = await page.evaluate(async id=>{
    const db = await new Promise<IDBDatabase>((resolve,reject)=>{const r=indexedDB.open('daggerheart-play-assets');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
    try { const v = await new Promise<Blob|{bytes:ArrayBuffer}|undefined>((resolve,reject)=>{const r=db.transaction('assets').objectStore('assets').get(id);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)}); return v ? Array.from(new Uint8Array(v instanceof Blob?await v.arrayBuffer():v.bytes)) : []; } finally {db.close()}
  },id);
  return Buffer.from(bytes);
}
async function currentPortrait(gm:Page) {
  const state=await readStoredGameState(gm);
  const ref=state.characters.entities['e2e-character-cadsuane']?.portraitUrl;
  return ref?.startsWith('asset:')?ref.slice(6):'';
}
test('transparent portrait exceeding old cap passes Roomstep without byte drift; new reference refreshes warm receiver',async({browser})=>{
  test.skip(process.env.RUN_ROOMSTEP_E2E !== '1','Requires local Roomstep');
  test.setTimeout(150000);
  const contexts=await Promise.all([0,1].map(()=>browser.newContext({viewport:{width:1440,height:900}})));
  let downloads=0,uploads=0;
  try {
    for(const c of contexts)await c.route('**/*',route=>{const url=new URL(route.request().url());return !['http:','https:'].includes(url.protocol)||['127.0.0.1','localhost'].includes(url.hostname)?route.continue():route.abort()});
    await probeRoomstep(contexts[0],p=>{if(p.action==='upload')uploads++});
    await probeRoomstep(contexts[1],p=>{if(p.action==='download')downloads++});
    const [gm,player]=await Promise.all(contexts.map(c=>c.newPage()));
    const room=randomBytes(4).toString('hex').slice(0,6).toUpperCase();
    await openSharedGmGame(gm,room);
    await importGameDocument(gm,createPopulatedGameDocument(),'alpha.dhgame');
    await openSharedPlayerGame(player,room);
    await player.getByRole('region',{name:'Выбор игрока'}).getByRole('button',{name:'Игрок 1 '+filledCharacterName}).click();
    await expect(player.getByLabel('Персонаж игрока')).toContainText(filledCharacterName,{timeout:30000});
    await player.getByLabel('Персонаж игрока').getByRole('button',{name:'Редактировать'}).click();
    const editor=player.getByRole('dialog',{name:'Редактор моего персонажа'});
    await selectWorkspaceOption(editor,'Разделы листа персонажа','Образ');
    await editor.getByRole('button',{name:'Свободное редактирование'}).click();
    const input=editor.getByLabel('Портрет',{exact:true});
    await input.setInputFiles({name:'prior.png',mimeType:'image/png',buffer:await sharp({create:{width:110,height:70,channels:3,background:'#835c19'}}).png().toBuffer()});
    let prior='';
    await expect.poll(async()=>{prior=await currentPortrait(gm);return prior},{timeout:20000}).toMatch(/^asset_/);
    const makePng=async(levels:number)=>{
      const n=1600,raw=Buffer.alloc(n*n*4);let seed=12345678;
      for(let y=0;y<n;y++)for(let x=0;x<n;x++){
        seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;
        const i=(y*n+x)*4;
        raw[i]=raw[i+1]=raw[i+2]=Math.floor(((seed>>>0)%levels)*255/(levels-1));
        raw[i+3]=x<160?128:255;
      }
      return sharp(raw,{raw:{width:n,height:n,channels:4}}).png().toBuffer();
    };
    const webpEncoding=await player.evaluate(()=>new Promise<boolean>(resolve=>{const c=document.createElement('canvas');c.width=c.height=4;c.toBlob(blob=>resolve(blob?.type==='image/webp'),'image/webp',.8)}));
    if(!webpEncoding){
      await input.setInputFiles({name:'over-cap.png',mimeType:'image/png',buffer:await makePng(256)});
      await expect(player.getByText('Не удалось обработать портрет до 3 МиБ. Прежнее изображение сохранено.',{exact:true})).toBeVisible({timeout:15000});
      expect(await currentPortrait(gm)).toBe(prior);
      console.log('oversize alpha refused, prior retained');
    }
    await input.setInputFiles({name:'alpha.png',mimeType:'image/png',buffer:await makePng(16)});
    let id='';
    await expect.poll(async()=>{id=await currentPortrait(gm);return id!==prior&&id.startsWith('asset_')},{timeout:30000}).toBe(true);
    const gmBytes=await bytesFromAsset(gm,id);
    const pBytes=await bytesFromAsset(player,id);
    expect(gmBytes.length).toBeGreaterThan(512*1024);
    expect(gmBytes.length).toBeLessThanOrEqual(3*1024*1024);
    expect(createHash('sha256').update(gmBytes).digest('hex')).toBe(createHash('sha256').update(pBytes).digest('hex'));
    const meta=await sharp(gmBytes).metadata();
    expect([meta.width,meta.height,meta.hasAlpha]).toEqual([1600,1600,true]);
    const stats=await sharp(gmBytes).stats(); expect(stats.channels[3].min).toBeLessThan(255);
    console.log('alpha persisted',meta.format,gmBytes.length,id);
    await player.reload();
    await expect(player.getByLabel('Персонаж игрока')).toContainText(filledCharacterName,{timeout:30000});
    const count=downloads;
    const library=await openGameLibrary(gm);
    await selectWorkspaceOption(library,'Разделы библиотеки','Персонажи');
    await library.getByLabel('Ростер персонажей').getByRole('button',{name:new RegExp(filledCharacterName)}).first().click();
    const gmEditor=library.getByLabel('Редактор персонажа');
    await gmEditor.getByRole('button',{name:'Править',exact:true}).click();
    const portrait=gmEditor.getByLabel('Портрет',{exact:true});
    await portrait.setInputFiles({name:'replacement.png',mimeType:'image/png',buffer:await sharp({create:{width:400,height:200,channels:3,background:'#7b3f91'}}).png().toBuffer()});
    let newId='';
    await expect.poll(async()=>{newId=await currentPortrait(gm);return newId!==id&&newId.startsWith('asset_')},{timeout:30000}).toBe(true);
    await expect.poll(async()=> (await bytesFromAsset(player,newId)).length,{timeout:30000}).toBeGreaterThan(0);
    expect(downloads).toBeGreaterThan(count);
    const after=downloads;
    await player.reload();
    await expect(player.getByLabel('Персонаж игрока')).toContainText(filledCharacterName,{timeout:30000});
    expect(downloads).toBe(after);
    console.log('replacement IDs',id,newId,'downloads',count,after,'uploads',uploads);
  }finally{await Promise.all(contexts.map(c=>c.close()));}
});
