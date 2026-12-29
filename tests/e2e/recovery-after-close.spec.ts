import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate';
import { installDeterministicP2PTransport, openGmGame } from './game-route-helpers';
import { readStoredGameState as stored } from './persistence-helpers';

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const prefix = 'daggerheart-play:recovery:v1:';
const drafts = (page: Page) => page.evaluate(prefix => Object.keys(localStorage).filter(key => key.startsWith(prefix)), prefix);
test.beforeEach(async ({ page, baseURL }) => {
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(baseURL!).origin ? route.continue() : route.abort());
});

test('committed game survives renderer loss and pending edits do not create a second journal', async ({ page, context, browser, browserName }) => {
  test.skip(browserName !== 'chromium');
  test.setTimeout(60_000);
  await openGmGame(page);
  await button(page, 'Страх 4 из 12').click();
  await expect.poll(async () => (await stored(page))?.game.fear).toBe(4);
  expect(await drafts(page)).toEqual([]);
  await page.evaluate(() => new Promise<void>(resolve => {
    void navigator.locks.request('daggerheart-play:game-document', async () => {
      resolve(); await new Promise(() => {});
    });
  }));
  await button(page, 'Страх 7 из 12').click();
  expect(await drafts(page)).toEqual([]);
  // Page.crash stalls in the Linux CI browser even with tracing off.
  // Kill only renderers of this isolated Playwright browser instead; the
  // browser process and its IndexedDB storage remain alive. Never use an
  // externally connected browser or a browser with other test pages.
  expect(browser.contexts()).toEqual([context]);
  expect(context.pages()).toEqual([page]);
  const browserSession = await browser.newBrowserCDPSession();
  const { processInfo } = await browserSession.send('SystemInfo.getProcessInfo');
  const renderers = processInfo.filter(process => process.type === 'renderer');
  expect(renderers.length).toBeGreaterThan(0);
  const crashed = page.waitForEvent('crash', { timeout: 30_000 });
  for (const renderer of renderers) process.kill(renderer.id, 'SIGKILL');
  await crashed;
  await browserSession.detach();
  const next = await context.newPage();
  await openGmGame(next);
  expect((await stored(next)).game.fear).toBe(4);
  expect(await drafts(next)).toEqual([]);
  await expect(next.getByRole('dialog', { name: 'Восстановление изменений' })).toHaveCount(0);
});

test('aborted IndexedDB write leaves the last commit intact and can retry from backups', async ({ page }) => {
  await openGmGame(page);
  await button(page, 'Страх 3 из 12').click();
  await expect.poll(async () => (await stored(page))?.game.fear).toBe(3);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value, key) {
      const result = put.call(this, value, key);
      if (this.transaction.db.name === 'daggerheart-play-game' && key === 'current-game') this.transaction.abort();
      return result;
    };
    (window as any).resumeWrites = () => { IDBObjectStore.prototype.put = put; };
  });
  await button(page, 'Страх 8 из 12').click();
  await expect(page.getByRole('alert').filter({ hasText: 'Изменения не сохранены' })).toBeVisible();
  expect((await stored(page)).game.fear).toBe(3);
  expect(await drafts(page)).toEqual([]);
  await page.getByLabel('Чат игры').getByRole('button', { name: 'Ещё', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Настройки' }).click();
  await button(page, 'Резервные копии').click();
  const file = page.waitForEvent('download');
  await button(page, 'Скачать игру из этой вкладки').click();
  const archive = unzipSync(await readFile(await (await file).path()));
  expect(JSON.parse(strFromU8(archive['data/game.json'])).fear).toBe(8);
  await page.evaluate(() => (window as any).resumeWrites());
  await button(page, 'Повторить сохранение').click();
  await expect.poll(async () => (await stored(page)).game.fear).toBe(8);
  await expect(button(page, 'Повторить сохранение')).toHaveCount(0);
});

test('legacy draft stays private and optional, persists byte-for-byte and forks only once', async ({ page }) => {
  await openGmGame(page);
  await button(page, 'Страх 2 из 12').click();
  await expect.poll(async () => (await stored(page))?.game.fear).toBe(2);
  const state = await stored(page);
  state.game.fear = 8;
  state.game.name = 'У маяка';
  const value = JSON.stringify({ kind: 'daggerheart-play:recovery', version: 1, revision: 3, id: 'old', updatedAt: '2026-01-01T00:00:00Z',
    state: { ...state, schemaVersion: 6, sceneTable: { ...state.sceneTable, assets: {} } } });
  await page.evaluate(([key, raw]) => localStorage.setItem(key, raw), [prefix + 'old', value]);
  await page.goto('/');
  await expect(button(page, 'Мои миры')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Восстановление изменений' })).toHaveCount(0);
  await button(page, 'Мои миры').click();
  await button(page, 'Резервные копии').click();
  await expect(page.getByText('У маяка', { exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('legacy.png') });
  await button(page, 'Открыть отдельным миром').click();
  await expect.poll(async () => (await stored(page)).game.fear).toBe(8);
  await expect(page.getByRole('combobox', { name: 'Мир для копирования' }).locator('option')).toHaveCount(2);
  await expect(page.getByText('Черновики прежней версии')).toHaveCount(0);
  expect(await page.evaluate(k => localStorage.getItem(k), prefix + 'old')).toBe(value);
});

test('world comparison uses the source, not the active world, and can be cancelled', async ({ page }, info) => {
  await installDeterministicP2PTransport(page);
  await page.goto('/');
  await button(page, 'Мои миры').click();
  await button(page, 'Новый мир').click();
  await expect(page.getByText('Новый мир создан.')).toBeVisible();
  await page.getByRole('button', { name: /^Действия с миром / }).first().click();
  await page.getByRole('menuitem', { name: 'Переименовать' }).click();
  await page.getByLabel('Название мира').fill('Туманная гавань');
  await button(page, 'Сохранить').click();
  await page.getByRole('button', { name: /^Действия с игрой/ }).first().click();
  await page.getByRole('menuitem', { name: 'Переименовать' }).click();
  await page.getByLabel('Название игры').fill('Шторм');
  await button(page, 'Сохранить').click();
  await button(page, 'Резервные копии').click();
  const download = page.waitForEvent('download');
  await button(page, 'Скачать архив').click();
  const zip = unzipSync(await readFile(await (await download).path()));
  const w = JSON.parse(strFromU8(zip['data/world.json']));
  const state = w.games[w.activeGameId].state;
  state.game.fear = 6;
  state.game.name = 'Остров маяка';
  state.rollLog.push({ type: 'manual', id: 'roll-a', title: 'Прыжок через пролив', text: '17', createdAt: w.createdAt });
  const scene = state.sceneTable.scenes[state.sceneTable.sceneOrder[0]];
  scene.name = 'Старый пирс';
  state.sceneTable.scenes.lighthouse = { ...scene, id: 'lighthouse', name: 'Заброшенный маяк' };
  state.sceneTable.sceneOrder.push('lighthouse');
  w.shared.customContent.adversaries.push({ id: -42, slug: 'guard', name: 'Страж глубин' });
  w.shared.assets.bells = { id: 'bells', name: 'Портовый колокол.ogg', mimeType: 'audio/ogg',
    storage: 'remote', url: 'https://example.invalid/bells.ogg', createdAt: w.createdAt };
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  w.shared.assets.art = { id: 'art', name: 'Карта бухты.png', mimeType: 'image/png', storage: 'indexeddb',
    byteSize: png.length, resourcePath: 'resources/images/art.png', createdAt: w.createdAt };
  zip['resources/images/art.png'] = png;
  zip['data/world.json'] = strToU8(JSON.stringify(w));
  await button(page, 'Миры').click();
  await page.getByRole('button', { name: /^Действия с миром / }).first().click();
  await page.getByRole('menuitem', { name: 'Новая игра' }).click();
  await expect(page.getByText('Новая игра создана.')).toBeVisible();
  await button(page, 'Новый мир').click();
  await expect(page.getByText('Новый мир создан.')).toBeVisible();
  await button(page, 'Резервные копии').click();
  const chooser = page.waitForEvent('filechooser');
  await button(page, 'Из файла').click();
  await (await chooser).setFiles({ name: 'lighthouse.dhworld', mimeType:'application/zip', buffer: Buffer.from(zipSync(zip, { level: 0 })) });
  const panel = page.getByRole('dialog', { name: 'Сравнение копии' });
  await expect(panel).toBeVisible();
  await expect(panel.getByText('Туманная гавань', { exact: true })).toHaveCount(2);
  await expect(panel).toContainText('Прыжок через пролив');
  await page.setViewportSize({ width: 1400, height: 1080 });
  for (const category of ['Сцены', 'Музыка и звуки', 'Изображения', 'Авторские противники']) await panel.locator('summary').filter({ hasText: category }).click();
  await expect(panel.getByText('Заброшенный маяк', { exact: true })).toBeVisible();
  await expect(panel.getByText('Страж глубин', { exact: true })).toBeVisible();
  await expect(panel.getByText('Карта бухты.png')).toBeVisible();
  await expect(panel.getByText('Портовый колокол.ogg')).toBeVisible();
  await expect(panel.getByText('Только здесь 2')).toBeVisible();
  await panel.getByText('Есть различия').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('compare.png') });
  for (const category of ['Музыка и звуки', 'Изображения']) await panel.locator('summary').filter({ hasText: category }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await panel.getByText('Есть различия').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('mobile.png') });
  expect(await panel.evaluate(p => p.scrollWidth <= p.clientWidth)).toBe(true);
  await button(page, 'Назад').click();
  await expect(page.getByRole('combobox', { name: 'Мир для копирования' }).locator('option')).toHaveCount(2);
  expect((await stored(page)).game.fear).toBe(0);
});

test('same scene count and valid ZIP do not hide missing music, while builtins can be imported and reopened', async ({ page }, info) => {
  await installDeterministicP2PTransport(page);
  await page.goto('/');
  await button(page, 'Мои миры').click();
  await button(page, 'Новый мир').click();
  await expect(page.getByText('Новый мир создан.')).toBeVisible();
  await button(page, 'Резервные копии').click();
  const downloaded = page.waitForEvent('download');
  await button(page, 'Скачать архив').click();
  const zip = unzipSync(await readFile(await (await downloaded).path()));
  const w = JSON.parse(strFromU8(zip['data/world.json']));
  const table = w.games[w.activeGameId].state.sceneTable;
  const scene = table.scenes[table.sceneOrder[0]];
  const choose = async (name: string) => {
    zip['data/world.json'] = strToU8(JSON.stringify(w));
    const chooser = page.waitForEvent('filechooser');
    await button(page, 'Из файла').click();
    await (await chooser).setFiles({ name, mimeType: 'application/zip', buffer: Buffer.from(zipSync(zip, { level: 0 })) });
  };
  scene.name = 'Ночной причал';
  Object.assign(scene.music, { assetId: 'local-bell', title: 'Колокол.ogg' });
  await choose('missing.dhworld');
  const panel = page.getByRole('dialog', { name: 'Сравнение копии' });
  await expect(panel.getByRole('alert')).toContainText('Ночной причал');
  await expect(panel.getByRole('alert')).toContainText('Колокол.ogg');
  await expect(panel.getByRole('alert')).toContainText('local-bell');
  await expect(panel.getByText('Содержимое совпадает')).toHaveCount(0);
  await expect(panel.locator('summary').filter({ hasText: 'Сцены' })).toContainText('1 здесь · 1 в копии');
  await page.screenshot({ path: info.outputPath('missing-audio.png') });
  await button(page, 'Назад').click();
  w.shared.assets['local-bell'] = { id: 'local-bell', name: 'Колокол.ogg', storage: 'indexeddb', mimeType: 'audio/ogg', createdAt: w.createdAt };
  await choose('missing-bytes.dhworld');
  await expect(page.getByText(/Сцена «Ночной причал».*Колокол.ogg/)).toBeVisible();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Мир для копирования' }).locator('option')).toHaveCount(1);
  delete w.shared.assets['local-bell'];
  Object.assign(scene.music, { assetId: 'bard:v1:F', title: 'Зимний праздник', playing: false });
  await choose('builtin.dhworld');
  await expect(panel.getByText(/Структура архива проверена/)).toBeVisible();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await button(page, 'Открыть отдельным миром').click();
  await expect(page.getByText('Мир импортирован: builtin.dhworld')).toBeVisible();
  await page.reload();
  await button(page, 'Открыть игру').click();
  await expect(page.locator('[data-vtt-root]')).toBeVisible();
  await expect.poll(async () => (await stored(page)).sceneTable.scenes[scene.id]?.music.assetId).toBe('bard:v1:F');
  expect((await stored(page)).sceneTable.scenes[scene.id].name).toBe('Ночной причал');
});
