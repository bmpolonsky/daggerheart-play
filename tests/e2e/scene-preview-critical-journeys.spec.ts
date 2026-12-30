import { cardReader, showSheetCards } from './card-reader-helpers';
import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { createIsolatedDeterministicP2PRelay, installDeterministicP2PTransport } from './game-route-helpers';
import { openGameLibrary, selectWorkspaceOption } from './tools-helpers';
import { readStoredGameState } from './persistence-helpers';

const fixture = resolve('tests/fixtures/qa-world/synthetic-coverage-world.dhworld');

async function loadTable(page: Page, seat = false) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Сменить', exact: true }).click();
  const [file] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Импорт', exact: true }).click()
  ]);
  await file.setFiles(fixture);
  await expect(page.getByText('Мир импортирован: synthetic-coverage-world.dhworld')).toBeVisible();
  await page.getByRole('button', { name: 'Закрыть миры' }).click();
  if (seat) {
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    await page.getByRole('combobox', { name: 'Персонаж игрока' }).first().selectOption({ index: 1 });
  }
  await page.getByRole('button', { name: 'Открыть игру' }).click();
  await expect(page.locator('.player-token')).toHaveCount(8);
}

async function sceneSettings(page: Page) {
  const library = await openGameLibrary(page);
  await selectWorkspaceOption(library, 'Разделы библиотеки', 'Сцены');
  return library.locator('.player-tools-scene-editor');
}

const picker = (page: Page) => page.getByRole('combobox', { name: 'Поиск по игре и справочнику' });
const stage = (page: Page) => page.getByLabel('Игровая сцена');
const closeLibrary = (page: Page) => page.getByRole('button', { name: 'Закрыть библиотеку' }).click();

async function enterSharedTable(gm: Page, player: Page) {
  await loadTable(gm, true);
  await gm.getByRole('button', { name: /Сетевая игра:/ }).click();
  const room = gm.getByRole('dialog', { name: 'Сетевая игра' });
  await room.getByRole('button', { name: 'Запустить сетевую игру' }).click();
  const invite = await room.getByRole('textbox', { name: 'Ссылка приглашения' }).inputValue();
  await room.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await player.goto(invite);
  await expect(player.getByText('Данные игры получены.')).toBeVisible({ timeout: 15_000 });
  await player.getByRole('button', { name: 'Войти в игру' }).click();
}

test('GM previews privately, including weather on a custom map, until the scene is published', async ({ browser }) => {
  test.setTimeout(75_000);
  const relay = await createIsolatedDeterministicP2PRelay(browser, ['preview-gm', 'preview-player']);
  const [gm, player] = relay.clients.map(client => client.page);
  try {
    await enterSharedTable(gm, player);
    const assassin = stage(player).getByRole('button', { name: /Гильдия Отравителей/ });
    await expect(assassin).toBeVisible();
    await expect(player.getByRole('status').filter({ hasText: 'QA классы' })).toHaveCount(0);
    await gm.getByLabel('Чат игры').getByRole('button', { name: 'Ещё', exact: true }).click();
    await expect(gm.getByRole('menuitem', { name: /звонку|Звонок/ })).toHaveCount(0);
    await gm.keyboard.press('Escape');
    await expect(player.getByLabel('Чат игры').getByRole('button', { name: 'Ещё', exact: true })).toHaveCount(0);
    await gm.getByLabel('Контекст мастера').getByRole('button', { name: 'Сцены' }).click();
    await gm.getByRole('button', { name: 'Посмотреть сцену «QA классы 4»' }).click();
    const preview = gm.getByLabel('Предпросмотр сцены', { exact: true });
    await expect(preview).toContainText('QA классы 4');
    const druid = (page: Page) => stage(page).getByRole('button', { name: /Хранитель стихий/ });
    await expect(druid(gm)).toBeVisible();
    await expect(assassin).toBeVisible();
    await expect(druid(player)).toHaveCount(0);
    await preview.getByRole('button', { name: 'Вернуться к сцене игроков' }).click();
    await expect(preview).toHaveCount(0);
    await gm.keyboard.press('Control+k');
    await picker(gm).fill('QA классы 4');
    await picker(gm).press('Enter');
    await expect(druid(gm)).toBeVisible();
    const editor = await sceneSettings(gm);
    const binaryTransfers = () => relay.messages.filter(message => message.type === 'binary').length;
    const beforeUpload = binaryTransfers();
    await editor.locator('input[accept="image/*"]').setInputFiles(resolve('public/image/community/card/ridgeborne.webp'));
    await expect(editor.getByRole('button', { name: 'Убрать карта поля' })).toBeVisible();
    await editor.getByRole('button', { name: 'Эффект', exact: true }).click();
    await editor.getByLabel('Эффект сцены').selectOption('snow');
    await expect(editor.locator('canvas[data-weather=snow]')).toBeVisible();
    await editor.getByRole('button', { name: 'Сохранить эффект' }).click();
    await closeLibrary(gm);
    await expect(stage(gm).locator('canvas[data-weather=snow]')).toBeVisible();
    const privateMap = gm.getByRole('button', { name: 'Посмотреть сцену «QA классы 4»' }).locator('img');
    await expect.poll(() => privateMap.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await expect(player.getByLabel('Смена сцены', { exact: true })).toHaveCount(0);
    await expect(player.locator('.scene-index-art')).toHaveCount(0);
    expect(binaryTransfers()).toBe(beforeUpload);
    await expect(assassin).toBeVisible();
    await expect(player.locator('canvas[data-weather]')).toHaveCount(0);
    await player.getByRole('button', { name: 'Быстрый переход' }).click();
    for (const name of ['QA классы 4', 'QA Друид', 'QA Тень']) {
      await picker(player).fill(name);
      await expect(player.getByRole('option', { name: new RegExp(name) })).toHaveCount(0);
    }
    // Public rule articles can mention adversaries. Check the collection, not the word.
    await picker(player).fill('Противники');
    await expect(player.getByRole('option').locator('.dh-list-item__subtitle').filter({ hasText: /^Противники$/ })).toHaveCount(0);
    await picker(player).fill('Сцены');
    await expect(player.getByRole('option', { name: 'Сцены Инструменты' })).toHaveCount(0);
    await picker(player).fill('Друид');
    await player.getByRole('option', { name: /^Друид Классы/ }).first().click();
    await expect(player.locator('.player-compendium-generic-card')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await closeLibrary(player);
    await preview.getByRole('button', { name: 'Показать игрокам' }).click();
    await expect(druid(player)).toBeVisible({ timeout: 15_000 });
    await expect(assassin).toHaveCount(0);
    await expect(stage(player).locator('canvas[data-weather=snow]')).toBeVisible();
    await expect(player.getByLabel('Текущая сцена', { exact: true })).toHaveCount(0);
    await expect(preview).toHaveCount(0);
    await expect(gm.getByLabel('Текущая сцена', { exact: true })).toHaveCount(0);
    const live = await sceneSettings(gm);
    await live.getByRole('button', { name: 'Эффект', exact: true }).click();
    await live.getByLabel('Эффект сцены').selectOption('rain');
    await expect(live.locator('canvas[data-weather=rain]')).toBeVisible();
    await expect(stage(player).locator('canvas[data-weather=snow]')).toBeVisible();
    await live.getByRole('button', { name: 'Отмена', exact: true }).click();
    await expect(live.getByLabel('Эффект сцены')).toHaveValue('snow');
    for (const effect of ['fog', 'ash']) {
      await live.getByLabel('Эффект сцены').selectOption(effect);
      await expect(live.locator(`canvas[data-weather=${effect}]`)).toBeVisible();
      await expect(stage(player).locator(`canvas[data-weather=${effect}]`)).toHaveCount(0);
      await live.getByRole('button', { name: 'Применить для всех' }).click();
      const layer = stage(player).locator(`canvas[data-weather=${effect}]`);
      await expect(layer).toBeVisible();
      await expect(layer).toHaveCSS('pointer-events', 'none');
      await expect.poll(() => layer.evaluate((node: HTMLCanvasElement) => {
        const pixels = node.getContext('2d')!.getImageData(0, 0, node.width, node.height);
        return pixels.data.some((channel, i) => i % 4 === 3 && channel > 0);
      })).toBe(true);
      await druid(player).click({ trial: true });
    }
    await live.getByLabel('Эффект сцены').selectOption('none');
    await live.getByRole('button', { name: 'Применить для всех' }).click();
    await expect(stage(player).locator('canvas[data-weather]')).toHaveCount(0);
  } finally { await relay.close(); }
});

test('roster, local lookup, feature preview and publication controls stay usable without extra surfaces', async ({ page }) => {
  await installDeterministicP2PTransport(page);
  await loadTable(page);
  const row = page.locator('.player-roster__item').first();
  const token = page.locator('.player-token').first();
  await row.hover();
  await expect(token).toHaveAttribute('data-highlighted', 'true');
  await token.hover();
  await expect(row).toHaveAttribute('data-highlighted', 'true');
  await token.click();
  const sheet = page.getByLabel('Персонаж игрока');
  await sheet.getByRole('button', { name: /Токсичные смеси/i }).first().click();
  const panel = cardReader(page);
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Токсичные смеси', exact: true })).toBeVisible();
  await expect(panel.locator('.player-activity-event')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Закрыть карту' }).click();
  await sheet.getByRole('button', { name: /Вернуться в строй/i }).first().click();
  await expect(panel.getByRole('heading', { name: 'Вернуться в строй', exact: true })).toBeVisible();
  await expect(panel.locator('.player-activity-event')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Закрыть карту' }).click();
  await page.getByRole('button', { name: 'Быстрый переход' }).click();
  await picker(page).fill('Друид');
  await picker(page).press('Enter');
  await expect(page.getByLabel('Полная запись компендиума').getByRole('heading', { name: 'Друид', exact: true })).toBeVisible();
  await closeLibrary(page);
  await page.getByRole('button', { name: 'Быстрый переход' }).click();
  await picker(page).fill('Гильдия палачей');
  await page.getByRole('option', { name: /На сцене/ }).first().click();
  await expect(sheet).toContainText('Гильдия палачей');
});

test('the lobby selector stays local and the saved screen effect survives reload on phones', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installDeterministicP2PTransport(page);
  await page.goto('/');
  await expect(page.locator('.role-entry canvas[data-weather=rain]')).toBeVisible();
  await page.getByTitle('Следующий фон лобби').click();
  await expect(page.locator('.role-entry canvas[data-weather=snow]')).toBeVisible();
  await page.getByRole('button', { name: 'Открыть игру' }).click();
  await expect(page.locator('canvas[data-weather]')).toHaveCount(0);
  const editor = await sceneSettings(page);
  await editor.getByRole('button', { name: 'Эффект', exact: true }).click();
  await editor.getByLabel('Эффект сцены').selectOption('sparks');
  await expect(editor.locator('canvas[data-weather=sparks]')).toBeVisible();
  await editor.getByRole('button', { name: 'Применить для всех' }).click();
  await closeLibrary(page);
  await page.getByLabel('Слой интерфейса').getByRole('button', { name: 'Сцена' }).click();
  await expect(page.locator('[data-vtt-root] > canvas[data-weather=sparks]')).toBeVisible();
  // Reload after the game's deferred autosave, outside the recovery flow.
  await expect.poll(async () => {
    const table = (await readStoredGameState(page))?.sceneTable;
    return table?.scenes[table.liveSceneId]?.weather;
  }).toBe('sparks');
  await page.reload();
  await expect(page.locator('[data-vtt-root] > canvas[data-weather=sparks]')).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('canvas[data-weather]')).toBeHidden();
});

test('crowded boards hide overlapping labels but reveal hover, focus and selection', async ({ page }) => {
  await page.addInitScript(()=>{HTMLMediaElement.prototype.play=async()=>{};});
  await page.setViewportSize({ width: 1440, height: 900 });
  await installDeterministicP2PTransport(page);
  await loadTable(page);
  await page.setViewportSize({ width: 960, height: 900 });
  await expect(page.getByRole('button', { name: 'Скрыть чат' })).toBeVisible();
  const tokens = page.locator('.player-token');
  const first = page.locator('.player-token[data-label-obscured]').first();
  const initials = page.locator('.player-token--adversary > span');
  await expect(initials).toHaveCount(4);
  await page.evaluate(() => document.fonts.ready);
  for (const text of await initials.all()) {
    const metrics = await text.evaluate((el) => {
      const token = el.parentElement!.getBoundingClientRect();
      const letters = el.getBoundingClientRect();
      return {
        centered: Math.abs(letters.x + letters.width / 2 - token.x - token.width / 2) < 1
          && Math.abs(letters.y + letters.height / 2 - token.y - token.height / 2) < 1,
        fits: letters.width > 0 && Math.hypot(letters.width, letters.height) <= token.width
      };
    });
    expect(metrics).toEqual({ centered: true, fits: true });
  }
  await expect(first).toBeVisible();
  const id = await first.getAttribute('data-token-id');
  const target = page.locator(`.player-token[data-token-id="${id}"]`);
  const label = target.locator('footer');
  await expect(label).toBeHidden();
  await target.hover();
  await expect(label).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(label).toBeHidden();
  await page.keyboard.press('Tab');
  await target.focus();
  await expect(label).toBeVisible();
  await target.click();
  await page.mouse.move(0, 0);
  await expect(label).toBeVisible();
  await page.getByRole('button', { name: 'Скрыть чат' }).click();
  await page.getByRole('button', { name: 'Скрыть панель мастера' }).click();
  await expect(tokens.locator('footer:visible').first()).toBeVisible();
});

test('both roles share the table, sheet and portal theme on desktop and mobile', async ({ browser }) => {
  test.setTimeout(60_000);
  const relay = await createIsolatedDeterministicP2PRelay(browser, ['theme-gm', 'theme-player']);
  const pages = relay.clients.map(client => client.page);
  const [gm, player] = pages;
  const compare = async (...selectors: string[]) => {
    const [master, guest] = await Promise.all(pages.map(page => page.evaluate((targets) => {
      return Object.fromEntries(targets.map(selector => {
        const node = document.querySelector(selector);
        if (!node) throw new Error('Missing element ' + selector);
        const style = getComputedStyle(node);
        return [selector, [style.backgroundColor, style.backgroundImage, style.color, style.borderRadius,
          style.boxShadow, style.getPropertyValue('backdrop-filter'), style.fontFamily, style.fontSize, style.fontWeight]];
      }));
    }, selectors)));
    expect(guest).toEqual(master);
  };

  try {
    await enterSharedTable(gm, player);
    await stage(gm).getByRole('button', { name: /Гильдия Отравителей/ }).click();
    for (const page of pages) {
      await expect(page.getByLabel('Персонаж игрока', { exact: true })).toContainText('Гильдия Отравителей');
      await page.mouse.move(0, 0);
    }
    await compare('.player-left-rail', '.player-chat-composer', '.player-library-link',
      '.player-character-panel-shell', '.player-character-panel__hope', '.player-sheet-section h3',
      '.player-character-panel__edit, .player-context-navigation > .dh-button',
      '.player-fear-track', '.player-fear-track__value', '.mini-dice-launcher', '.mini-dice-launcher__search');
    await expect(player.locator('.mini-dice-launcher')).toHaveCSS('background-color', 'rgba(16, 18, 20, 0.95)');
    await expect(player.locator('.player-fear-track button')).toHaveCount(0);

    for (const page of pages) {
      await page.getByRole('button', { name: 'Быстрый переход' }).click();
      await expect(picker(page)).toBeFocused();
    }
    await compare('.dh-dialog', '.dh-dialog input');
    for (const page of pages) {
      await picker(page).fill('Друид');
      await page.getByRole('option', { name: /^Друид Классы/ }).first().click();
      await expect(page.getByLabel('Полная запись компендиума').getByRole('heading', { name: 'Друид', exact: true })).toBeVisible();
      await expect(page).toHaveURL(/#\/library\/compendium\/classes\/druid$/);
    }
    const collections = '[role="group"][aria-label="Коллекции справочника"]';
    for (const page of pages) await expect(page.locator(collections)).toBeVisible();
    await compare('.player-tools-modal__panel', `div:has(> ${collections})`, collections, '.player-library-detail');
    for (const page of pages) await closeLibrary(page);
    const more = (page: Page) => page.getByLabel('Чат игры').getByRole('button', { name: 'Ещё', exact: true });
    await expect(more(player)).toHaveCount(0);
    await more(gm).click();
    await expect(gm.getByRole('menu')).toBeVisible();
    await expect(gm.getByRole('menuitem', { name: 'Настройки' })).toBeVisible();
    for (const page of pages) {
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Открыть панель костей' }).click();
      await expect(page.locator('.mini-dice-launcher__floating-panel')).toBeVisible();
    }
    await compare('.mini-dice-launcher__floating-panel', '.mini-dice-launcher__floating-panel > header');
    for (const page of pages) {
      await page.getByRole('button', { name: 'Скрыть панель костей' }).click();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByLabel('Слой интерфейса').getByRole('button', { name: 'Сцена' }).click();
    }
    await compare('.player-mobile-layer-tabs', '.mini-dice-launcher', '.player-fear-track');
    for (const page of pages) {
      await page.getByLabel('Слой интерфейса').getByRole('button', { name: 'Лист' }).click();
      const sheet = await showSheetCards(page);
      await sheet.getByRole('button', { name: 'Токсичные смеси', exact: true }).click();
      await expect(cardReader(page)).toBeVisible();
    }
    await compare('.player-character-panel-shell', '.player-character-panel__card-heading',
      'article[data-hand]', 'article[data-hand] [aria-label="Действия карты"]');
  } finally { await relay.close(); }
});

test('scene thumbnails keep one compact GM button per scene on desktop and mobile', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Открыть игру' }).click();
  const editor = await sceneSettings(page);
  const library = page.getByRole('dialog', { name: 'Библиотека игры' });
  await library.getByRole('button', { name: 'Новая сцена' }).click();
  await editor.getByLabel('Название').fill('Перевал');
  await editor.getByRole('button', { name: 'Из хранилища' }).first().click();
  await page.getByRole('button', { name: 'Выбрать Снежный перевал' }).click();
  await library.getByRole('button', { name: 'Новая сцена' }).click();
  await editor.getByLabel('Название').fill('Без фона');
  await closeLibrary(page);
  await page.getByLabel('Контекст мастера').getByRole('button', { name: 'Сцены' }).click();
  const rail = page.getByLabel('Смена сцены', { exact: true });
  const art = rail.getByRole('button', { name: 'Посмотреть сцену «Перевал»' });
  const empty = rail.getByRole('button', { name: 'Посмотреть сцену «Без фона»' });
  for (const width of [1440, 390]) {
    if (width === 390) {
      await page.setViewportSize({ width, height: 844 });
      await page.getByLabel('Слой интерфейса').getByRole('button', { name: 'Лист' }).click();
    }
    await expect(art).toBeVisible();
    await expect(art.locator('img')).toHaveAttribute('src', /ridgeborne\.webp/);
    await expect(empty.locator('img')).toHaveCount(0);
    await expect(empty.locator('svg')).toBeVisible();
    await expect(art).toHaveCSS('height', '58px');
    await expect(empty).toHaveCSS('height', '58px');
    expect(await rail.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await art.press('Enter');
  await expect(page.getByLabel('Предпросмотр сцены', { exact: true })).toContainText('Перевал');
});
