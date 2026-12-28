import { expect, test, type Locator, type Page } from '@playwright/test';
import sharp from 'sharp';
import { listen, status } from './bard-helpers';
import { createIsolatedDeterministicP2PRelay, openSharedGmGame, openSharedPlayerGame } from './game-route-helpers';
import { openGameLibrary, selectWorkspaceOption, waitForStoredMarker } from './tools-helpers';
import { silentFile } from './silent-file';
import { readStoredGameState } from './persistence-helpers';

const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true });

async function storedIds(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('daggerheart-play-game');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    try {
      const project = await new Promise<any>((resolve, reject) => {
        const r = db.transaction('documents').objectStore('documents').get('current-game');
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      const files = project.worlds[project.activeWorldId].shared.assets;
      return Object.keys(files).sort();
    } finally { db.close(); }
  });
}

async function fits(root: Locator) {
  const overflow = await root.locator('.dh-card, .dh-toolbar, .dh-dialog').evaluateAll(elements =>
    elements.filter(el => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth + 1)
      .map(el => el.textContent?.slice(0, 32)));
  expect(overflow).toEqual([]);
}

for (const width of [1024, 390]) {
  test('compact asset rows preserve IDs, preview and selection at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    await page.goto('/');
    await button(page, 'Открыть игру').click();
    const library = await openGameLibrary(page);
    const tab = (name: string) => selectWorkspaceOption(library, 'Разделы библиотеки', name);
    const files = async () => {
      await tab('Настройки');
      await selectWorkspaceOption(library, 'Разделы настроек', 'Файлы');
    };
    await files();
    const image = await sharp({ create: { width: 160, height: 80, channels: 3, background: '#714e84' } }).png().toBuffer();
    await library.getByLabel('Загрузить файлы мира').setInputFiles([
      { name: 'Перевал-с-очень-длинным-именем-без-пробелов.png', mimeType: 'image/png', buffer: image },
      silentFile('Берег', 12)
    ]);
    const name = await library.getByRole('heading', { name: /^Перевал-с-/ }).innerText();
    await waitForStoredMarker(page, 'Берег.wav');
    const ids = await storedIds(page);
    expect(ids).toHaveLength(2);
    await fits(library);
    await button(library, 'Прослушать Берег.wav').press('Enter');
    await expect(library.locator('audio')).toHaveJSProperty('paused', false);
    await button(library, 'Пауза прослушивания').press('Enter');
    await expect(library.locator('audio')).toHaveJSProperty('paused', true);
    await button(library, 'Изображения').click();
    await button(library, 'Сетка').press('Enter');
    await fits(library);
    // A keyboard user may reach the close control before passive effects run.
    await page.evaluate(() => {
      const focusClose = new MutationObserver(() => {
        const close = document.querySelector<HTMLButtonElement>('[aria-label="Просмотр изображения"] button[aria-label="Закрыть просмотр"]');
        if (close) {
          focusClose.disconnect();
          close.focus();
        }
      });
      focusClose.observe(document.body, { childList: true, subtree: true });
    });
    await button(library, 'Увеличить ' + name).press('Enter');
    const zoom = page.getByRole('dialog', { name: 'Просмотр изображения' });
    await expect(zoom.getByRole('img')).toBeVisible();
    await expect(button(zoom, 'Закрыть просмотр')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(zoom).toHaveCount(0);
    await expect(button(library, 'Увеличить ' + name)).toBeFocused();
    await tab('Сцены');
    const picker = page.getByRole('dialog', { name: 'Выбор файла мира' });
    const choose = button(library, 'Из хранилища').first();
    await choose.click();
    await expect(picker.getByRole('button', { name: /Удалить|Скачать|Прослушать/ })).toHaveCount(0);
    await picker.getByLabel('Поиск файлов').fill('Перевал-с-');
    await button(picker, 'Сетка').press('Space');
    await fits(picker);
    await button(picker, 'Выбрать ' + name).press('Enter');
    await choose.click();
    await picker.getByLabel('Поиск файлов').fill('нет совпадений');
    await expect(picker.getByText('Ничего не найдено')).toBeVisible();
    await picker.getByLabel('Поиск файлов').fill('');
    await expect(button(picker, 'Выбрать ' + name)).toHaveAttribute('aria-pressed', 'true');
    await button(picker, 'Закрыть выбор файла').click();
    await button(library.getByLabel('Параметры сцены'), 'Музыка').click();
    await button(library, 'Выбрать трек').click();
    await expect(picker.getByRole('checkbox')).toHaveCount(0);
    await button(picker, 'Файлы мира').press('Enter');
    await button(picker, 'Прослушать Берег.wav').press('Enter');
    await expect(picker.locator('audio')).toHaveJSProperty('paused', false);
    await button(picker, 'Закрыть выбор файла').click();
    await expect(button(library, 'Выбрать трек')).toBeVisible();
    await button(library, 'Выбрать трек').click();
    await fits(picker);
    await button(picker, 'Выбрать Берег.wav').press('Enter');
    await button(library, 'Сменить трек').click();
    await button(picker, 'Встроенные').click();
    await expect(button(picker, 'Выбрать Берег.wav')).toHaveCount(0);
    await button(picker, 'Все').click();
    await expect(button(picker, 'Выбрать Берег.wav')).toHaveAttribute('aria-pressed', 'true');
    await button(picker, 'Закрыть выбор файла').click();
    await files();
    await expect(button(library, 'Удалить ' + name)).toBeDisabled();
    await expect(button(library, 'Удалить Берег.wav')).toBeDisabled();
    await expect.poll(async () => {
      const table = (await readStoredGameState(page)).sceneTable;
      const scene = table.scenes[table.sceneOrder[0]];
      return [scene.backgroundAssetId, scene.music.assetId].sort();
    }).toEqual(ids);
    expect(await storedIds(page)).toEqual(ids);
  });
}

test('catalog previews are private and do not replace a playing track or change membership', async ({ browser }) => {
  const relay = await createIsolatedDeterministicP2PRelay(browser, ['catalog-gm', 'catalog-player']);
  const [gm, player] = relay.clients.map(client => client.page);
  try {
    await listen(player);
    await openSharedGmGame(gm, 'CAT123');
    await openSharedPlayerGame(player, 'CAT123');
    await expect(gm.getByRole('button', { name: /Сетевая игра: Подключено \(1\)/ })).toBeVisible();
    await button(gm.getByLabel('Контекст мастера'), 'Музыка').click();
    const bard = gm.getByRole('group', { name: 'Бард' });
    const dialog = gm.getByRole('dialog', { name: 'Фонотека Барда' });
    await button(bard, 'Настроить').click();
    await dialog.getByLabel('Загрузить файлы мира').setInputFiles([silentFile('В игре', 40), silentFile('Проба', 15)]);
    const check = dialog.getByRole('checkbox', { name: 'Проба.wav' });
    await expect(check).toBeChecked();
    await check.press('Space');
    await button(dialog, 'Готово').click();
    await button(bard, 'Играть: В игре.wav').click();
    const playing = async () => (await status(player))[0];
    await expect.poll(async () => (await playing())?.duration).toBe(40);
    const sent = () => relay.messages.filter(m => m.type === 'binary').length;
    const before = sent();
    const time = (await playing()).time;
    const table = (await readStoredGameState(gm)).sceneTable;
    await button(bard, 'Настроить').click();
    await button(dialog, 'Прослушать Проба.wav').press('Enter');
    await expect(dialog.locator('audio')).toHaveJSProperty('paused', false);
    await button(dialog, 'Встроенные').click();
    await expect(check).toHaveCount(0);
    await button(dialog, 'Файлы мира').click();
    await expect(check).not.toBeChecked();
    await dialog.getByLabel('Найти трек').fill('Проба');
    await dialog.getByLabel('Перемотка прослушивания').fill('7');
    await button(dialog, 'Готово').click();
    await expect.poll(async () => (await playing()).time).toBeGreaterThan(time);
    expect(await playing()).toMatchObject({ duration: 40, paused: false });
    expect(sent()).toBe(before);
    const after = (await readStoredGameState(gm)).sceneTable;
    expect(after.bardLibrary).toEqual(table.bardLibrary);
    expect(after.scenes).toEqual(table.scenes);
    expect(after.liveSceneId).toBe(table.liveSceneId);
  } finally { await relay.close(); }
});
