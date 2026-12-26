import { expect, test, type Page } from '@playwright/test';
import { openGmGame } from './game-route-helpers';
import { openGameLibrary } from './tools-helpers';

async function openGeneratorSettings(page: Page) {
  const library = await openGameLibrary(page);
  await library.getByLabel('Разделы библиотеки').getByRole('button', { name: 'Настройки', exact: true }).click();
  await library.getByLabel('Разделы настроек').getByRole('button', { name: 'Игра', exact: true }).click();
  return library;
}
async function openGenerator(page: Page) {
  await openGmGame(page);
  const library = await openGeneratorSettings(page);
  await library.getByRole('checkbox', {name:'Генератор изображений',exact:true}).check();
  await library.getByRole('button', {name:'Закрыть библиотеку'}).click();
  await page.getByLabel('Чат игры').getByRole('button',{name:'Ещё',exact:true}).click();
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
  const confirm = page.getByRole('dialog',{name:'Закрыть генератор?'});
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button',{name:'Отмена'}).click();
  await expect(dialog).toBeVisible();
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
  await expect(dialog.getByRole('button',{name:'Сгенерировать',exact:true})).toBeEnabled();
  await dialog.getByRole('button',{name:'Сгенерировать',exact:true}).click();
  await expect(dialog.getByRole('img',{name:'Изображение в галерее'})).toBeVisible();
  await dialog.getByRole('button',{name:'Развернуть изображение'}).click();
  const preview = page.getByRole('dialog',{name:'Просмотр изображения'});
  await expect(preview.getByRole('img',{name:'Полноразмерное изображение'})).toBeVisible();
  await preview.getByRole('button',{name:'Закрыть просмотр'}).click();
  const request = await page.evaluate(()=>(window as any).__IMAGE_REQUESTS__ as Array<Record<string,unknown>>);
  expect(request).toHaveLength(1);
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
  await page.getByRole('dialog',{name:'Закрыть генератор?'}).getByRole('button',{name:'Закрыть',exact:true}).click();
  const library = await openGeneratorSettings(page);
  await library.getByLabel('Разделы настроек').getByRole('button',{name:'Файлы',exact:true}).click();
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
  await dialog.getByRole('region',{name:'Эскиз',exact:true}).locator('input[type=file]').setInputFiles({name:'reference.png',mimeType:'image/png',buffer:Buffer.from(data,'base64')});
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
  expect(bounds!.width / bounds!.height).toBeCloseTo(1.5, 2);
  await expect(dialog.getByRole('button',{name:'Закрыть генератор'})).toBeInViewport();
});

test('generator is hidden by default, local switch survives reload and hides the menu again', async ({page}) => {
  await openGmGame(page);
  const chat = page.getByLabel('Чат игры');
  await chat.getByRole('button',{name:'Ещё',exact:true}).click();
  await expect(page.getByRole('menuitem',{name:'Генератор изображений',exact:true})).toHaveCount(0);
  await page.keyboard.press('Escape');
  let library = await openGeneratorSettings(page);
  const flag = library.getByRole('checkbox',{name:'Генератор изображений',exact:true});
  await expect(flag).not.toBeChecked();
  await flag.check();
  await library.getByRole('button',{name:'Закрыть библиотеку'}).click();
  await page.reload();
  await chat.getByRole('button',{name:'Ещё',exact:true}).click();
  await expect(page.getByRole('menuitem',{name:'Генератор изображений',exact:true})).toBeVisible();
  await page.keyboard.press('Escape');
  library = await openGeneratorSettings(page);
  await expect(library.getByRole('checkbox',{name:'Генератор изображений',exact:true})).toBeChecked();
  await library.getByRole('checkbox',{name:'Генератор изображений',exact:true}).uncheck();
  await library.getByRole('button',{name:'Закрыть библиотеку'}).click();
  await chat.getByRole('button',{name:'Ещё',exact:true}).click();
  await expect(page.getByRole('menuitem',{name:'Генератор изображений',exact:true})).toHaveCount(0);
});

test('manual handoff copies separate MIME types, opens plain ChatGPT, and accepts only result-zone image paste', async ({page}) => {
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
  await dialog.getByRole('button',{name:'Открыть ChatGPT',exact:true}).click();
  await dialog.getByRole('button',{name:'Копировать скетч',exact:true}).click();
  await expect(dialog.getByText('Эскиз скопирован как PNG.')).toBeVisible();
  await dialog.getByRole('button',{name:'Копировать промпт',exact:true}).click();
  await expect(dialog.getByText('Промпт скопирован.')).toBeVisible();
  const calls = await page.evaluate(()=>(window as any).__MANUAL_CALLS__);
  expect(calls).toEqual([
    {type:'open',url:'https://chatgpt.com/',target:'_blank',features:'noopener,noreferrer'},
    {type:'image/png',types:['image/png'],bytes:expect.any(Number),items:1},
    {type:'text/plain',text:expect.stringContaining('Лесной мост и брод')}
  ]);
  expect(calls[2].text).toContain('landscape (3:2)');
  expect(calls[2].text).toContain('REFERENCE INTERPRETATION');
  const zone = dialog.getByRole('group',{name:'Вставить готовое изображение'});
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
  await expect(dialog.getByRole('button',{name:'Скачать эскиз (PNG)',exact:true})).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await dialog.getByRole('button',{name:'Скачать эскиз (PNG)',exact:true}).click();
  const downloaded=await downloadPromise;
  expect(downloaded.suggestedFilename()).toBe('sketch.png');

  await dialog.getByRole('button',{name:'Закрыть генератор'}).click();
  await page.getByRole('dialog',{name:'Закрыть генератор?'}).getByRole('button',{name:'Закрыть',exact:true}).click();
  const library = await openGeneratorSettings(page);
  await library.getByLabel('Разделы настроек').getByRole('button',{name:'Файлы',exact:true}).click();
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
  await button('В эскиз').click();
  await expect.poll(pixels).not.toBe(original);
  await button('Отменить').click();
  expect(await pixels()).toBe(original);
  await button('Отменить').click();
  expect(await pixels()).toBe(blank);
});
