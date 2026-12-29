import { expect, test, type Page } from '@playwright/test';
import { openGmGame, openPlayerGame, installDeterministicP2PTransport } from './game-route-helpers';
import { openGameLibrary, selectWorkspaceOption } from './tools-helpers';

async function openSettings(page: Page) {
  const library = await openGameLibrary(page);
  await selectWorkspaceOption(library, 'Разделы библиотеки', 'Настройки');
  return library;
}
async function openGenerator(page: Page) {
  await openGmGame(page);
  return reopenGenerator(page);
}

async function reopenGenerator(page: Page) {
  const more = page.getByLabel('Чат игры').getByRole('button', {name:'Ещё', exact:true});
  const chat = page.getByLabel('Слой интерфейса').getByRole('button', {name:'Чат'});
  await expect.poll(async () => await more.isVisible() || await chat.isVisible()).toBe(true);
  if (!await more.isVisible()) await chat.click();
  await more.click();
  await page.getByRole('menuitem',{name:'Генератор изображений',exact:true}).click();
  const dialog = page.getByRole('dialog', {name:'Генератор изображений'});
  await expect(dialog).toBeVisible();
  return dialog;
}
test('generator is a fullscreen GM tool with optional sketch and working history', async ({page}) => {
  await page.setViewportSize({width:1440,height:900});
  const dialog = await openGenerator(page);
  const description = dialog.getByLabel('Описание', {exact:true});
  await description.fill('Лесная река, мост и мелководный брод.');
  const canvas = dialog.getByLabel('Полотно эскиза');
  await expect(canvas).toBeVisible();
  const initial = await canvas.evaluate((el:HTMLCanvasElement)=>el.toDataURL());
  const bounds = (await canvas.boundingBox())!;
  expect(bounds.width).toBeGreaterThan(400);
  await page.mouse.move(bounds.x+bounds.width*.18,bounds.y+bounds.height*.2);
  await page.mouse.down();
  await page.mouse.move(bounds.x+bounds.width*.65,bounds.y+bounds.height*.67,{steps:12});
  await page.mouse.up();
  const drawn = await canvas.evaluate((el:HTMLCanvasElement)=>el.toDataURL());
  expect(drawn).not.toBe(initial);
  await dialog.getByRole('button',{name:'Отменить',exact:true}).click();
  expect(await canvas.evaluate((el:HTMLCanvasElement)=>el.toDataURL())).toBe(initial);
  await dialog.getByRole('button',{name:'Повторить',exact:true}).click();
  expect(await canvas.evaluate((el:HTMLCanvasElement)=>el.toDataURL())).toBe(drawn);
  await dialog.getByRole('button',{name:'Сетка эскиза (G)',exact:true}).click();
  expect(await canvas.evaluate((el:HTMLCanvasElement)=>el.toDataURL())).toBe(drawn);
  await dialog.getByRole('button',{name:'Прямоугольник',exact:true}).click();
  await page.mouse.move(bounds.x+bounds.width*.5,bounds.y+bounds.height*.1);
  await page.mouse.down();
  await page.mouse.move(bounds.x+bounds.width*.75,bounds.y+bounds.height*.36,{steps:8});
  await page.mouse.up();
  expect(await canvas.evaluate((el:HTMLCanvasElement)=>el.toDataURL())).not.toBe(drawn);
  await expect(dialog.getByRole('button',{name:'Сгенерировать',exact:true})).toHaveCount(0);
  const box = (await dialog.boundingBox())!;
  expect(box.width).toBe(1440);
  if(process.env.GENERATOR_SCREENSHOT_DIR) await page.screenshot({path:process.env.GENERATOR_SCREENSHOT_DIR+'/editor-manual.png'});
  await dialog.getByRole('button',{name:'Закрыть генератор'}).click();
  await expect(dialog).toHaveCount(0);
  await reopenGenerator(page);
  await expect(description).toHaveValue('Лесная река, мост и мелководный брод.');
  await dialog.getByRole('button',{name:'Отменить',exact:true}).click();
  expect(await canvas.evaluate((el:HTMLCanvasElement)=>el.toDataURL())).toBe(drawn);
});

test('mock generation saves through the world library and assigns scene background', async ({ page }) => {
  test.skip(process.env.VITE_IMAGE_GATEWAY_FIXTURE !== '1', 'Requires a fixture-only Vite build.');
  await page.setViewportSize({width:1440,height:900});
  await page.addInitScript(() => {
    const w = window as Window & {
      __DAGGERHEART_E2E_IMAGE_GATEWAY__?: (request: Record<string,unknown>, signal: AbortSignal) => Promise<Blob>;
      __IMAGE_REQUESTS__?: Array<Record<string,unknown>>;
    };
    w.__IMAGE_REQUESTS__ = [];
    w.__DAGGERHEART_E2E_IMAGE_GATEWAY__ = async (request) => {
      w.__IMAGE_REQUESTS__!.push(request);
      const canvas = document.createElement('canvas');
      canvas.width = 1024; canvas.height = 680;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#4B643E'; ctx.fillRect(0,0,1024,680);
      ctx.fillStyle = '#355B78';
      ctx.beginPath(); ctx.moveTo(530,0); ctx.bezierCurveTo(410,220,780,400,570,680); ctx.lineTo(410,680); ctx.bezierCurveTo(620,400,270,200,370,0); ctx.closePath(); ctx.fill();
      ctx.lineWidth = 36; ctx.strokeStyle='#b0a07e'; ctx.beginPath(); ctx.moveTo(0,210); ctx.bezierCurveTo(250,210,280,295,450,280); ctx.lineTo(650,280); ctx.bezierCurveTo(800,260,830,180,1024,180); ctx.stroke();
      ctx.fillStyle='#8B684A'; ctx.fillRect(420,249,240,65);
      for (let i = 425; i <660; i+=16) { ctx.fillStyle=i%3===0?'#9D7858':'#BD9671'; ctx.fillRect(i,252,13,60); }
      for(let i=0;i<46;i++) {
        const x=(i*137+16)%1024, y=(i*193+37)%680;
        if(x>360 && x<680 || Math.abs(y-225)<80) continue;
        ctx.fillStyle='#263D29'; ctx.beginPath(); ctx.arc(x,y,26+i%12,0,Math.PI*2);ctx.fill();
        ctx.fillStyle='#4F814C'; ctx.beginPath(); ctx.arc(x-4,y-6,17+i%9,0,Math.PI*2);ctx.fill();
      }
      ctx.fillStyle='#eee'; ctx.font='21px sans-serif'; ctx.fillText('E2E fixture — mock image',22,652);
      return new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('mock failed')),'image/png'));
    };
  });
  const dialog = await openGenerator(page);
  await dialog.getByLabel('Описание',{exact:true}).fill('Тестовая карта: мост и брод');
  const model = dialog.getByRole('combobox', { name: 'Модель OpenAI' });
  const quality = dialog.getByRole('combobox', { name: 'Качество' });
  await model.selectOption('gpt-image-2.6-sunburst');
  await quality.selectOption('low');
  await dialog.getByRole('button', { name: 'Закрыть генератор' }).click();
  await expect(dialog).toHaveCount(0);
  await reopenGenerator(page);
  await expect(model).toHaveValue('gpt-image-2.6-sunburst');
  await expect(quality).toHaveValue('low');
  await expect(dialog.getByRole('button',{name:'Сгенерировать',exact:true})).toBeEnabled();
  await dialog.getByRole('button',{name:'Сгенерировать',exact:true}).click();
  await expect(dialog.getByRole('img',{name:'Изображение в галерее'})).toBeVisible();
  await dialog.getByRole('button',{name:'Развернуть изображение'}).click();
  const preview = page.getByRole('dialog',{name:'Просмотр изображения'});
  await expect(preview.getByRole('img',{name:'Полноразмерное изображение'})).toBeVisible();
  await preview.getByRole('button',{name:'Закрыть просмотр'}).click();
  const request = await page.evaluate(()=>(window as any).__IMAGE_REQUESTS__ as Array<Record<string,unknown>>);
  expect(request).toHaveLength(1);
  expect(request[0].size).toBe('1024x1024');
  expect(request[0].prompt).toContain('90 degrees');
  expect(request[0].prompt).toContain('Тестовая карта: мост и брод');
  expect(request[0]).not.toHaveProperty('image');
  await dialog.getByLabel('Название файла').fill('Тест генератора');
  await dialog.getByRole('button',{name:'Сохранить в файлы мира'}).click();
  await expect(dialog.getByText('Изображение сохранено в файлах мира.')).toBeVisible();
  await dialog.getByLabel('Поместить на сцену').selectOption({index:1});
  await dialog.getByRole('button',{name:'Назначить фоном'}).click();
  const confirm = page.getByRole('dialog',{name:'Заменить фон сцены?'});
  if (await confirm.isVisible()) await confirm.getByRole('button',{name:'Заменить',exact:true}).click();
  await expect(dialog.getByText('Изображение сохранено и назначено сцене.')).toBeVisible();
  if(process.env.GENERATOR_SCREENSHOT_DIR) await page.screenshot({path:process.env.GENERATOR_SCREENSHOT_DIR+'/result-mock.png'});
  await dialog.getByRole('button',{name:'Закрыть генератор'}).click();
  await expect(dialog).toHaveCount(0);
  const library = await openSettings(page);
  await selectWorkspaceOption(library, 'Разделы настроек', 'Файлы');
  await expect(library.getByText(/Тест генератора\.(png|webp)/)).toHaveCount(1);
  await expect.poll(async () => page.evaluate(async () => {
    const project = await new Promise<any>((resolve,reject)=>{
      const req = indexedDB.open('daggerheart-play-game');
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{
        const db=req.result; const tx=db.transaction('documents','readonly');
        const read=tx.objectStore('documents').get('current-game');
        read.onsuccess=()=>resolve(read.result);read.onerror=()=>reject(read.error);tx.oncomplete=()=>db.close();
      };
    });
    const world = project?.worlds?.[project?.activeWorldId] ?? project;
    const assets = Object.values(world?.shared?.assets ?? {}) as Array<{id:string;name:string}>;
    const asset = assets.find(item=>item.name.startsWith('Тест генератора.'));
    const scenes = Object.values(world?.games?.[world?.activeGameId]?.state?.sceneTable?.scenes ?? {}) as Array<{backgroundAssetId?:string}>;
    return !!asset && scenes.some(item=>item.backgroundAssetId===asset.id) && assets.filter(item=>item.name.startsWith('Тест генератора.')).length===1;
  })).toBe(true);
});

test('mobile generator remains scrollable and supports reference upload, shapes and reversible clear', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  const dialog = await openGenerator(page);
  const canvas = dialog.getByLabel('Полотно эскиза');
  await canvas.scrollIntoViewIfNeeded();
  const initial = await canvas.evaluate((el:HTMLCanvasElement)=>el.toDataURL());
  const data = await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=160;c.height=120;
    const ctx=c.getContext('2d')!;ctx.fillStyle='#205c81';ctx.fillRect(0,0,160,120);
    return c.toDataURL().split(',')[1];
  });
  await selectWorkspaceOption(dialog, 'Раздел генератора', 'Описание');
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Загрузить на холст с устройства' }).click();
  await (await chooser).setFiles({name:'reference.png',mimeType:'image/png',buffer:Buffer.from(data,'base64')});
  await selectWorkspaceOption(dialog, 'Раздел генератора', 'Скетч');
  await expect.poll(()=>canvas.evaluate((el:HTMLCanvasElement)=>el.toDataURL())).not.toBe(initial);
  const uploaded = await canvas.evaluate((el:HTMLCanvasElement)=>el.toDataURL());
  await dialog.getByRole('button',{name:'Очистить эскиз',exact:true}).click();
  await page.getByRole('dialog',{name:'Очистить эскиз?'}).getByRole('button',{name:'Очистить',exact:true}).click();
  expect(await canvas.evaluate((el:HTMLCanvasElement)=>el.toDataURL())).toBe(initial);
  await dialog.getByRole('button',{name:'Отменить',exact:true}).click();
  expect(await canvas.evaluate((el:HTMLCanvasElement)=>el.toDataURL())).toBe(uploaded);
  const bounds = await canvas.boundingBox();
  expect(bounds!.width).toBeGreaterThan(280);
  expect(bounds!.width).toBeLessThan(390);
  expect(bounds!.width / bounds!.height).toBeCloseTo(1, 2);
  await expect(dialog.getByRole('button',{name:'Закрыть генератор'})).toBeInViewport();
});

test('the GM menu always offers the editor and retires the old flag without changing drafts', async ({page}) => {
  const legacy = 'daggerheart-play.experimental-image-generator.v1';
  const settings = async () => {
    const library = await openSettings(page);
    await expect(library.getByRole('group', { name: 'Разделы настроек' })).toBeVisible();
    await expect(library.getByRole('button', {name: 'Эксперименты', exact: true})).toHaveCount(0);
    await library.getByRole('button', {name:'Закрыть библиотеку'}).click();
  };
  await openGmGame(page);
  await settings();
  const d = await reopenGenerator(page);
  const description = d.getByLabel('Описание', {exact:true});
  await description.fill('Комната над рекой');
  const canvas = d.getByLabel('Полотно эскиза');
  await canvas.click();
  const pixels = () => canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL());
  const original = await pixels();
  for (const value of ['false', 'true']) {
    await d.getByRole('button', {name:'Закрыть генератор'}).click();
    await expect(page).toHaveURL(/#\/game$/);
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), [legacy, value]);
    await page.reload();
    await settings();
    await reopenGenerator(page);
    expect(await page.evaluate(key => localStorage.getItem(key), legacy)).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem('daggerheart-play.experimental-server-images.v1'))).toBeNull();
    await expect(description).toHaveValue('Комната над рекой');
    expect((await pixels()) === original).toBe(true);
    await expect(d.getByRole('button', {name:'Сгенерировать'})).toHaveCount(0);
  }
  await page.goto('/#/library/settings/experiments');
  const library = page.getByRole('dialog', {name:'Библиотека игры'});
  await expect(library.getByRole('heading', {name:'Игра',exact:true})).toBeVisible();
  await expect(library.getByRole('button', {name:'Эксперименты',exact:true})).toHaveCount(0);
});

test('manual handoff copies separate MIME types, opens four plain generator URLs, and accepts only result-zone image paste', async ({page}) => {
  await page.setViewportSize({width:1440,height:900});
  // Stub writes before opening the app. No host clipboard or real ChatGPT tab is touched.
  await page.addInitScript(() => {
    const calls: Array<Record<string,unknown>> = [];
    (window as any).__MANUAL_CALLS__ = calls;
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
      writeText: async (text: string) => { calls.push({type:'text/plain',text}); },
      write: async (items: ClipboardItem[]) => {
        const types=items[0].types;
        const image=await items[0].getType('image/png');
        calls.push({type:'image/png',types,bytes:image.size,items:items.length});
      }
    }});
    window.open = ((url: string,target?:string,features?:string) => { calls.push({type:'open',url,target,features}); return null; }) as typeof window.open;
  });
  const dialog = await openGenerator(page);
  await expect(dialog.getByRole('button',{name:'Копировать скетч',exact:true})).toBeDisabled();
  const description = dialog.getByLabel('Описание',{exact:true});
  await description.fill('Лесной мост и брод');
  const sample = await page.evaluate(() => {
    const c=document.createElement('canvas');c.width=960;c.height=640;
    const cx=c.getContext('2d')!;cx.fillStyle='#385943';cx.fillRect(0,0,960,640);
    cx.fillStyle='#477eaa';cx.fillRect(400,0,150,640);
    cx.fillStyle='#a48461';cx.fillRect(351,260,245,53);
    cx.font='24px sans-serif';cx.fillStyle='#fff';cx.fillText('Тестовая карта — ручной импорт',30,600);
    return c.toDataURL().split(',')[1];
  });
  const refInput = dialog.getByRole('region',{name:'Эскиз',exact:true}).locator('input[type=file]');
  await refInput.setInputFiles({name:'reference.png',mimeType:'image/png',buffer:Buffer.from(sample,'base64')});
  await expect(dialog.getByRole('button',{name:'Копировать скетч',exact:true})).toBeEnabled();
  const openExternal = async (name: string) => {
    await dialog.getByRole('button', { name: 'Открыть генератор', exact: true }).click();
    await page.getByRole('menuitem', { name, exact: true }).click();
  };
  await openExternal('ChatGPT');
  await dialog.getByRole('button',{name:'Копировать скетч',exact:true}).click();
  await expect(dialog.getByText('Скетч скопирован.')).toBeVisible();
  await dialog.getByRole('button',{name:'Копировать промпт',exact:true}).click();
  await expect(dialog.getByText('Промпт скопирован.')).toBeVisible();
  const calls = await page.evaluate(()=>(window as any).__MANUAL_CALLS__);
  expect(calls).toEqual([
    {type:'open',url:'https://chatgpt.com/',target:'_blank',features:'noopener,noreferrer'},
    {type:'image/png',types:['image/png'],bytes:expect.any(Number),items:1},
    {type:'text/plain',text:expect.stringContaining('Лесной мост и брод')}
  ]);
  expect(calls[2].text).toContain('square (1:1)');
  expect(calls[2].text).toContain('REFERENCE INTERPRETATION');
  for (const name of ['Gemini', 'Microsoft Copilot', 'Алиса AI']) {
    await openExternal(name);
  }
  expect(await page.evaluate(() => (window as any).__MANUAL_CALLS__.slice(3))).toEqual(
    ['https://gemini.google.com/', 'https://copilot.microsoft.com/', 'https://alice.yandex.ru/']
      .map(url => ({type:'open', url, target:'_blank', features:'noopener,noreferrer'}))
  );
  const zone = dialog.getByRole('group',{name:'Вставить готовое изображение'});
  await expect(zone.getByRole('button', { name: 'Загрузить результат' })).toBeVisible();
  const paste = (target: ReturnType<typeof dialog.getByLabel>, type: 'text' | 'image') => target.evaluate((el,arg)=>{
    const data=new DataTransfer();
    if(arg.type==='text') data.setData('text/plain','sample text');
    else data.items.add(new File([Uint8Array.from(atob(arg.sample),x=>x.charCodeAt(0))],'clipboard.png',{type:'image/png'}));
    return el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
  },{type,sample});
  expect(await paste(description,'image')).toBe(true); // No global image-paste interception.
  expect(await paste(zone,'text')).toBe(true); // Ordinary text paste not prevented.
  await expect(dialog.getByRole('img',{name:'Изображение в галерее'})).toHaveCount(0);
  await zone.focus();
  expect(await paste(zone,'image')).toBe(false);
  await expect(dialog.getByRole('img',{name:'Изображение в галерее'})).toBeVisible();
  await expect(dialog.getByLabel('Название файла')).toHaveValue('clipboard');
  await dialog.locator('input[type=file][multiple]').setInputFiles({name:'second-map.png',mimeType:'image/png',buffer:Buffer.from(sample,'base64')});
  await expect(dialog.getByRole('button',{name:'Вариант 2',exact:true})).toBeVisible();
  await dialog.getByRole('button',{name:'Вариант 1',exact:true}).click();
  await dialog.getByLabel('Название файла').fill('Ручная карта');
  await dialog.getByRole('button',{name:'Сохранить в файлы мира'}).click();
  await expect(dialog.getByText('Изображение сохранено в файлах мира.')).toBeVisible();
  await dialog.getByLabel('Поместить на сцену').selectOption({index:1});
  await dialog.getByRole('button',{name:'Назначить фоном'}).click();
  const confirm = page.getByRole('dialog',{name:'Заменить фон сцены?'});
  if(await confirm.isVisible()) await confirm.getByRole('button',{name:'Заменить',exact:true}).click();
  await expect(dialog.getByText('Изображение сохранено и назначено сцене.')).toBeVisible();
  if(process.env.GENERATOR_SCREENSHOT_DIR) await page.screenshot({path:process.env.GENERATOR_SCREENSHOT_DIR+'/result-manual.png'});
  // Browser permission failure results in an explicit file-download fallback.
  await page.evaluate(() => { navigator.clipboard.write = async () => { throw new DOMException('denied','NotAllowedError'); }; });
  await dialog.getByRole('button',{name:'Копировать скетч',exact:true}).click();
  await expect(dialog.getByRole('button',{name:'Скачать скетч на устройство (PNG)',exact:true})).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await dialog.getByRole('button',{name:'Скачать скетч на устройство (PNG)',exact:true}).click();
  const downloaded=await downloadPromise;
  expect(downloaded.suggestedFilename()).toBe('sketch.png');
  await dialog.getByRole('button', { name: 'Сбросить черновик' }).click();
  await page.getByRole('dialog', { name: 'Сбросить черновик?' }).getByRole('button', { name: 'Сбросить', exact: true }).click();
  await expect(description).toHaveValue('');
  await dialog.getByText('Галерея', { exact: false }).click();
  await expect(dialog.getByRole('button', { name: 'Вариант 2' })).toBeVisible();

  await dialog.getByRole('button',{name:'Закрыть генератор'}).click();
  await page.getByRole('dialog',{name:'Закрыть генератор?'}).getByRole('button',{name:'Закрыть',exact:true}).click();
  const library = await openSettings(page);
  await selectWorkspaceOption(library, 'Разделы настроек', 'Файлы');
  await expect(library.getByText(/Ручная карта\.(png|webp)/)).toHaveCount(1);
});

test('reframing and browsing results preserve the sketch and undo history', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const dialog = await openGenerator(page);
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  const canvas = dialog.getByLabel('Полотно эскиза');
  const pixels = () => canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL());
  const blank = await pixels();
  await button('Вода').click();
  await canvas.click();
  const original = await pixels();
  expect(original).not.toBe(blank);

  await button('Персонаж').click();
  await expect(canvas).toHaveAttribute('width', '640');
  await expect(canvas).toHaveAttribute('height', '960');
  expect(await canvas.evaluate((el: HTMLCanvasElement) => [...el.getContext('2d')!.getImageData(320, 480, 1, 1).data]))
    .toEqual([105, 169, 219, 255]);
  await button('1:1').click();
  await button('Персонаж').click();
  await expect(button('1:1')).toHaveAttribute('aria-pressed', 'true');
  await button('Карта').click();
  expect(await pixels()).toBe(original);

  const result = await page.evaluate(() => {
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = 'tomato';
    ctx.fillRect(0, 0, c.width, c.height);
    return c.toDataURL().split(',')[1];
  });
  await dialog.locator('input[type=file][multiple]').setInputFiles({
    name: 'new-map.png', mimeType: 'image/png', buffer: Buffer.from(result, 'base64')
  });
  await expect(dialog.getByLabel('Название файла')).toHaveValue('new-map');
  await expect(canvas).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  await button('Эскиз').click();
  expect(await pixels()).toBe(original);
  await dialog.getByRole('button', { name: /Галерея/ }).click();
  await button('Рисовать поверх').click();
  await expect.poll(pixels).not.toBe(original);
  await button('Отменить').click();
  expect(await pixels()).toBe(original);
  await button('Отменить').click();
  expect(await pixels()).toBe(blank);
});

for (const entry of ['world', 'standalone']) {
  test('map starts square and remembers a manual format per mode in ' + entry, async ({ page }) => {
    if (entry === 'world') await openGenerator(page);
    else await page.goto('/#/tools/image-generator');
    const editor = page.getByRole('dialog', { name: 'Генератор изображений' });
    const button = (name: string) => editor.getByRole('button', { name, exact: true });
    const canvas = editor.getByLabel('Полотно эскиза');
    const format = async (ratio: string, width: number, height: number) => {
      await expect(button(ratio)).toHaveAttribute('aria-pressed', 'true');
      await expect(canvas).toHaveAttribute('width', String(width));
      await expect(canvas).toHaveAttribute('height', String(height));
    };
    await expect(editor.getByRole('button', { name: /^(3:2|1:1|2:3)$/ })).toHaveText(['3:2', '1:1', '2:3']);
    await format('1:1', 800, 800);
    await button('Локация').click();
    await format('3:2', 960, 640);
    await button('Персонаж').click();
    await format('2:3', 640, 960);
    await button('Карта').click();
    await format('1:1', 800, 800);
    await button('3:2').click();
    await canvas.click();
    await page.reload();
    await format('3:2', 960, 640);
    await button('Персонаж').click();
    await button('1:1').click();
    await page.reload();
    await format('1:1', 800, 800);
    await button('Карта').click();
    await format('3:2', 960, 640);
    await button('Персонаж').click();
    await format('1:1', 800, 800);
  });
}

async function openSketch(page: Page) {
  const dialog = await openGenerator(page);
  const canvas = dialog.getByLabel('Полотно эскиза');
  await expect(canvas).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await canvas.scrollIntoViewIfNeeded();
  const bounds = (await canvas.boundingBox())!;
  const [w, h] = await canvas.evaluate((c: HTMLCanvasElement) => [c.width, c.height]);
  const xy = (x: number, y: number) => [bounds.x + x * bounds.width / w, bounds.y + y * bounds.height / h] as const;
  return {
    dialog, canvas, bounds, xy,
    // Shape controls may wrap the toolbar. Map bitmap coordinates against the current canvas.
    move: async (x: number, y: number) => {
      const rect = (await canvas.boundingBox())!;
      await page.mouse.move(rect.x + x * rect.width / w, rect.y + y * rect.height / h);
    },
    button: (name: string) => dialog.getByRole('button', { name, exact: true }),
    pixels: () => canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL()),
    ink: (x: number, y: number) => canvas.evaluate((c: HTMLCanvasElement, [x, y]) =>
      c.getContext('2d')!.getImageData(x, y, 1, 1).data[0] > 0, [x, y])
  };
}

test('shape preview reacts to modifiers, moves with Space and cancels without an undo entry', async ({ page }) => {
  const { canvas, pixels, button, ink, move } = await openSketch(page);
  const { mouse, keyboard } = page;
  const empty = await pixels();
  await canvas.focus();
  await keyboard.press('o');
  await expect(button('Эллипс')).toHaveAttribute('aria-pressed', 'true');
  await move(320, 240);
  await mouse.down();
  await move(480, 320);
  expect(await ink(400, 240)).toBe(true);
  expect(await ink(320, 280)).toBe(true);
  expect(await ink(320, 240)).toBe(false);
  await keyboard.down('Shift');
  expect(await ink(400, 400)).toBe(true);
  await keyboard.down('Alt');
  expect(await ink(160, 240)).toBe(true);
  expect(await ink(320, 80)).toBe(true);
  await keyboard.up('Shift');
  expect(await ink(320, 160)).toBe(true);
  await keyboard.up('Alt');
  await mouse.up();
  const oval = await pixels();
  await keyboard.press('r');
  await move(100, 100);
  await mouse.down();
  await move(200, 140);
  await keyboard.down('Space');
  await move(300, 180);
  await keyboard.up('Space');
  await keyboard.down('Shift');
  await mouse.up();
  await keyboard.up('Shift');
  expect(await ink(100, 100)).toBe(false);
  expect(await ink(200, 140)).toBe(true);
  expect(await ink(300, 240)).toBe(true);
  const two = await pixels();
  await keyboard.press('b');
  await move(80, 80);
  await mouse.down();
  await move(700, 420);
  await keyboard.press('Escape');
  await mouse.up();
  await expect(canvas).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Закрыть генератор?' })).toHaveCount(0);
  expect(await pixels()).toBe(two);
  await keyboard.press('Control+z');
  expect(await pixels()).toBe(oval);
  await keyboard.press('Meta+z');
  expect(await pixels()).toBe(empty);
  await keyboard.press('Meta+Shift+z');
  expect(await pixels()).toBe(oval);
});

test('Russian layout shortcuts, grid snapping, sampler and temporary eraser work together', async ({ page }) => {
  const { canvas, pixels, button, ink, move, xy, dialog } = await openSketch(page);
  const { mouse, keyboard } = page;
  const ru = (code: string, key: string) => canvas.dispatchEvent('keydown', { code, key, bubbles: true });
  await canvas.focus();
  await ru('KeyS', 'ы');
  await ru('KeyG', 'п');
  await ru('KeyL', 'д');
  await expect(button('Привязка к сетке')).toHaveAttribute('aria-pressed', 'true');
  await expect(button('Сетка эскиза (G)')).toHaveAttribute('aria-pressed', 'true');
  await move(87, 93);
  await mouse.down();
  await keyboard.down('Shift');
  await move(241, 201);
  await mouse.up();
  await keyboard.up('Shift');
  expect(await ink(80, 80)).toBe(true);
  expect(await ink(239, 239)).toBe(true);
  expect(await ink(240, 200)).toBe(false);
  await ru('KeyB', 'и');
  await button('Вода').click();
  await mouse.click(...xy(413, 307));
  expect(await ink(413, 307)).toBe(false);
  expect(await ink(400, 320)).toBe(true);
  const drawn = await pixels();
  await button('Лес').click();
  await keyboard.down('Alt');
  await mouse.click(...xy(400, 320));
  await keyboard.up('Alt');
  await expect(dialog.getByLabel('Цвет кисти')).toHaveValue('#69a9db');
  expect(await pixels()).toBe(drawn);
  const range = dialog.getByRole('slider');
  await keyboard.down('e');
  await keyboard.press(']');
  await expect(range).toHaveValue('30');
  await mouse.click(...xy(413, 307));
  await keyboard.up('e');
  expect(await ink(400, 320)).toBe(false);
  await expect(button('Карандаш (B)')).toHaveAttribute('aria-pressed', 'true');
  await expect(range).toHaveValue('8');
  await keyboard.press('e');
  await expect(range).toHaveValue('30');
  await keyboard.press('Control+z');
  expect(await pixels()).toBe(drawn);
  const description = dialog.getByLabel('Описание', { exact: true });
  await description.pressSequentially('rblgos');
  await expect(description).toHaveValue('rblgos');
  await expect(button('Ластик (E)')).toHaveAttribute('aria-pressed', 'true');
});

test('wheel zoom stays anchored through drawing, pan and resize', async ({page}) => {
  const { canvas, pixels, ink, move, bounds, button, xy } = await openSketch(page);
  const { mouse, keyboard } = page;
  const empty = await pixels();
  await move(240, 160);
  await mouse.wheel(0, -240);
  await expect.poll(async () => (await canvas.boundingBox())!.width).toBeGreaterThan(bounds.width * 1.5);
  await mouse.click(...xy(240, 160));
  expect(await ink(240, 160)).toBe(true);
  const zoomed = (await canvas.boundingBox())!;
  const drawn = await pixels();
  await keyboard.down('Space');
  await mouse.down();
  await mouse.move(...xy(320, 160), { steps: 5 });
  await mouse.up();
  await keyboard.up('Space');
  const moved = (await canvas.boundingBox())!;
  expect(moved.x).toBeGreaterThan(zoomed.x + 20);
  await mouse.wheel(16, 2);
  await expect.poll(async () => (await canvas.boundingBox())!.x).toBeLessThan(moved.x - 10);
  await page.setViewportSize({ width: 1100, height: 780 });
  expect(await pixels()).toBe(drawn);
  await keyboard.press('0');
  await expect(button('Показать холст целиком')).toHaveText('100%');
  await keyboard.press('Control+z');
  expect(await pixels()).toBe(empty);
});

test('pinch zoom rolls back a touch mark and allows the next finger to draw', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { canvas, pixels, bounds, button, xy } = await openSketch(page);
  const empty = await pixels();
  const session = await context.newCDPSession(page);
  await session.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', positions: number[]) =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints: positions.map((pos, id) => {
      const [x, y] = xy(pos, 320);
      return { x, y, id };
    }) });
  await touch('touchStart', [320]);
  await touch('touchStart', [320, 640]);
  await touch('touchMove', [160, 800]);
  await touch('touchEnd', []);
  await expect.poll(async () => (await canvas.boundingBox())!.width).toBeGreaterThan(bounds.width * 1.5);
  expect(await pixels()).toBe(empty);
  await expect(button('Отменить')).toBeDisabled();
  await touch('touchStart', [340]);
  await touch('touchMove', [490]);
  await touch('touchEnd', []);
  await expect(button('Отменить')).toBeEnabled();
  expect(await pixels()).not.toBe(empty);
  await button('Отменить').click();
  expect(await pixels()).toBe(empty);
});

test('draft restores after reload and reset clears only the current world', async ({ page }) => {
  const d = await openGenerator(page);
  const button = (name: string) => d.getByRole('button', { name, exact: true });
  const description = d.getByLabel('Описание', { exact: true });
  const style = d.getByRole('combobox', { name: 'Стиль' });
  const canvas = d.getByLabel('Полотно эскиза');
  const pixels = () => canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL());
  const close = async () => {
    await button('Закрыть генератор').click();
    await expect(d).toHaveCount(0);
  };
  const worlds = async () => {
    const library = await openSettings(page);
    await selectWorkspaceOption(library, 'Разделы настроек', 'Миры');
    return library;
  };
  await button('Локация').click();
  await button('1:1').click();
  await description.fill('Мир А — ледяной зал');
  await style.selectOption('watercolor');
  await button('Вода').click();
  await button('Привязка к сетке').click();
  await button('Сетка эскиза (G)').click();
  await canvas.click();
  const original = await pixels();
  await page.setViewportSize({width:390,height:844});
  await button('Эллипс').click();
  await button('Из центра').click();
  await button('Круг').click();
  await close();
  await page.setViewportSize({width:1280,height:720});
  await page.reload();
  await reopenGenerator(page);
  await expect(description).toHaveValue('Мир А — ледяной зал');
  await expect(style).toHaveValue('watercolor');
  for (const name of ['Локация', '1:1', 'Вода', 'Привязка к сетке', 'Сетка эскиза (G)', 'Эллипс', 'Из центра', 'Круг']) {
    await expect(button(name)).toHaveAttribute('aria-pressed', 'true');
  }
  expect(await pixels()).toBe(original);
  await expect(button('Копировать скетч')).toBeEnabled();
  await close();
  const library = await worlds();
  await library.getByRole('button', { name: 'Новый мир', exact: true }).click();
  await expect(library.getByText('Новый мир создан.', { exact: true })).toBeVisible();
  await library.getByRole('button', { name: 'Закрыть библиотеку' }).click();
  await reopenGenerator(page);
  await expect(description).toHaveValue('');
  await expect(button('Копировать скетч')).toBeDisabled();
  await description.fill('Мир Б — порт');
  await close();
  await worlds();
  await library.getByRole('article').filter({ hasText: 'Игр:' }).getByRole('button', { name: 'Открыть', exact: true }).click();
  if (await library.isVisible()) await library.getByRole('button', { name: 'Закрыть библиотеку' }).click();
  await reopenGenerator(page);
  await expect(description).toHaveValue('Мир А — ледяной зал');
  expect(await pixels()).toBe(original);
  await button('Сбросить черновик').click();
  await page.getByRole('dialog', { name: 'Сбросить черновик?' }).getByRole('button', { name: 'Сбросить', exact: true }).click();
  await expect(description).toHaveValue('');
  await expect(style).toHaveValue('realistic');
  await expect(button('Копировать скетч')).toBeDisabled();
  await close();
  await page.reload();
  await reopenGenerator(page);
  await expect(description).toHaveValue('');
  await expect(button('Копировать скетч')).toBeDisabled();
  await close();
  await worlds();
  await library.getByRole('article').filter({ hasText: 'Игр:' }).getByRole('button', { name: 'Открыть', exact: true }).click();
  if (await library.isVisible()) await library.getByRole('button', { name: 'Закрыть библиотеку' }).click();
  await reopenGenerator(page);
  await expect(description).toHaveValue('Мир Б — порт');
});

test('failed draft save keeps edits open, retry succeeds and autosave survives a direct reload', async ({page}) => {
  const d = await openGenerator(page);
  const description = d.getByLabel('Описание', { exact: true });
  const close = d.getByRole('button', { name: 'Закрыть генератор' });
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value, key) {
      if (String(key).startsWith('image-draft:') && !sessionStorage.getItem('retry-draft')) {
        throw new DOMException('No space', 'QuotaExceededError');
      }
      return put.call(this, value, key);
    };
  });
  await description.fill('Не потерять рисунок');
  await expect(d.getByRole('alert')).toContainText('Черновик не сохранён');
  await close.click();
  const warning = page.getByRole('dialog', { name: 'Закрыть без сохранения?' });
  await warning.getByRole('button', { name: 'Отмена' }).click();
  await expect(description).toHaveValue('Не потерять рисунок');
  await page.evaluate(() => sessionStorage.setItem('retry-draft', 'yes'));
  await close.click();
  await expect(d).toHaveCount(0);
  await reopenGenerator(page);
  await expect(description).toHaveValue('Не потерять рисунок');
  await description.fill('Последняя версия');
  await page.reload();
  await expect(description).toHaveValue('Последняя версия');
});

test('a failed draft read cannot overwrite existing edits and can be retried', async ({page}) => {
  const dialog = await openGenerator(page);
  const description = dialog.getByLabel('Описание', { exact: true });
  await description.fill('Долина туманов');
  await dialog.getByRole('button', { name: 'Закрыть генератор' }).click();
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() => {
    const read = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function(key) {
      if (String(key).startsWith('image-draft:')) {
        IDBObjectStore.prototype.get = read;
        throw new DOMException('Read failed', 'UnknownError');
      }
      return read.call(this, key);
    };
  });
  await page.getByLabel('Чат игры').getByRole('button', { name: 'Ещё', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Генератор изображений', exact: true }).click();
  const loader = page.getByRole('dialog', { name: 'Черновик генератора' });
  await expect(loader.getByRole('alert')).toContainText('Не удалось открыть черновик');
  await expect(dialog).toHaveCount(0);
  await loader.getByRole('button', { name: 'Повторить' }).click();
  await expect(description).toHaveValue('Долина туманов');
});

test('sketch uses the world image format and survives picker, reload and edits without rewriting the assigned map', async ({ page, browser, browserName }, info) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.addInitScript(() => {
    // Assets are immutable; writes now use add rather than put.
    for (const method of ['add', 'put'] as const) {
      const write = IDBObjectStore.prototype[method];
      IDBObjectStore.prototype[method] = function(value, key) {
        if (this.transaction.db.name === 'daggerheart-play-assets') {
          if (sessionStorage.getItem('failBlob')) throw new DOMException('Full', 'QuotaExceededError');
          sessionStorage.setItem('blobWrites', String(Number(sessionStorage.getItem('blobWrites')) + 1));
        }
        return write.call(this, value, key);
      };
    }
  });
  await installDeterministicP2PTransport(page);
  await page.goto('/');
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('Мои миры');
  await click('Новый мир');
  await expect(page.getByText('Новый мир создан.')).toBeVisible();
  await click('Закрыть миры');
  await click('Открыть игру');
  const settings = await openSettings(page);
  const section = (name: string) => selectWorkspaceOption(settings, 'Разделы настроек', name);
  await section('Файлы');
  const label = 'Показывать встроенные ресурсы';
  await settings.getByRole('checkbox', { name: label }).uncheck();
  await expect(settings.getByText('Файлов пока нет')).toBeVisible();
  await click('Закрыть библиотеку');
  const d = await reopenGenerator(page);
  const canvas = d.getByLabel('Полотно эскиза');
  const pixels = () => canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL('image/png'));
  const save = d.getByRole('button', { name: 'Сохранить скетч в файлы мира' });
  const close = async () => {
    await d.getByRole('button', { name: 'Закрыть генератор' }).click();
    await expect(d).toHaveCount(0);
  };
  await expect(save).toBeDisabled();
  await d.getByRole('button', { name: 'Вода', exact: true }).click();
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * .4, box.y + 1);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * .6, box.y + box.height * .6, { steps: 8 });
  await page.mouse.move(box.x + box.width * .5, box.y + box.height - 1, { steps: 8 });
  await page.mouse.up();
  const original = await pixels();
  // WebKit can decode WebP but may return PNG when asked to encode WebP.
  const expected = await canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL('image/webp', 0.84));
  const ext = expected.startsWith('data:image/webp;') ? 'webp' : 'png';
  if (browserName === 'chromium') expect(ext).toBe('webp');
  const firstName = `Скетч 1.${ext}`;
  const secondName = `Скетч 2.${ext}`;
  await page.evaluate(() => sessionStorage.setItem('failBlob', '1'));
  await save.click();
  await expect(d.getByRole('alert')).toContainText('Не удалось сохранить скетч');
  expect(await pixels()).toBe(original);
  await page.evaluate(() => sessionStorage.removeItem('failBlob'));
  await save.click();
  await expect(d.getByTitle(`${firstName} в файлах мира`)).toBeVisible();
  await expect(d.getByRole('alert')).toHaveCount(0);
  if (process.env.GENERATOR_SCREENSHOT_DIR) await page.screenshot({ path: process.env.GENERATOR_SCREENSHOT_DIR + '/saved.png' });
  await close();

  const readMap = (target = page) => target.evaluate(async firstName => {
    function read<T>(request: IDBRequest<T>): Promise<T> {
      return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    }
    const db = await read(indexedDB.open('daggerheart-play-game'));
    const library = await read(db.transaction('documents').objectStore('documents').get('current-game'));
    db.close();
    const world = library.worlds[library.activeWorldId];
    const sketches = Object.values(world.shared.assets) as Array<{ id: string; name: string; mimeType: string }>;
    const first = sketches.find(a => a.name === firstName)!;
    const scenes = Object.values(world.games[world.activeGameId].state.sceneTable.scenes) as Array<{ backgroundAssetId?: string }>;
    const files = await read(indexedDB.open('daggerheart-play-assets'));
    const blob = await read(files.transaction('assets').objectStore('assets').get(first.id));
    files.close();
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(new Blob([blob.bytes], { type: blob.type }));
    });
    const signature = String.fromCharCode(...new Uint8Array(blob.bytes, 0, 12));
    return { data, mimeType: first.mimeType, type: blob.type, signature: signature.slice(0, 4) + signature.slice(8),
      id: first.id, assigned: scenes.some(s => s.backgroundAssetId === first.id),
      count: sketches.length, writes: Number(sessionStorage.getItem('blobWrites')) };
  }, firstName);
  const snapshot = await readMap();
  expect(snapshot).toMatchObject({ mimeType: `image/${ext}`, type: `image/${ext}`, assigned: false, count: 1, writes: 1 });
  if (ext === 'webp') expect(snapshot.signature).toBe('RIFFWEBP');
  else expect(snapshot.signature.startsWith('\x89PNG')).toBe(true);
  expect(snapshot.data === expected).toBe(true);
  const library = await openGameLibrary(page);
  await selectWorkspaceOption(library, 'Разделы библиотеки', 'Сцены');
  await library.locator('.player-tools-scene-preview').getByRole('button', { name: 'Из хранилища' }).click();
  const picker = page.getByRole('dialog', { name: 'Выбор файла мира' });
  await expect(picker.getByRole('checkbox', { name: label })).not.toBeChecked();
  await expect(picker.getByRole('button', { name: /^Выбрать / })).toHaveCount(1);
  await expect.poll(() => picker.locator('img').evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([800, 800]);
  if (process.env.GENERATOR_SCREENSHOT_DIR) await page.screenshot({ path: process.env.GENERATOR_SCREENSHOT_DIR + '/picker.png' });
  await picker.getByRole('button', { name: `Выбрать ${firstName}` }).click();
  await expect(picker).toHaveCount(0);
  await library.getByRole('button', { name: 'Закрыть библиотеку' }).click();
  await expect.poll(async () => (await readMap()).assigned).toBe(true);
  // Read the actual rendered background, including after import into a fresh profile.
  const background = (target: Page) => target.locator('.player-view__scene-image').evaluate(async el => {
    const url = getComputedStyle(el).backgroundImage.match(/blob:[^"')]+/)?.[0];
    if (!url) return '';
    const blob = await (await fetch(url)).blob();
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  });
  await page.reload();
  await expect.poll(async () => (await background(page)) === snapshot.data).toBe(true);
  await reopenGenerator(page);
  expect(await pixels()).toBe(original);
  await save.click();
  await expect(d.getByTitle(`${firstName} в файлах мира`)).toBeVisible();
  expect(await readMap()).toEqual({ ...snapshot, assigned: true });
  await canvas.click({ position: { x: 60, y: 60 } });
  expect(await pixels()).not.toBe(original);
  await save.click();
  await expect(d.getByTitle(`${secondName} в файлах мира`)).toBeVisible();
  expect(await readMap()).toEqual({ ...snapshot, assigned: true, count: 2, writes: 2 });
  await close();
  expect((await background(page)) === snapshot.data).toBe(true);
  await openSettings(page);
  await section('Файлы');
  await expect(settings.getByRole('checkbox', { name: label })).not.toBeChecked();
  await expect(settings.getByRole('heading', { name: new RegExp(`^Скетч [12]\\.${ext}$`) })).toHaveCount(2);
  await expect(settings.locator('.dh-card img')).toHaveCount(2);
  await page.screenshot({ path: info.outputPath('versions.png') });
  await section('Резервные копии');
  const download = page.waitForEvent('download');
  await click('Скачать архив');
  const archive = await download;
  expect(archive.suggestedFilename()).toMatch(/\.dhworld$/);
  const fresh = await browser.newPage();
  try {
    await installDeterministicP2PTransport(fresh);
    await fresh.goto('/');
    await fresh.getByRole('button', { name: 'Мои миры' }).click();
    await fresh.locator('input[type="file"][accept*=".dhworld"]').first().setInputFiles(await archive.path());
    await expect(fresh.getByText(/Мир импортирован/)).toBeVisible();
    await fresh.getByRole('button', { name: 'Закрыть миры' }).click();
    await fresh.getByRole('button', { name: 'Открыть игру' }).click();
    await expect.poll(async () => (await background(fresh)) === snapshot.data).toBe(true);
    const imported = await readMap(fresh);
    expect(imported).toMatchObject({ mimeType: snapshot.mimeType, type: snapshot.type, signature: snapshot.signature, count: 2, assigned: true });
    expect(imported.data === snapshot.data).toBe(true);
    await fresh.screenshot({ path: info.outputPath('restored.png') });
    const restored = await openSettings(fresh);
    await selectWorkspaceOption(restored, 'Разделы настроек', 'Файлы');
    await expect(restored.getByRole('heading', { name: new RegExp(`^Скетч [12]\\.${ext}$`) })).toHaveCount(2);
    await archive.saveAs(info.outputPath('sketch.dhworld'));
  } finally {
    await fresh.close();
  }
});

test('dropping a reference on the canvas is undoable and separate from importing a result', async ({page}) => {
  const dialog = await openGenerator(page);
  const canvas = dialog.getByLabel('Полотно эскиза');
  const pixels = () => canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL());
  await canvas.click();
  const original = await pixels();
  const drop = (target: typeof canvas) => target.evaluate(async el => {
    const sample = document.createElement('canvas');
    const ctx = sample.getContext('2d')!;
    ctx.fillStyle = '#4a8864';
    ctx.fillRect(0, 0, sample.width, sample.height);
    const png = await new Promise<Blob>(resolve => sample.toBlob(blob => resolve(blob!)));
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([png], 'grove.png', { type: png.type }));
    for (const type of ['dragover', 'drop']) {
      el.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }));
    }
  });
  await drop(canvas);
  await expect.poll(pixels).not.toBe(original);
  await expect(dialog.getByRole('img', { name: 'Изображение в галерее' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Отменить', exact: true }).click();
  expect(await pixels()).toBe(original);
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Скачать скетч на устройство (PNG)' }).click();
  expect((await download).suggestedFilename()).toBe('sketch.png');
  await drop(dialog.getByRole('group', { name: 'Вставить готовое изображение' }));
  await expect(dialog.getByLabel('Название файла')).toHaveValue('grove');
  await dialog.getByRole('button', { name: 'Эскиз', exact: true }).click();
  expect(await pixels()).toBe(original);
});

for (const width of [1280, 390]) {
  test(`draw over a world image and save a separate sketch at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 720 });
    const dialog = await openGenerator(page);
    const button = (name: string) => dialog.getByRole('button', { name, exact: true });
    const canvas = dialog.getByLabel('Полотно эскиза');
    const pixels = () => canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL());
    await canvas.click();
    const original = await pixels();
    const output = dialog.getByRole('region', { name: 'Эскиз', exact: true }).getByRole('group', { name: 'Сохранение скетча' });
    await expect(output.getByRole('button', { name: 'Сохранить скетч в файлы мира' })).toBeEnabled();
    await expect(output.getByRole('button', { name: 'Скачать скетч на устройство (PNG)' })).toBeEnabled();
    if (width === 390) await selectWorkspaceOption(dialog, 'Раздел генератора', 'Описание');
    await expect(dialog.getByText('Добавить фон', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Заменит рисунок', { exact: true })).toBeVisible();
    const sample = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 600;
      c.height = 400;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#385943';
      ctx.fillRect(0, 0, 600, 400);
      ctx.fillStyle = '#477eaa';
      ctx.fillRect(250, 0, 100, 400);
      ctx.fillStyle = '#ccab75';
      ctx.fillRect(200, 140, 200, 32);
      return c.toDataURL().split(',')[1];
    });
    if (width === 390) await selectWorkspaceOption(dialog, 'Раздел генератора', 'Результат');
    const chooser = page.waitForEvent('filechooser');
    await button('Загрузить результат').click();
    await (await chooser).setFiles({ name: 'Мост.png', mimeType: 'image/png', buffer: Buffer.from(sample, 'base64') });
    await button('Сохранить в файлы мира').click();
    await expect(dialog.getByText('Изображение сохранено в файлах мира.')).toBeVisible();
    await button('Эскиз').click();
    expect(await pixels()).toBe(original);

    const picker = page.getByRole('dialog', { name: 'Выбор файла мира' });
    const openPicker = button('Загрузить на холст из файлов мира');
    if (width === 390) await selectWorkspaceOption(dialog, 'Раздел генератора', 'Описание');
    await openPicker.click();
    await page.keyboard.press('Escape');
    await expect(picker).toHaveCount(0);
    await expect(dialog).toBeVisible();
    expect(await pixels()).toBe(original);
    const pickMap = async () => {
      if (width === 390) await selectWorkspaceOption(dialog, 'Раздел генератора', 'Описание');
      await openPicker.click();
      await picker.getByLabel('Поиск файлов').fill('Мост');
      const map = picker.getByRole('button', { name: /^Выбрать Мост\.(png|webp)$/ });
      await map.scrollIntoViewIfNeeded();
      if (process.env.GENERATOR_SCREENSHOT_DIR) {
        await picker.locator('img').evaluate((el: HTMLImageElement) => el.decode());
        await page.screenshot({ path: process.env.GENERATOR_SCREENSHOT_DIR + '/world-picker-' + width + '.png' });
      }
      await map.click();
      await expect(picker).toHaveCount(0);
      if (width === 390) await selectWorkspaceOption(dialog, 'Раздел генератора', 'Скетч');
    };
    await pickMap();
    await expect.poll(pixels).not.toBe(original);
    const loaded = await pixels();
    await canvas.click();
    expect(await pixels()).not.toBe(loaded);
    await button('Отменить').click();
    expect(await pixels()).toBe(loaded);
    await button('Отменить').click();
    expect(await pixels()).toBe(original);
    await button('Повторить').click();
    await button('Повторить').click();
    await button('Сохранить скетч в файлы мира').click();
    await expect(dialog.getByTitle(/^Скетч 1\.(png|webp) в файлах мира$/)).toBeVisible();
    await pickMap();
    await expect.poll(pixels).toBe(loaded);
  });
}

test('fast brush dots and strokes survive early capture loss, blur, undo and reload', async ({ page }) => {
  const dialog = await openGenerator(page);
  const canvas = dialog.getByLabel('Полотно эскиза');
  const pixels = () => canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL());
  const box = (await canvas.boundingBox())!;
  const initial = await pixels();
  const scale = Math.min(1, box.width / 540);
  const stroke = async (x: number, length: number) => {
    await page.mouse.move(box.x + x * scale, box.y + 56);
    await page.mouse.down();
    if (length) await page.mouse.move(box.x + x * scale + (length > 2 ? length * scale : length), box.y + 57);
  };
  const undo = dialog.getByRole('button', { name: 'Отменить', exact: true });
  const redo = dialog.getByRole('button', { name: 'Повторить', exact: true });
  for (let i = 0; i < 12; i++) {
    await stroke(24 + i * 20, i % 3);
    await page.mouse.up();
  }
  await stroke(280, 155);
  await page.mouse.up();
  const paths = await pixels();
  expect(paths).not.toBe(initial);
  const marks = await canvas.evaluate((c: HTMLCanvasElement, scale) => {
    const rect = c.getBoundingClientRect();
    const ink = (x: number) => c.getContext('2d')!.getImageData(x * scale * c.width / rect.width, 56 * c.height / rect.height, 1, 1).data[0] > 0;
    return [...Array.from({length:12}, (_, i) => ink(24 + i * 20)), ink(355)];
  }, scale);
  expect(marks.every(Boolean)).toBe(true);
  await canvas.evaluate(el => el.addEventListener('gotpointercapture', event => {
    el.releasePointerCapture((event as PointerEvent).pointerId);
  }, { once: true }));
  await stroke(465, 2);
  const visible = await pixels();
  expect(visible).not.toBe(paths);
  await page.mouse.up();
  expect(await pixels()).toBe(visible);
  await undo.click();
  expect(await pixels()).toBe(paths);
  await redo.click();
  expect(await pixels()).toBe(visible);
  await stroke(508, 1);
  const last = await pixels();
  expect(last).not.toBe(visible);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.mouse.up();
  expect(await pixels()).toBe(last);
  await page.reload();
  await expect(dialog).toBeVisible();
  expect(await pixels()).toBe(last);
  await undo.click();
  expect(await pixels()).toBe(visible);
  await redo.click();
  expect(await pixels()).toBe(last);
});

test('world editor follows menu, reload, history and direct links', async ({ page }) => {
  const d = await openGenerator(page);
  await expect(page).toHaveURL(/#\/game\/image-generator$/);
  const description = d.getByLabel('Описание', {exact:true});
  await description.fill('Мост у крепости');
  const canvas = d.getByLabel('Полотно эскиза');
  await canvas.click();
  const pixels = () => canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL());
  const original = await pixels();
  await page.reload();
  await expect(description).toHaveValue('Мост у крепости');
  expect((await pixels()) === original).toBe(true);
  await page.goBack();
  await expect(page).toHaveURL(/#\/game$/);
  await expect(d).toHaveCount(0);
  await page.goForward();
  await expect(description).toHaveValue('Мост у крепости');
  await d.getByRole('button',{name:'Закрыть генератор'}).click();
  await expect(page).toHaveURL(/#\/game$/);
  await page.goto('/#/game/image-generator');
  await expect(description).toHaveValue('Мост у крепости');
  await d.getByRole('button',{name:'Закрыть генератор'}).click();
  await expect(page).toHaveURL(/#\/game$/);
  await page.getByLabel('Чат игры').getByRole('button',{name:'Ещё',exact:true}).click();
  await expect(page.getByRole('menuitem',{name:'Генератор изображений',exact:true})).toBeVisible();
});

test('standalone link keeps its own draft, works without login, and never offers world actions', async ({ page }) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/#/tools/image-generator');
  const d = page.getByRole('dialog',{name:'Генератор изображений'});
  await expect(d).toBeVisible();
  await expect(d.getByRole('button',{name:/файл.*мира|Загрузить результат|Сгенерировать/, includeHidden:true})).toHaveCount(0);
  await expect(page.locator('[data-vtt-root]')).toHaveCount(0);
  await selectWorkspaceOption(d, 'Раздел генератора', 'Описание');
  await expect(d.getByRole('button',{name:'Загрузить на холст с устройства'})).toBeVisible();
  const description = d.getByLabel('Описание', {exact:true});
  await description.fill('Без мира');
  const canvas = d.getByLabel('Полотно эскиза');
  await selectWorkspaceOption(d, 'Раздел генератора', 'Скетч');
  await canvas.click();
  const pixels = () => canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL());
  const original = await pixels();
  await page.reload();
  await expect(description).toHaveValue('Без мира');
  expect((await pixels()) === original).toBe(true);
  expect(await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(resolve => {
      const request = indexedDB.open('daggerheart-play-game');
      request.onsuccess = () => resolve(request.result);
    });
    const read = db.transaction('documents').objectStore('documents').get('current-game');
    const exists = await new Promise<boolean>(resolve => { read.onsuccess = () => resolve(!!read.result); });
    db.close();
    return exists;
  })).toBe(false);
  await selectWorkspaceOption(d, 'Раздел генератора', 'Результат');
  await expect(d.getByRole('button',{name:'Копировать скетч'})).toBeEnabled();
  await expect(d.getByRole('button',{name:'Копировать промпт'})).toBeEnabled();
  await selectWorkspaceOption(d, 'Раздел генератора', 'Скетч');
  const download = page.waitForEvent('download');
  await d.getByRole('button',{name:'Скачать скетч на устройство (PNG)'}).click();
  expect((await download).suggestedFilename()).toBe('sketch.png');
  await page.goto('/#/game/image-generator');
  await expect(d.getByRole('button',{name:'Сохранить скетч в файлы мира'})).toBeVisible();
  await expect(description).toHaveValue('');
  await selectWorkspaceOption(d, 'Раздел генератора', 'Описание');
  await description.fill('В мире');
  await page.goBack();
  await expect(description).toHaveValue('Без мира');
  await page.goForward();
  await expect(description).toHaveValue('В мире');
  await page.goBack();
  await expect(description).toHaveValue('Без мира');
  await d.getByRole('button',{name:'Закрыть генератор'}).click();
  await expect(d).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
});

test('player deep link offers only local sketch tools, including on reload', async ({page}) => {
  await openPlayerGame(page);
  await page.goto('/#/game/image-generator');
  const d = page.getByRole('dialog', { name: 'Генератор изображений' });
  await expect(d.getByLabel('Полотно эскиза')).toBeVisible();
  await expect(d.getByRole('button', { name: /файл.*мира|Загрузить результат|Сгенерировать/ })).toHaveCount(0);
  await page.reload();
  await expect(d.getByLabel('Полотно эскиза')).toBeVisible();
  await expect(d.getByRole('button', { name: /файл.*мира|Загрузить результат|Сгенерировать/ })).toHaveCount(0);
});

test('Back asks before dropping unsaved gallery images and returns to the game on confirmation', async ({page}) => {
  const d = await openGenerator(page);
  const png = await d.getByLabel('Полотно эскиза').evaluate((c:HTMLCanvasElement)=>c.toDataURL().split(',')[1]);
  await d.locator('input[type=file][multiple]').setInputFiles({name:'test.png', mimeType:'image/png', buffer:Buffer.from(png,'base64')});
  await expect(d.getByLabel('Название файла')).toHaveValue('test');
  await page.goBack();
  const confirm = page.getByRole('dialog',{name:'Закрыть генератор?'});
  await confirm.getByRole('button',{name:'Отмена'}).click();
  await expect(page).toHaveURL(/#\/game\/image-generator$/);
  await expect(d.getByLabel('Название файла')).toHaveValue('test');
  await page.goBack();
  await confirm.getByRole('button',{name:'Закрыть',exact:true}).click();
  await expect(page).toHaveURL(/#\/game$/);
  await expect(d).toHaveCount(0);
});

test('grid visibility and snapping are independent in all four states and after reload', async ({ page }) => {
  const { canvas, button, ink, pixels } = await openSketch(page);
  await button('Отрезок').click();
  const grid = button('Сетка эскиза (G)');
  const snap = button('Привязка к сетке');
  for (const [visible, magnetic] of [[false,false], [true,false], [true,true], [false,true]]) {
    if ((await grid.getAttribute('aria-pressed')) !== String(visible)) await grid.click();
    if ((await snap.getAttribute('aria-pressed')) !== String(magnetic)) await snap.click();
    await page.reload();
    await expect(grid).toHaveAttribute('aria-pressed', String(visible));
    await expect(snap).toHaveAttribute('aria-pressed', String(magnetic));
    await expect(canvas.locator('~ div')).toHaveCount(visible ? 1 : 0);
    await expect(button('Отрезок')).toHaveAttribute('aria-pressed', 'true');
    await page.evaluate(() => document.fonts.ready);
    await canvas.scrollIntoViewIfNeeded();
    const r = (await canvas.boundingBox())!;
    const [w, h] = await canvas.evaluate((c: HTMLCanvasElement) => [c.width, c.height]);
    const move = (x: number, y: number) => page.mouse.move(r.x + x * r.width / w, r.y + y * r.height / h);
    await move(92, 93);
    await expect(page.locator('[data-snap=true]')).toHaveCount(magnetic ? 1 : 0);
    await page.mouse.down();
    await move(252, 93);
    await page.mouse.up();
    expect(await ink(160, 80)).toBe(magnetic);
    expect(await ink(160, 93)).toBe(!magnetic);
    const path = await pixels();
    await page.reload();
    await expect(canvas).toBeVisible();
    expect((await pixels()) === path).toBe(true);
    await button('Отменить').click();
    expect(await ink(160, 80)).toBe(false);
    expect(await ink(160, 93)).toBe(false);
  }
});

test('bucket fills closed pixels while the shape toggle affects only future rectangles and ellipses', async ({ page }) => {
  const { canvas, xy, move, button, pixels, ink } = await openSketch(page);
  const draw = async (x: number, y: number) => {
    await move(x,y);
    await page.mouse.down();
    await move(x + 180, y + 120);
    await page.mouse.up();
  };
  const fill = button('Заливка новых фигур');
  const bucket = button('Залить область');
  await expect(bucket).toBeEnabled();
  await button('Прямоугольник').click();
  await draw(80,80);
  expect(await ink(165,140)).toBe(false);
  await button('Эллипс').click();
  await draw(360,80);
  const contours = await pixels();
  await fill.click();
  expect((await pixels()) === contours).toBe(true);
  await button('Вода').click();
  await draw(360,320);
  expect(await ink(450,380)).toBe(true);
  await button('Прямоугольник').click();
  await draw(80,320);
  expect(await ink(170,380)).toBe(true);
  const before = await pixels();
  await page.keyboard.press('f');
  await expect(bucket).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.click(...xy(165,140));
  await page.mouse.click(...xy(165,140)); // Same colour must not add a second undo entry.
  expect(await ink(165,140)).toBe(true);
  expect(await ink(70,140)).toBe(false);
  expect(await ink(450,140)).toBe(false);
  await button('Отменить').click();
  expect((await pixels()) === before).toBe(true);
  await button('Повторить').click();
  expect(await ink(165,140)).toBe(true);
  await button('Лес').click();
  await page.mouse.click(...xy(450,140));
  expect(await ink(450,140)).toBe(true);
  expect(await ink(361,81)).toBe(false);
  const filled = await pixels();
  await page.reload();
  await expect(bucket).toHaveAttribute('aria-pressed','true');
  expect((await pixels()) === filled).toBe(true);
  await button('Эллипс').click();
  await expect(fill).toHaveAttribute('aria-pressed','true');
  await button('Сохранить скетч в файлы мира').click();
  await expect(page.getByTitle(/^Скетч 1\.(webp|png) в файлах мира$/)).toBeVisible();
});

test('magnetic pencil closes a continuous room in one stroke, including fast jumps and a hidden grid', async ({page}) => {
  const {canvas, pixels, button, ink, move, xy} = await openSketch(page);
  const initialBounds = await canvas.boundingBox();
  const empty = await pixels();
  await button('Привязка к сетке').click();
  await expect(button('Сетка эскиза (G)')).toHaveAttribute('aria-pressed', 'false');
  expect(await canvas.boundingBox()).toEqual(initialBounds);
  await move(92, 93);
  const cursor = page.locator('[data-snap=true]');
  await expect(cursor).toBeVisible();
  const ring = (await cursor.boundingBox())!;
  const node = xy(80, 80);
  expect(Math.abs(ring.x + ring.width / 2 - node[0])).toBeLessThan(2);
  expect(Math.abs(ring.y + ring.height / 2 - node[1])).toBeLessThan(2);
  await page.mouse.down();
  await page.mouse.move(...xy(487, 88), {steps: 16});
  await move(473, 331);
  await move(68, 312);
  await move(76, 88);
  await page.mouse.up();
  expect(await ink(92, 93)).toBe(false);
  const closed = await pixels();
  expect(await canvas.evaluate((c: HTMLCanvasElement) => {
    const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    const white = (x: number, y: number) => data[(y * c.width + x) * 4] === 255;
    for (let x = 80; x <= 480; x++) if (!white(x, 80) || !white(x, 320)) return false;
    for (let y = 80; y <= 320; y++) if (!white(80, y) || !white(480, y)) return false;
    return true;
  })).toBe(true);
  await button('Отменить').click();
  expect((await pixels()) === empty).toBe(true);
  await button('Повторить').click();
  expect((await pixels()) === closed).toBe(true);
  await button('Залить область').click();
  await button('Вода').click();
  await page.mouse.click(...xy(92, 93)); // The bucket must hit the interior, not the nearby node.
  expect(await ink(200, 200)).toBe(true);
  expect(await ink(40, 200)).toBe(false);
  await button('Отменить').click();
  expect((await pixels()) === closed).toBe(true);
  await button('Ластик (E)').click();
  await move(137, 97);
  await page.mouse.down();
  await move(413, 93);
  await page.mouse.up();
  expect(await ink(240, 80)).toBe(false);
  expect(await ink(80, 80)).toBe(true);
  expect(await ink(480, 80)).toBe(true);
  await button('Отменить').click();
  expect((await pixels()) === closed).toBe(true);
});

test('magnetic eraser retraces skipped nodes and short marks, while both tools can draw freely', async ({page}) => {
  const {canvas, pixels, button, ink, move, xy} = await openSketch(page);
  const stroke = async (x: number, y: number, toX: number, toY: number) => {
    await move(x, y);
    await page.mouse.down();
    await move(toX, toY);
    await page.mouse.up();
  };
  await button('Сетка эскиза (G)').click();
  await button('Привязка к сетке').click();
  await stroke(94, 92, 95, 93);
  expect(await ink(80, 80)).toBe(true);
  expect(await ink(94, 92)).toBe(false);
  await stroke(89, 173, 397, 308);
  // Between (80,160) and (400,320) each intermediate step hits a node.
  for (let i = 0; i <= 8; i++) expect(await ink(80 + i * 40, 160 + Math.round(i / 2) * 40)).toBe(true);
  const drawing = await pixels();
  await button('Ластик (E)').click();
  await stroke(416, 337, 68, 149);
  expect(await canvas.evaluate((c: HTMLCanvasElement) =>
    c.getContext('2d')!.getImageData(0, 120, c.width, 240).data.some((v, i) => i % 4 === 0 && v > 0)
  )).toBe(false);
  expect(await ink(80, 80)).toBe(true);
  await page.mouse.click(...xy(96, 96));
  expect(await ink(80, 80)).toBe(false);
  await button('Отменить').click();
  await button('Отменить').click();
  expect((await pixels()) === drawing).toBe(true);
  await button('Привязка к сетке').click();
  await button('Карандаш (B)').click();
  await stroke(92, 417, 405, 417);
  expect(await ink(240, 417)).toBe(true);
  expect(await ink(240, 400)).toBe(false);
  await button('Ластик (E)').click();
  await stroke(100, 417, 310, 417);
  expect(await ink(240, 417)).toBe(false);
  expect(await ink(400, 417)).toBe(true);
  await button('Отменить').click();
  expect(await ink(240, 417)).toBe(true);
});
