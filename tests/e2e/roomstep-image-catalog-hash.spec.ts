import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import type { MapAsset } from '../../src/domain/tabletop/types';
import sharp from 'sharp';
import { openGameLibrary, selectWorkspaceOption } from './tools-helpers';

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

async function instrument(page: Page) {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.hostname === '127.0.0.1' || url.protocol === 'data:' ||
      (url.protocol === 'blob:' && url.origin.startsWith('http://127.0.0.1:')) ? route.continue() : route.abort();
  });
  await page.addInitScript(() => {
    const state = window as Window & { imageEncodeOutputs?: Blob[] };
    state.imageEncodeOutputs = [];
    const original = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function(callback, type, quality) {
      return original.call(this, blob => {
        if (blob) state.imageEncodeOutputs!.push(blob);
        callback(blob);
      }, type, quality);
    };
    HTMLMediaElement.prototype.play = async () => {};
  });
}
const encodes = (page: Page) => page.evaluate(() => (window as unknown as Window & {imageEncodeOutputs: Blob[]}).imageEncodeOutputs.length);
async function lastEncoding(page: Page) {
  return Buffer.from(await page.evaluate(async () => {
    const blob = (window as unknown as Window & {imageEncodeOutputs: Blob[]}).imageEncodeOutputs.at(-1)!;
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  }));
}
async function catalog(page: Page): Promise<MapAsset[]> {
  return page.evaluate(async () => {
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{ const r=indexedDB.open('daggerheart-play-game');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error); });
    try {
      const project=await new Promise<any>((resolve,reject)=>{const r=db.transaction('documents').objectStore('documents').get('current-game');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
      return Object.values(project?.worlds?.[project.activeWorldId]?.shared?.assets ?? {});
    } finally { db.close(); }
  });
}

test('catalog hash preserves encoder output byte for byte after reload and renamed re-import', async ({ page }) => {
  await instrument(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Открыть игру', exact: true }).click();
  const library = await openGameLibrary(page);
  await selectWorkspaceOption(library, 'Разделы библиотеки', 'Настройки');
  await selectWorkspaceOption(library, 'Разделы настроек', 'Файлы');
  const upload = library.getByLabel('Загрузить файлы мира');
  const raw = await sharp(Buffer.from('<svg width="1800" height="1200" xmlns="http://www.w3.org/2000/svg"><rect width="1800" height="1200" fill="#b67c2a"/><circle cx="800" cy="600" r="350" fill="#123456"/></svg>')).png().toBuffer();
  await upload.setInputFiles({ name: 'proc-original.png', mimeType: 'image/png', buffer: raw });
  const firstName = await library.getByRole('heading', { name: /^proc-original\./ }).innerText();
  const getFile = async (name: string) => {
    const download = page.waitForEvent('download');
    await library.getByRole('button', { name: 'Скачать ' + name, exact: true }).click();
    return readFile(await (await download).path());
  };
  const original = await getFile(firstName);
  const extension = firstName.split('.').pop();
  const mime = extension === 'jpg' ? 'image/jpeg' : `image/${extension}`;
  expect(original.equals(await lastEncoding(page))).toBe(true); // no custom container chunks
  const originalHash = sha(original);
  await expect.poll(async () => (await catalog(page)).find(asset=>asset.name===firstName)?.optimizedSha256).toBe(originalHash);
  const originalId = (await catalog(page)).find(asset=>asset.name===firstName)!.id;
  expect(originalId).not.toBe(originalHash);
  await page.reload();
  await expect(library).toBeVisible();
  await selectWorkspaceOption(library, 'Разделы библиотеки', 'Настройки');
  await selectWorkspaceOption(library, 'Разделы настроек', 'Файлы');
  const before = await encodes(page);
  const rename = 'proc-renamed.' + extension;
  await upload.setInputFiles({ name: rename, mimeType: mime, buffer: original });
  await expect(library.getByRole('heading', { name: rename, exact: true })).toBeVisible();
  const downloadedAgain = await getFile(rename);
  expect(downloadedAgain.equals(original)).toBe(true);
  expect(await encodes(page)).toBe(before);
  await expect.poll(async () => (await catalog(page)).find(asset=>asset.name===rename)?.optimizedSha256).toBe(originalHash);
  const renamedAsset = (await catalog(page)).find(asset=>asset.name===rename)!;
  expect(renamedAsset.id).not.toBe(originalId);
  expect(renamedAsset.id).not.toBe(originalHash);
  const dimensions = await page.evaluate(async ({ data, type }) => {
    const image = new Image();
    image.src = URL.createObjectURL(new Blob([new Uint8Array(data)], { type }));
    try { await image.decode(); return [image.naturalWidth, image.naturalHeight]; }
    finally { URL.revokeObjectURL(image.src); }
  }, { data: Array.from(downloadedAgain), type: mime });
  expect(dimensions).toEqual([1600, 1067]);
});

test('standalone hero data URLs remain exportable and receive ordinary optimization when entering a new catalog', async ({ browser }) => {
  const [gm, player] = await Promise.all([browser.newContext(), browser.newContext()]);
  try {
    const [g, p] = await Promise.all([gm.newPage(), player.newPage()]);
    await Promise.all([instrument(g),instrument(p)]);
    await p.goto('/#/local-player');
    const button = (page: typeof p, name: string) => page.getByRole('button', { name, exact: true });
    await button(p, 'Создать персонажа').click();
    await button(p, 'Случайный герой').click();
    await button(p, 'Личность').click();
    const heroName = 'Проверка портрета';
    const builder = p.getByRole('dialog', { name: 'Новый герой' });
    await builder.getByLabel('Имя', { exact: true }).fill(heroName);
    const raw = await sharp(Buffer.from('<svg width="1800" height="1200" xmlns="http://www.w3.org/2000/svg"><rect width="1800" height="1200" fill="#b67c2a"/><circle cx="800" cy="600" r="350" fill="#123456"/></svg>')).png().toBuffer();
    await builder.getByLabel('Портрет', { exact: true }).setInputFiles({ name: 'hero.png', mimeType: 'image/png', buffer: raw });
    await expect(builder.getByLabel('Портрет', { exact: true })).toHaveAttribute('aria-busy', 'false');
    const preview = builder.locator('.image-file-picker img').first();
    const previewUrl = await preview.getAttribute('src');
    const encodedUrl = /^data:(image\/[^;]+);base64,(.+)$/.exec(previewUrl ?? '');
    expect(encodedUrl).not.toBeNull();
    expect(Buffer.from(encodedUrl![2],'base64').equals(await lastEncoding(p))).toBe(true);
    expect(await preview.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([1600,1067]);
    const before = await encodes(p);
    await builder.getByLabel('Портрет', { exact: true }).setInputFiles({ name:'hero-renamed', mimeType:encodedUrl![1], buffer:Buffer.from(encodedUrl![2], 'base64') });
    await expect(builder.getByLabel('Портрет', { exact: true })).toHaveAttribute('aria-busy', 'false');
    await expect.poll(()=>encodes(p)).toBeGreaterThan(before); // no world catalog for local data URLs
    const finalPreview = await preview.getAttribute('src');
    await button(p, 'Итог').click();
    await button(p, 'Создать').click();
    const sheet = p.getByLabel('Персонаж игрока', { exact: true });
    await expect(sheet).toContainText(heroName);
    await sheet.getByRole('button', { name: 'Мои персонажи' }).click();
    const download = p.waitForEvent('download');
    await button(p, 'Скачать ' + heroName).click();
    const json = await readFile(await (await download).path());
    const data = JSON.parse(json.toString());
    const url = data.character.portraitUrl as string;
    const match = /^data:(image\/[^;]+);base64,(.+)$/.exec(url);
    expect(match).not.toBeNull();
    expect(url).toBe(finalPreview); // export preserves the saved portrait, no extra encode
    const original = Buffer.from(match![2], 'base64');
    expect((await sharp(original).metadata()).width).toBe(1600);
    await g.goto('/');
    await button(g, 'Открыть игру').click();
    const library = await openGameLibrary(g);
    await selectWorkspaceOption(library, 'Разделы библиотеки', 'Персонажи');
    const chooser = g.waitForEvent('filechooser');
    await button(g, 'Импорт персонажа').click();
    await (await chooser).setFiles({ name: 'hero.json', mimeType: 'application/json', buffer: json });
    await expect(g.getByRole('dialog', { name: 'Импорт персонажа' })).toContainText(heroName);
    const gmBefore = await encodes(g);
    await button(g, 'Добавить в игру').click();
    await expect(library.getByLabel('Ростер персонажей')).toContainText(heroName);
    await selectWorkspaceOption(library, 'Разделы библиотеки', 'Настройки');
    await selectWorkspaceOption(library, 'Разделы настроек', 'Файлы');
    const filename = await library.getByRole('heading', { name: new RegExp('^' + heroName + '\\.') }).innerText();
    const saved = g.waitForEvent('download');
    await library.getByRole('button', { name:'Скачать ' + filename, exact: true }).click();
    const imported = await readFile(await (await saved).path());
    expect((await sharp(imported).metadata()).width).toBe(1600);
    expect(await encodes(g)).toBeGreaterThan(gmBefore);
    await expect.poll(async()=>(await catalog(g)).find(asset=>asset.name===filename)?.optimizedSha256).toBe(sha(imported));
  } finally { await Promise.all([gm.close(), player.close()]); }
});
