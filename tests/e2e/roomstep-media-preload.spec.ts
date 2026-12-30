import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';
import { createPopulatedGameDocument, importGameDocument, filledCharacterName } from './filled-game-helpers';
import { createTableScene, createTokenState } from '../../src/domain/tabletop/factories';
import { createAdversary } from '../../src/domain/rules/factories';
import { readStoredGameState } from './persistence-helpers';
import { probeRoomstep } from './roomstep-probe';

test.use({ trace:'off', video:'off', screenshot:'off' });

async function assetSize(page:Page,id:string) {
  return page.evaluate(async assetId=>{
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{
      const r=indexedDB.open('daggerheart-play-assets'); r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
    });
    try{
      if(!db.objectStoreNames.contains('assets')) return 0;
      const value=await new Promise<Blob|{bytes:ArrayBuffer,type:string}|undefined>((resolve,reject)=>{
        const r=db.transaction('assets').objectStore('assets').get(assetId);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
      });
      return value instanceof Blob?value.size:value?.bytes.byteLength??0;
    } finally {db.close();}
  },id);
}

test('trusted room preloads the next scene before reveal, caches it across reload and keeps names secret',async({browser},testInfo)=>{
  test.skip(!process.env.ROOMSTEP_QA_PORT,'Disposable local Roomstep only');
  test.setTimeout(100000);
  const contexts=await Promise.all([0,1].map(()=>browser.newContext({viewport:{width:1440,height:900}})));
  let uploads=0,downloads=0,release!:()=>void;
  const held=new Promise<void>(resolve=>{release=resolve});
  try{
    for(const c of contexts){
      await c.addInitScript(()=>{HTMLMediaElement.prototype.play=async()=>{};});
      await c.route('**/*',route=>{
        const url=new URL(route.request().url());
        return url.hostname==='127.0.0.1'||url.protocol==='data:'||(url.protocol==='blob:'&&url.origin.startsWith('http://127.0.0.1:'))?route.continue():route.abort();
      });
    }
    await probeRoomstep(contexts[0],probe=>{if(probe.action==='upload')uploads++});
    await probeRoomstep(contexts[1],async probe=>{if(probe.action==='download'){downloads++;await held;}});
    const [gm,player]=await Promise.all(contexts.map(c=>c.newPage()));
    await gm.goto('/');
    for(const name of ['Мастер','Открыть игру'])await gm.getByRole('button',{name,exact:true}).click();
    const game=createPopulatedGameDocument();
    const table=game.files['data/scene-table.json'];
    const next='future-scene';
    const image=await sharp({create:{width:600,height:400,channels:3,background:'#8e7c35'}}).webp().toBuffer();
    const hiddenArt=await sharp({create:{width:543,height:321,channels:3,background:'#923e61'}}).webp().toBuffer();
    const sharedArt=await sharp({create:{width:679,height:425,channels:3,background:'#295578'}}).webp().toBuffer();
    game.files['data/game.json'].handouts=[
      {id:'secret-clue',title:'SECRET private clue',body:'SECRET draft',imageUrl:'data:image/webp;base64,'+hiddenArt.toString('base64'),visibleToPlayers:false,createdAt:'',updatedAt:''},
      {id:'public-clue',title:'Открытая улика',body:'Уже открыта',imageUrl:'data:image/webp;base64,'+sharedArt.toString('base64'),visibleToPlayers:true,createdAt:'',updatedAt:''}
    ];
    const npc=createAdversary({id:'social-npc',name:'Скрытый проводник',type:'Social'});
    game.files['data/encounter.json'].adversaries[npc.id]=npc;
    game.files['data/encounter.json'].order.push(npc.id);
    table.scenes[next]=createTableScene({id:next,name:'SECRET future title',mode:'tactical',backgroundUrl:'data:image/webp;base64,'+image.toString('base64'),
      tokens:[createTokenState({kind:'adversary',id:npc.id})]});
    table.sceneOrder.push(next);
    await importGameDocument(gm,game,'preload-scene.dhgame');
    await gm.reload();
    await expect(gm.locator('[data-vtt-root]')).toBeVisible();
    let futureId='', hiddenId='', sharedId='';
    await expect.poll(async()=>{
      const state=await readStoredGameState(gm);
      futureId=Object.values(state.sceneTable.scenes).find(scene=>scene.name==='SECRET future title')?.backgroundAssetId??'';
      hiddenId=state.game.handouts.find(h=>h.id==='secret-clue')?.imageUrl?.slice(6)??'';
      sharedId=state.game.handouts.find(h=>h.id==='public-clue')?.imageUrl?.slice(6)??'';
      return [futureId,hiddenId,sharedId].every(id=>id.startsWith('asset_'));
    }).toBe(true);
    expect(new Set([futureId,hiddenId,sharedId]).size).toBe(3);
    await gm.getByRole('button',{name:/Сетевая игра:/}).click();
    const network=gm.getByRole('dialog',{name:'Сетевая игра'});
    const toggle=network.getByRole('checkbox',{name:'Загрузить медиа заранее'});
    await expect(toggle).toBeChecked();
    await expect(network.getByText(/Изображения могут содержать спойлеры/)).toBeVisible();
    const start=network.getByRole('button',{name:'Запустить сетевую игру'});
    if(await start.isVisible())await start.click();
    const link=network.getByRole('textbox',{name:'Ссылка приглашения'});
    await expect(link).toHaveValue(/^http:\/\/127\.0\.0\.1:\d+\/#\/join\//,{timeout:20000});
    await player.goto(await link.inputValue());
    await network.getByRole('button',{name:'Закрыть',exact:true}).click();
    const lobby=player.getByLabel('Лобби игрока');
    const progress = lobby.getByRole('progressbar', { name: 'Все медиафайлы' });
    await expect(progress).toBeVisible({ timeout: 20000 });
    await expect(lobby.getByRole('progressbar')).toHaveCount(1);
    await expect(progress).toHaveCSS('height', '6px');
    const progressWidth = () => progress.evaluate(el => ({ bar: el.clientWidth, parent: el.parentElement!.clientWidth }));
    expect(await progress.evaluate(el => (el as HTMLProgressElement).value)).toBeLessThan(await progress.evaluate(el => (el as HTMLProgressElement).max));
    for (const viewport of [{width:1440,height:900},{width:390,height:844}]) {
      await player.setViewportSize(viewport);
      await expect(progress).toBeVisible();
      const {bar,parent} = await progressWidth();
      expect(bar).toBeGreaterThan(160);
      expect(Math.abs(bar-parent)).toBeLessThanOrEqual(2);
      await expect(lobby.getByRole('button',{name:'Войти в игру'})).toBeInViewport();
      await player.screenshot({path:testInfo.outputPath(`media-progress-${viewport.width}.png`)});
    }
    await player.setViewportSize({width:1440,height:900});
    await expect(lobby.getByText(/SECRET future title|Скрытый проводник/)).toHaveCount(0);
    await lobby.getByRole('button',{name:'Игрок 1 '+filledCharacterName}).click();
    await lobby.getByRole('button',{name:'Войти в игру'}).click();
    await expect(player.locator('[data-vtt-root]')).toBeVisible();
    release();
    await expect.poll(()=>assetSize(player,futureId),{timeout:30000}).toBe(image.length);
    await expect.poll(()=>assetSize(player,sharedId),{timeout:30000}).toBe(sharedArt.length);
    expect(await assetSize(player,hiddenId)).toBe(0);
    await expect(player.getByRole('button',{name:npc.name,exact:true})).toHaveCount(0);
    const count={uploads,downloads};
    await gm.getByLabel('Контекст мастера').getByRole('button',{name:'Сцены',exact:true}).click();
    await gm.getByRole('button',{name:'Посмотреть сцену «SECRET future title»'}).click();
    await gm.getByRole('group',{name:'Предпросмотр сцены'}).getByRole('button',{name:'Показать игрокам'}).click();
    await expect(player.getByRole('button',{name:npc.name,exact:true})).toBeVisible({timeout:15000});
    await expect(player.locator('.player-scene-stage__background')).toHaveCSS('background-image',/blob:/);
    expect({uploads,downloads}).toEqual(count);
    await player.reload();
    await expect(player.getByRole('button',{name:npc.name,exact:true})).toBeVisible({timeout:15000});
    await expect(player.locator('.player-scene-stage__background')).toHaveCSS('background-image',/blob:/);
    expect({uploads,downloads}).toEqual(count);
    expect(await assetSize(player,hiddenId)).toBe(0);
    await gm.reload();
    await expect(gm.getByRole('button',{name:/Сетевая игра:/})).toBeVisible();
    await gm.getByRole('button',{name:/Сетевая игра:/}).click();
    await expect(gm.getByRole('checkbox',{name:'Загрузить медиа заранее'})).toBeChecked();
  }finally{release();await Promise.all(contexts.map(c=>c.close()));}
});
