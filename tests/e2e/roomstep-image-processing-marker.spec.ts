import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { hasProcessedImageMarker } from '../../src/core/images/imageProcessingMarker';
import { openGameLibrary, selectWorkspaceOption } from './tools-helpers';

test('processed images survive download and renamed re-import byte for byte', async ({ page }) => {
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
  expect(await hasProcessedImageMarker(new Blob([new Uint8Array(original)], { type: mime }))).toBe(true);
  const rename = 'proc-renamed.' + extension;
  await upload.setInputFiles({ name: rename, mimeType: mime, buffer: original });
  await expect(library.getByRole('heading', { name: rename, exact: true })).toBeVisible();
  const downloadedAgain = await getFile(rename);
  expect(downloadedAgain.equals(original)).toBe(true);
  const dimensions = await page.evaluate(async ({ data, type }) => {
    const image = new Image();
    image.src = URL.createObjectURL(new Blob([new Uint8Array(data)], { type }));
    try { await image.decode(); return [image.naturalWidth, image.naturalHeight]; }
    finally { URL.revokeObjectURL(image.src); }
  }, { data: Array.from(downloadedAgain), type: mime });
  expect(dimensions).toEqual([1600, 1067]);
});

test('local hero portrait keeps its exact encoded bytes in the GM imported sheet', async ({ browser }) => {
  const [gm, player] = await Promise.all([browser.newContext(), browser.newContext()]);
  try {
    const [g, p] = await Promise.all([gm.newPage(), player.newPage()]);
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
    const markedUrl = /^data:(image\/[^;]+);base64,(.+)$/.exec(previewUrl ?? '');
    expect(markedUrl).not.toBeNull();
    expect(await preview.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([1600,1067]);
    await builder.getByLabel('Портрет', { exact: true }).setInputFiles({ name:'hero-renamed', mimeType:markedUrl![1], buffer:Buffer.from(markedUrl![2], 'base64') });
    await expect(builder.getByLabel('Портрет', { exact: true })).toHaveAttribute('aria-busy', 'false');
    await expect(preview).toHaveAttribute('src', previewUrl!);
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
    const original = Buffer.from(match![2], 'base64');
    expect(await hasProcessedImageMarker(new Blob([new Uint8Array(original)], { type: match![1] }))).toBe(true);
    await g.goto('/');
    await button(g, 'Открыть игру').click();
    const library = await openGameLibrary(g);
    await selectWorkspaceOption(library, 'Разделы библиотеки', 'Персонажи');
    const chooser = g.waitForEvent('filechooser');
    await button(g, 'Импорт персонажа').click();
    await (await chooser).setFiles({ name: 'hero.json', mimeType: 'application/json', buffer: json });
    await expect(g.getByRole('dialog', { name: 'Импорт персонажа' })).toContainText(heroName);
    await button(g, 'Добавить в игру').click();
    await expect(library.getByLabel('Ростер персонажей')).toContainText(heroName);
    await selectWorkspaceOption(library, 'Разделы библиотеки', 'Настройки');
    await selectWorkspaceOption(library, 'Разделы настроек', 'Файлы');
    const filename = await library.getByRole('heading', { name: new RegExp('^' + heroName + '\\.') }).innerText();
    const saved = g.waitForEvent('download');
    await library.getByRole('button', { name:'Скачать ' + filename, exact: true }).click();
    expect((await readFile(await (await saved).path())).equals(original)).toBe(true);
  } finally { await Promise.all([gm.close(), player.close()]); }
});
