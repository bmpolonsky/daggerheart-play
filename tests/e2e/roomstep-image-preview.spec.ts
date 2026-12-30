import { expect, test, type Locator, type Page } from '@playwright/test';
import sharp from 'sharp';
import { randomBytes } from 'node:crypto';
import { createPopulatedGameDocument, filledCharacterName, importGameDocument } from './filled-game-helpers';
import { openSharedGmGame, openSharedPlayerGame } from './game-route-helpers';
import { openGameLibrary, selectWorkspaceOption } from './tools-helpers';
import { readStoredGameState } from './persistence-helpers';
import { boardModel, materialize, type Board } from '../../src/domain/roomstep/board';
import type { Report } from '@bmpolonsky/roomstep';

test.use({ trace:'off', video:'off', serviceWorkers:'block' });
const atlasTitle = 'Синтетическая карта (QA)';
const npcName = 'Торговец (QA)';
const hiddenTitle = 'Только мастеру (QA)';
const preview = (scope: Locator | Page, name: string) => scope.getByRole('button', { name: `Увеличить изображение «${name}»`, exact:true });

async function syntheticImage(width:number,height:number,color:string) {
  const pixels = await sharp({create:{width,height,channels:3,background:color}}).webp().toBuffer();
  return 'data:image/webp;base64,' + pixels.toString('base64');
}

async function verifyPreview(page:Page,trigger:Locator,title:string,original:[number,number],close:'escape'|'button'|'backdrop' = 'button', edge = false) {
  await expect(trigger).toBeEnabled({timeout:20000});
  await expect(trigger.locator("svg")).toHaveCount(0);
  // Capture the actual trigger geometry, not the surrounding sidebar.
  const originalThumb = await trigger.boundingBox();
  await trigger.click(edge ? { position: { x: originalThumb!.width * .90, y: originalThumb!.height * .92 } } : undefined);
  const dialog=page.getByRole('dialog',{name:`Изображение: ${title}`,exact:true});
  const image=dialog.getByRole('img',{name:title,exact:true});
  await expect(dialog).toBeVisible();
  try {
    await expect.poll(async()=>image.evaluate((el:HTMLImageElement)=>[el.naturalWidth,el.naturalHeight]),{timeout:20000}).toEqual(original);
  } catch (error) {
    console.log('preview diagnostic',title,await dialog.innerText(),await page.locator('img').evaluateAll(els=>els.map((el:any)=>({src:el.getAttribute('src'),w:el.naturalWidth,h:el.naturalHeight})).filter(i=>i.src?.startsWith('blob:'))));
    throw error;
  }
  const size=await image.boundingBox();
  expect(size!.width).toBeGreaterThan(Math.min(200, originalThumb!.width));
  expect(Math.abs(size!.width/size!.height-original[0]/original[1])).toBeLessThan(.025);
  const bounds=await dialog.locator('section.dh-dialog').boundingBox();
  const viewport=page.viewportSize()!;
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.y).toBeGreaterThanOrEqual(0);
  expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(viewport.width+1);
  expect(bounds!.y+bounds!.height).toBeLessThanOrEqual(viewport.height+1);
  const closeButton=dialog.getByRole('button',{name:'Закрыть изображение',exact:true});
  await expect(closeButton).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(closeButton).toBeFocused();
  if(close==='escape') await page.keyboard.press('Escape');
  else if(close==='backdrop') await dialog.click({position:{x:3,y:3}});
  else await closeButton.click();
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
}

test('local image viewer opens original hero/NPC art and only visible handouts for both roles', async ({browser}, info)=>{
  test.skip(!process.env.ROOMSTEP_QA_PORT,'Disposable local Roomstep only');
  test.setTimeout(120000);
  const contexts=await Promise.all([0,1].map(()=>browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'})));
  try {
    for(const context of contexts){
      await context.route('**/*',r=>{
        const url=new URL(r.request().url());
        // WebKit can route blob-backed images, unlike Chromium. Allow only the
        // disposable loopback origin (and in-memory data), never outside traffic.
        return url.hostname==='127.0.0.1' || url.protocol==='data:' ||
          (url.protocol==='blob:' && url.origin.startsWith('http://127.0.0.1:')) ? r.continue() : r.abort();
      });
      await context.addInitScript(()=>{HTMLMediaElement.prototype.play=async()=>{};});
    }
    const [gm,player]=await Promise.all(contexts.map(c=>c.newPage()));
    const room=randomBytes(3).toString('hex').toUpperCase();
    // Inspect the actual public board sent to this fresh player, not the GM store.
    let board:Board|null=null, seq=-1;
    const received:{state?:ReturnType<typeof materialize>}={};
    player.on('response',async response=>{
      if(!response.url().endsWith('/functions/v1/roomstep') || !response.ok())return;
      try {
        const result=(await response.json()).result as Report|undefined;
        if(!result || !Array.isArray(result.entries))return;
        if(result.frame && result.frame.seq>=seq) {
          board=boardModel.decode(result.frame.state); seq=result.frame.seq;
        }
        if(!board)return;
        for(const entry of result.entries) {
          if(entry.seq<=seq)continue;
          const command=boardModel.parse(entry.body);
          if(command)boardModel.apply(board,command,entry,result.owner);
          seq=entry.seq;
        }
        if(board.revision!=='empty')received.state=materialize(board.fields);
      } catch { /* An unrelated file reply may not contain a board. */ }
    });
    const doc=createPopulatedGameDocument();
    const hero=doc.files['data/characters.json'].entities['e2e-character-cadsuane'];
    hero.portraitUrl=await syntheticImage(900,500,'#486481');
    hero.domainCards[0].imageUrl=await syntheticImage(700,430,'#56407b');
    const npc=doc.files['data/encounter.json'].adversaries['e2e-adversary-ooze'];
    npc.name=npcName; npc.type='Social'; npc.imageUrl=await syntheticImage(440,800,'#755a49');
    doc.files['data/game.json'].handouts=[
      {id:'qa-atlas',title:atlasTitle,body:'Тестовый текст.',imageUrl:null,visibleToPlayers:false,createdAt:'',updatedAt:''},
      {id:'qa-hidden',title:hiddenTitle,body:'Секретный текст.',imageUrl:null,visibleToPlayers:false,createdAt:'',updatedAt:''}
    ];
    await openSharedGmGame(gm,room);
    await importGameDocument(gm,doc,'image-inspector.dhgame');
    await gm.getByRole('button',{name:/Сетевая игра:/}).click();
    const network=gm.getByRole('dialog',{name:'Сетевая игра'});
    const preload=network.getByRole('checkbox',{name:'Загрузить медиа заранее'});
    if(await preload.isChecked())await preload.uncheck();
    await network.getByRole('button',{name:'Закрыть',exact:true}).click();
    // Ordinary file upload, not a hand-built binary state.
    const uploadLibrary=await openGameLibrary(gm);
    await selectWorkspaceOption(uploadLibrary,'Разделы библиотеки','Раздатка');
    for(const [title,width,height,color] of [[atlasTitle,1200,600,'#638b63'],[hiddenTitle,440,800,'#80534e']] as const){
      await uploadLibrary.getByRole('button',{name:new RegExp(title.replace(/[()]/g,'\\$&'))}).first().click();
      const upload=uploadLibrary.getByRole('region',{name:`Редактор раздатки ${title}`});
      const buffer=await sharp({create:{width,height,channels:3,background:color}}).png().toBuffer();
      await upload.locator('input[type=file]').setInputFiles({name:'qa.png',mimeType:'image/png',buffer});
      await expect.poll(async()=>upload.locator('img').evaluate((el:HTMLImageElement)=>el.naturalWidth),{timeout:20000}).toBe(width);
    }
    await uploadLibrary.getByRole('button',{name:'Закрыть библиотеку'}).click();
    await expect.poll(async()=> (await readStoredGameState(gm))?.game.handouts.find(h=>h.id==='qa-hidden')?.imageUrl).toMatch(/^asset:/);
    const hiddenAssetId=(await readStoredGameState(gm)).game.handouts.find(h=>h.id==='qa-hidden')!.imageUrl!.slice(6);
    await openSharedPlayerGame(player,room);
    await player.getByRole('region',{name:'Выбор игрока'}).getByRole('button',{name:`Игрок 1 ${filledCharacterName}`}).click({timeout:30000});
    await expect(player.getByLabel('Персонаж игрока')).toContainText(filledCharacterName,{timeout:30000});
    await expect.poll(()=>received.state?.game.handouts.length).toBe(0);
    expect(received.state?.sceneTable.assets[hiddenAssetId]).toBeUndefined();
    // Rules card remains on its own reader. Only the illustration opens another dialog.
    const hand=player.getByRole('region',{name:'Карты персонажа'});
    await hand.getByRole('button',{name:'Заклинание 1',exact:true}).click();
    const card=player.locator('article[data-hand]');
    await expect(card).toContainText('Длинный тестовый эффект 1.');
    await verifyPreview(player,preview(card,'Заклинание 1'),'Заклинание 1',[700,430],'escape',true);
    await expect(card).toContainText('Длинный тестовый эффект 1.');
    await card.getByRole('button',{name:'Закрыть карту'}).click();
    // GM draft preview: actions and labels are aligned and the tall artwork
    // remains contained, rather than pushing the controls off the screen.
    await gm.getByLabel('Контекст мастера').getByRole('button',{name:'Подготовлено',exact:true}).click();
    await gm.getByRole('region',{name:'Подготовлено'}).getByRole('button',{name:hiddenTitle,exact:true}).click();
    const draft=gm.getByLabel('Предпросмотр',{exact:true});
    await expect(draft.getByText('Черновик',{exact:true})).toBeVisible();
    const publishButton=draft.getByRole('button',{name:'Поделиться с игроками'});
    await expect(publishButton).toBeVisible();
    await expect(draft.getByRole('button',{name:/Показать на столе|Отправить в чат/})).toHaveCount(0);
    await expect.poll(() => draft.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth), {timeout:20000}).toBe(440);
    await draft.screenshot({path:info.outputPath('gm-draft-handout-preview.png')});
    await draft.getByRole('button',{name:'Закрыть предпросмотр'}).click();
    await gm.getByRole('button',{name:filledCharacterName,exact:true}).first().click();
    await verifyPreview(gm,preview(gm.getByLabel('Персонаж игрока'),filledCharacterName),filledCharacterName,[900,500],'escape');

    await player.setViewportSize({width:390,height:844});
    const layers=player.getByLabel('Слой интерфейса');
    if(await layers.isVisible())await layers.getByRole('button',{name:'Лист',exact:true}).click();
    await verifyPreview(player,preview(player.getByLabel('Персонаж игрока'),filledCharacterName),filledCharacterName,[900,500]);
    await player.setViewportSize({width:1440,height:900});

    await gm.getByLabel('Контекст мастера').getByRole('button',{name:'Участники',exact:true}).click();
    await gm.getByRole('button',{name:npcName,exact:true}).first().click();
    await verifyPreview(gm,preview(gm.getByLabel('Противник мастера'),npcName),npcName,[440,800],'backdrop');

    const library=await openGameLibrary(gm);
    await selectWorkspaceOption(library,'Разделы библиотеки','Раздатка');
    await library.getByRole('button',{name:/Синтетическая карта/}).first().click();
    const editor=library.getByRole('region',{name:`Редактор раздатки ${atlasTitle}`});
    await expect(editor.getByText('Черновик',{exact:true})).toBeVisible();
    await verifyPreview(gm,preview(editor,atlasTitle),atlasTitle,[1200,600]);
    const chooser = gm.waitForEvent('filechooser');
    await editor.getByLabel('Изображение', {exact:true}).click();
    const picked = await chooser;
    await picked.setFiles({name:'same.png',mimeType:'image/png',buffer:await sharp({create:{width:1200,height:600,channels:3,background:'#638b63'}}).png().toBuffer()});
    await expect(editor.locator('img')).toHaveJSProperty('naturalWidth',1200);
    await expect(editor.getByText('Черновик',{exact:true})).toBeVisible();
    await editor.getByRole('button',{name:'Вид игрока'}).click();
    await verifyPreview(gm,preview(editor.getByRole('article',{name:atlasTitle}),atlasTitle),atlasTitle,[1200,600],'escape');
    await expect(editor).toBeVisible();
    // Inspecting stays local, and never opens or publishes the draft.
    const playerLibrary=await openGameLibrary(player);
    await selectWorkspaceOption(playerLibrary,'Разделы библиотеки','Раздатка');
    await expect(playerLibrary.getByText(atlasTitle,{exact:true})).toHaveCount(0);
    await playerLibrary.getByRole('button',{name:'Закрыть библиотеку'}).click();
    await editor.getByRole('button',{name:'Поделиться с игроками'}).click();
    await library.getByRole('button',{name:'Закрыть библиотеку'}).click();

    const chat=player.getByLabel('Чат игры');
    if(!(await chat.isVisible())) await player.getByRole('button',{name:/^Открыть чат/}).click();
    await expect(preview(chat,atlasTitle)).toBeVisible({timeout:20000});
    await expect.poll(()=>received.state?.game.handouts.map(h=>h.id)).toEqual(['qa-atlas']);
    expect(received.state?.sceneTable.assets[hiddenAssetId]).toBeUndefined();
    expect(JSON.stringify(received.state)).not.toContain(hiddenTitle);

    await expect(player.getByRole('dialog',{name:`Изображение: ${atlasTitle}`})).toHaveCount(0);
    await player.screenshot({path:info.outputPath('player-handout-chat.png')});
    await verifyPreview(player,preview(chat,atlasTitle),atlasTitle,[1200,600]);
    await player.setViewportSize({width:390,height:844});
    const mobileLayers=player.getByLabel('Слой интерфейса');
    if(await mobileLayers.isVisible())await mobileLayers.getByRole('button',{name:/^Чат/}).click();
    await preview(chat,atlasTitle).click();
    const mobileDialog=player.getByRole('dialog',{name:`Изображение: ${atlasTitle}`});
    await expect(mobileDialog).toBeVisible();
    const mobileFrame=await mobileDialog.locator('section.dh-dialog').boundingBox();
    expect(mobileFrame!.height).toBeLessThan(420);
    expect(Math.abs(mobileFrame!.y+mobileFrame!.height/2-844/2)).toBeLessThan(3);
    await expect(mobileDialog.getByRole('img')).toHaveJSProperty('naturalWidth',1200);
    await player.screenshot({path:info.outputPath('mobile-handout-preview.png')});
    await player.getByRole('button',{name:'Закрыть изображение',exact:true}).click();
    await expect(player.getByRole('dialog',{name:`Изображение: ${atlasTitle}`})).toHaveCount(0);
    expect(await player.evaluate(()=>document.body.scrollWidth)).toBe(390);
    await player.setViewportSize({width:1440,height:900});
    // Repeating the same sharing action creates another chat snapshot; no extra library entry.
    await gm.getByLabel('Контекст мастера').getByRole('button',{name:'Подготовлено',exact:true}).click();
    await gm.getByRole('region',{name:'Подготовлено'}).getByRole('button',{name:/Синтетическая карта/}).click();
    const preparedPreview=gm.getByLabel('Предпросмотр',{exact:true});
    await verifyPreview(gm,preview(preparedPreview,atlasTitle),atlasTitle,[1200,600],'escape');
    await expect(preparedPreview).toBeVisible();
    await preparedPreview.screenshot({path:info.outputPath('gm-shared-handout-preview.png')});
    await preparedPreview.getByRole('button',{name:'Отправить в чат ещё раз'}).click();
    await expect(preview(chat,atlasTitle)).toHaveCount(2,{timeout:20000});
    await expect(player.getByRole('dialog',{name:`Изображение: ${atlasTitle}`})).toHaveCount(0);
    await verifyPreview(player,preview(chat,atlasTitle).last(),atlasTitle,[1200,600]);
    await preview(chat,atlasTitle).last().click();
    const openedOnPlayer=player.getByRole('dialog',{name:`Изображение: ${atlasTitle}`});
    await expect(openedOnPlayer).toBeVisible();
    await gm.getByRole('region',{name:'Подготовлено'}).getByRole('button',{name:/Синтетическая карта/}).click();
    await preparedPreview.getByRole('button',{name:/^Действия:/}).click();
    await gm.getByRole('menuitem',{name:'Скрыть от игроков'}).click();
    await gm.getByRole('dialog',{name:'Скрыть от игроков?'}).getByRole('button',{name:'Скрыть',exact:true}).click();
    await expect(preview(chat,atlasTitle)).toHaveCount(0,{timeout:20000});
    await expect(openedOnPlayer).toHaveCount(0);
    await expect.poll(()=>received.state?.game.handouts.length).toBe(0);
    await expect(gm.getByLabel('Чат игры').getByText(atlasTitle,{exact:true})).toHaveCount(2);
    await preparedPreview.getByRole('button',{name:'Поделиться с игроками'}).click();
    await expect(preview(chat,atlasTitle)).toHaveCount(1,{timeout:20000});
    await gm.getByLabel('Чат игры').getByRole('button',{name:'Ещё',exact:true}).click();
    await gm.getByRole('menuitem',{name:'Очистить чат'}).click();
    await gm.getByRole('dialog',{name:'Очистить чат?'}).getByRole('button',{name:'Очистить',exact:true}).click();
    await expect(preview(chat,atlasTitle)).toHaveCount(0,{timeout:20000});
    await expect.poll(()=>received.state?.game.handouts.map(h=>h.id)).toEqual(['qa-atlas']);

    await player.reload();
    await expect(player.getByLabel('Персонаж игрока')).toContainText(filledCharacterName,{timeout:30000});
    await expect(preview(chat,atlasTitle)).toHaveCount(0);
    await openGameLibrary(player);
    await selectWorkspaceOption(playerLibrary,'Разделы библиотеки','Раздатка');
    const libraryPreview=preview(playerLibrary.getByRole('article',{name:atlasTitle}),atlasTitle);
    await verifyPreview(player,libraryPreview,atlasTitle,[1200,600]);
    await player.screenshot({path:info.outputPath('player-handout-library-after-clear.png')});
    // Make a fallback reader available so removing the selected handout cannot
    // accidentally leave the old local image dialog attached to the next one.
    await gm.getByRole('region',{name:'Подготовлено'}).getByRole('button',{name:hiddenTitle,exact:true}).click();
    await preparedPreview.getByRole('button',{name:'Поделиться с игроками'}).click();
    await expect(playerLibrary.getByRole('button',{name:/Только мастеру/})).toBeVisible({timeout:20000});
    await libraryPreview.click();
    await expect(openedOnPlayer).toBeVisible();
    await gm.getByRole('region',{name:'Подготовлено'}).getByRole('button',{name:/Синтетическая карта/}).click();
    await preparedPreview.getByRole('button',{name:/^Действия:/}).click();
    await gm.getByRole('menuitem',{name:'Скрыть от игроков'}).click();
    await gm.getByRole('dialog',{name:'Скрыть от игроков?'}).getByRole('button',{name:'Скрыть',exact:true}).click();
    await expect(openedOnPlayer).toHaveCount(0);
    await expect(playerLibrary.getByRole('article',{name:atlasTitle})).toHaveCount(0);
    await expect(playerLibrary.getByRole('article',{name:hiddenTitle})).toBeVisible();
    await expect(player.getByRole('dialog',{name:/^Изображение:/})).toHaveCount(0);

  } finally {
    await Promise.all(contexts.map(c=>c.close()));
  }
});
