import { cardReader, showSheetCards } from './card-reader-helpers';
import { expect, test, type Page } from '@playwright/test';
import { filledCharacterName, openFilledGmGame } from './filled-game-helpers';
import { openGameLibrary, selectWorkspaceOption } from './tools-helpers';

test.use({ viewport: { width: 390, height: 844 } });

async function openCards(page: Page) {
  await openFilledGmGame(page);
  const layer = page.getByLabel('Слой интерфейса');
  if (await layer.isVisible()) await layer.getByRole('button', { name: 'Сцена', exact: true }).click();
  await page.getByRole('button', { name: filledCharacterName, exact: true }).first().click();
  if (await layer.isVisible()) await layer.getByRole('button', { name: 'Лист', exact: true }).click();
  await showSheetCards(page);
  const sheet = page.getByLabel('Персонаж игрока');
  await expect(sheet.getByRole('region', { name: 'Рука карт доменов' })).toBeVisible();
  return sheet;
}

async function seedSameDocumentLobbyHistory(page: Page) {
  // Model the same-origin lobby -> game history without changing the loaded
  // synthetic world or introducing an extra route solely for the preview.
  await page.evaluate(() => {
    history.replaceState({ previewTestLobby: true }, '', '/');
    history.pushState({ previewTestGame: true }, '', '/#/game');
  });
  return page.evaluate(() => history.length);
}

async function openCard(page: Page, name: string) {
  await page.getByLabel('Персонаж игрока').getByRole('button', { name, exact: true }).click();
  const preview = cardReader(page);
  await expect(preview).toContainText(name);
  return preview;
}

test('desktop explicit close and Dice preserve history; Forward cannot revive preview', async ({ page }) => {
  await page.setViewportSize({ width: 1188, height: 844 });
  await openCards(page);
  const length = await seedSameDocumentLobbyHistory(page);
  for (const name of ['Заклинание 1', 'Заклинание 2']) {
    const preview = await openCard(page, name);
    await preview.getByRole('button', { name: 'Закрыть карту', exact: true }).click();
    expect(await page.evaluate(() => history.length)).toBe(length);
  }
  await page.getByRole('button', { name: 'Открыть панель костей', exact: true }).click();
  const tray = page.getByRole('region', { name: 'Подготовка броска', exact: true });
  await tray.getByRole('button', { name: 'Добавить d6', exact: true }).click();
  await tray.getByRole('button', { name: 'Закрыть панель броска', exact: true }).click();
  expect(await page.evaluate(() => history.length)).toBe(length);
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/#\/game$/);
  await expect(cardReader(page)).toHaveCount(0);
  expect(await page.evaluate(() => history.length)).toBe(length);
});

test('desktop preview does not consume Back for a critical confirmation', async ({ page }) => {
  await page.setViewportSize({ width: 1188, height: 844 });
  await openCards(page);
  await seedSameDocumentLobbyHistory(page);
  const preview = await openCard(page, 'Заклинание 6');
  await preview.getByLabel('Другие действия карты Заклинание 6').click();
  await page.getByRole('menu', { name: 'Другие действия карты Заклинание 6' }).getByRole('menuitem', { name: 'Убрать навсегда' }).click();
  await expect(page.getByRole('dialog', { name: 'Навсегда убрать «Заклинание 6»?' })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await page.goForward();
  await expect(page.locator('[data-vtt-root]')).toBeVisible();
  await page.getByRole('button', { name: filledCharacterName, exact: true }).first().click();
  await showSheetCards(page);
  await expect(await openCard(page, 'Заклинание 6')).not.toContainText('Навсегда в Хранилище');
});

for (const width of [390, 1188]) {
  test(`first Back from a preview returns to game after real Library history ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openCards(page);
    const library = await openGameLibrary(page);
    await selectWorkspaceOption(library, 'Разделы библиотеки', 'Персонажи');
    await expect(page).toHaveURL(/\/#\/library\/characters$/);
    await library.getByRole('button', { name: 'Закрыть библиотеку', exact: true }).click();
    await expect(page).toHaveURL(/\/#\/game$/);
    const layer = page.getByLabel('Слой интерфейса');
    if (await layer.isVisible()) await layer.getByRole('button', { name: 'Лист', exact: true }).click();
    await page.getByLabel('Персонаж игрока').getByRole('button', { name: 'Заклинание 1', exact: true }).click();
    await expect(cardReader(page)).toBeVisible();
    const length = await page.evaluate(() => history.length);
    await page.goBack();
    await expect(cardReader(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/#\/game$/);
    await expect(page.getByRole('dialog', { name: 'Библиотека игры' })).toHaveCount(0);
    expect(await page.evaluate(() => history.length)).toBe(length);
    await page.goBack();
    await expect(page).toHaveURL(/\/#\/library\/characters$/);
    await expect(page.getByRole('dialog', { name: 'Библиотека игры' })).toBeVisible();
  });
}

test('mobile Back closes preview, preserves route/history and the next Back reaches the lobby', async ({ page }) => {
  await openCards(page);
  const length = await seedSameDocumentLobbyHistory(page);
  for (const name of ['Заклинание 1', 'Заклинание 2', 'Заклинание 1']) {
    await openCard(page, name);
    expect(await page.evaluate(() => history.length)).toBe(length);
    await page.evaluate(() => history.back());
    await expect(cardReader(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/#\/game$/);
    expect(await page.evaluate(() => history.length)).toBe(length);
    expect(await page.evaluate(() => history.state.previewTestGame)).toBe(true);
  }
  await page.evaluate(() => history.back());
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('[data-vtt-root]')).toHaveCount(0);
});

test('a direct game route adds no trapping history entry and explicit close leaves it unchanged', async ({ page }) => {
  await openCards(page);
  const before = await page.evaluate(() => ({ length: history.length, url: location.href }));
  const preview = await openCard(page, 'Заклинание 1');
  expect(await page.evaluate(() => history.length)).toBe(before.length);
  await preview.getByRole('button', { name: 'Закрыть карту', exact: true }).click();
  expect(await page.evaluate(() => ({ length: history.length, url: location.href }))).toEqual(before);
  // A cross-document Back from a freshly opened invite is outside this local
  // popstate guard; no synthetic entry is inserted to trap that navigation.
});

test('synthetic application navigation is not consumed by the mobile preview guard', async ({ page }) => {
  await openCards(page);
  await seedSameDocumentLobbyHistory(page);
  await openCard(page, 'Заклинание 1');
  await page.evaluate(() => {
    history.pushState({ applicationNavigation: true }, '', '/');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('[data-vtt-root]')).toHaveCount(0);
});

test('preview guard does not consume Back for a topmost critical confirmation or apply its action', async ({ page }) => {
  await openCards(page);
  await seedSameDocumentLobbyHistory(page);
  const preview = await openCard(page, 'Заклинание 6');
  await preview.getByLabel('Другие действия карты Заклинание 6').click();
  await page.getByRole('menu', { name: 'Другие действия карты Заклинание 6' }).getByRole('menuitem', { name: 'Убрать навсегда' }).click();
  await expect(page.getByRole('dialog', { name: 'Навсегда убрать «Заклинание 6»?' })).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('dialog', { name: 'Навсегда убрать «Заклинание 6»?' })).toHaveCount(0);
  await page.evaluate(() => history.forward());
  await expect(page.locator('[data-vtt-root]')).toBeVisible();
  await page.getByRole('button', { name: filledCharacterName, exact: true }).first().click();
  await showSheetCards(page);
  const reopened = await openCard(page, 'Заклинание 6');
  await expect(reopened.getByText('Навсегда в Хранилище', { exact: true })).toHaveCount(0);
});

test('explicit preview close preserves the next Back and Forward cannot revive a stale preview', async ({ page }) => {
  await openCards(page);
  const length = await seedSameDocumentLobbyHistory(page);
  const preview = await openCard(page, 'Заклинание 1');
  await preview.getByRole('button', { name: 'Закрыть карту', exact: true }).click();
  expect(await page.evaluate(() => history.length)).toBe(length);
  await page.evaluate(() => history.back());
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('[data-vtt-root]')).toHaveCount(0);
  await page.evaluate(() => history.forward());
  await expect(page).toHaveURL(/\/#\/game$/);
  await expect(page.locator('[data-vtt-root]')).toBeVisible();
  await expect(cardReader(page)).toHaveCount(0);
  expect(await page.evaluate(() => history.length)).toBe(length);
});

test('consecutive previews and the Dice tray never add unrelated history steps', async ({ page }) => {
  await openCards(page);
  const length = await seedSameDocumentLobbyHistory(page);
  for (const name of ['Заклинание 1', 'Заклинание 2']) {
    const preview = await openCard(page, name);
    await preview.getByRole('button', { name: 'Закрыть карту', exact: true }).click();
    expect(await page.evaluate(() => history.length)).toBe(length);
  }
  // A closed mobile Dice dock is intentionally hidden on the sheet tab.
  await page.getByLabel('Слой интерфейса').getByRole('button', { name: 'Сцена', exact: true }).click();
  expect(await page.evaluate(() => history.length)).toBe(length);
  const tray = page.getByRole('region', { name: 'Подготовка броска', exact: true });
  await page.getByRole('button', { name: 'Открыть панель костей', exact: true }).click();
  await expect(tray).toBeVisible();
  await tray.getByRole('button', { name: 'Добавить d6', exact: true }).click();
  await tray.getByLabel('Модификатор', { exact: true }).fill('3');
  expect(await page.evaluate(() => history.length)).toBe(length);
  await expect(page).toHaveURL(/\/#\/game$/);
  await page.getByRole('button', { name: 'Скрыть панель костей', exact: true }).click();
  await expect(tray).toHaveCount(0);
  expect(await page.evaluate(() => history.length)).toBe(length);
  await page.getByRole('button', { name: 'Открыть панель костей', exact: true }).click();
  await expect(tray).toBeVisible();
  expect(await page.evaluate(() => history.length)).toBe(length);
  await page.evaluate(() => history.back());
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('[data-vtt-root]')).toHaveCount(0);
});

test('tray hover and unpin leave Back to the browser, while a pin consumes it once', async ({ page }) => {
  await page.setViewportSize({ width: 1188, height: 844 });
  await openCards(page);
  const length = await seedSameDocumentLobbyHistory(page);
  await page.getByRole('button', { name: 'Показать колоду', exact: true }).click();
  const tray = page.getByRole('region', { name: 'Карты персонажа' });
  const card = tray.getByRole('button', { name: 'Заклинание 1', exact: true });
  const reader = cardReader(page);
  await card.hover();
  await expect(reader).toHaveAttribute('data-pinned', 'false');
  await card.click();
  await expect(reader).toHaveAttribute('data-pinned', 'true');
  await page.getByRole('button', { name: 'Скрыть колоду', exact: true }).click();
  await page.goBack();
  await expect(reader).toHaveCount(0);
  await expect(page).toHaveURL(/\/#\/game$/);
  await page.getByRole('button', { name: 'Показать колоду', exact: true }).click();
  await card.click();
  await reader.getByRole('button', { name: 'Снять закрепление', exact: true }).click();
  await expect(reader).toHaveAttribute('data-pinned', 'false');
  expect(await page.evaluate(() => history.length)).toBe(length);
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
});

test('reloading the game forgets the pin and leaves no extra history step', async ({ page }) => {
  await openCards(page);
  const length = await seedSameDocumentLobbyHistory(page);
  await openCard(page, 'Заклинание 1');
  await openCard(page, 'Заклинание 2');
  await page.reload();
  await expect(page.locator('[data-vtt-root]')).toBeVisible();
  await expect(cardReader(page)).toHaveCount(0);
  expect(await page.evaluate(() => history.length)).toBe(length);
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
});
