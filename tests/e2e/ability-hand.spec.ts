import { expect, test } from '@playwright/test';
import { createPopulatedGameDocument, filledCharacterName } from './filled-game-helpers';

test('the same character cards work from the GM list and map, including a sixth slot', async ({ page, browserName }) => {
  const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Сменить').click();
  const [file] = await Promise.all([page.waitForEvent('filechooser'), button('Импорт').click()]);
  const game = createPopulatedGameDocument();
  const hero = game.files['data/characters.json'].entities['e2e-character-cadsuane'];
  hero.ruleModifiers = [{ kind: 'handSize', id: 'extra', label: 'Дополнительная карта', source: 'manual', amount: 1 }];
  // Only the local test import has this extra slot and charge counter.
  hero.inventory.push({ id: 'salve', name: 'Целебная мазь', quantity: 1, kind: 'consumable',
    text: 'Нанесите мазь на рану.', uses: { current: 2, max: 3 } });
  hero.domainCards[0].recallCost = '1';
  hero.domainCards[0].text = 'Восстановите 1d4 Ран.';
  hero.domainCards[5].inLoadout = true;
  hero.domainCards[5].text = 'Совершите Бросок Заклинания против цели в Ближней дистанции.';
  await file.setFiles({ name: 'hand.dhgame', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(game)) });
  await expect(page.getByText('Мир импортирован: hand.dhgame')).toBeVisible();
  await button('Закрыть миры').click();
  await button('Открыть игру').click();
  const scene = page.getByRole('region', { name: 'Игровая сцена' });
  const dock = page.getByRole('region', { name: 'Бросок костей' });
  const controls = () => dock.locator('button').evaluateAll((buttons) => buttons.map((button) => {
    const { x, y, width, height } = button.getBoundingClientRect();
    return [x, y, width, height];
  }));
  const unavailable = button('Колода недоступна. Выберите персонажа');
  await expect(unavailable).toBeVisible();
  await expect(unavailable).toBeDisabled();
  await button('Быстрый переход').focus();
  await page.keyboard.press(tab);
  await expect(button('Открыть панель костей')).toBeFocused();
  const initialControls = await controls();
  await scene.getByRole('button', { name: filledCharacterName }).click();
  await expect(button('Показать колоду')).toBeEnabled();
  expect(await controls()).toEqual(initialControls);
  const hand = page.getByRole('region', { name: 'Карты персонажа' });
  const trayButton = (name: string) => hand.getByRole('button', { name, exact: true });
  const sheet = page.getByLabel('Персонаж игрока', { exact: true });
  const list = button('Карты и свойства');
  const sheetPosition = () => sheet.evaluate((el) => [el.scrollTop, el.scrollHeight]);
  const reader = page.locator('article[data-hand]');
  const menu = async (name: RegExp) => {
    await button('Набор карт и Хранилище').click();
    await page.getByRole('menuitem', { name }).click();
  };
  await expect(hand).toHaveCount(0);
  await expect(page.getByLabel('Разделы листа персонажа')).toHaveCount(0);
  await button('Заклинание 1').click();
  const pinnedBox = await reader.boundingBox();
  const recall = reader.locator('img[src$="stress-cost.webp"]');
  await expect(recall).toBeVisible();
  const icon = await recall.boundingBox();
  const tools = await reader.locator('header').boundingBox();
  expect(pinnedBox!.x + pinnedBox!.width - icon!.x - icon!.width).toBeLessThan(10);
  expect(tools!.y + tools!.height).toBeLessThanOrEqual(icon!.y);
  await button('Снять закрепление').click();
  await expect(reader).toHaveAttribute('data-pinned', 'false');
  expect(await recall.boundingBox()).toEqual(icon);
  await button('Закрепить карту').press('Enter');
  await expect(reader).toHaveAttribute('data-pinned', 'true');
  await expect(reader).toContainText('Восстановите 1d4 Ран.');
  await expect(list).toHaveAttribute('aria-expanded', 'true');
  await sheet.evaluate((el) => { el.scrollTop = (el.scrollHeight - el.clientHeight) / 2; });
  const middle = await sheetPosition();
  expect(middle[0]).toBeGreaterThan(0);
  await button('Быстрый переход').focus();
  await page.keyboard.press(tab);
  await expect(button('Показать колоду')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button('Скрыть колоду')).toBeVisible();
  expect(await controls()).toEqual(initialControls);
  expect(await sheetPosition()).toEqual(middle);
  expect(await reader.boundingBox()).toEqual(pinnedBox);
  await expect(list).toHaveAttribute('aria-expanded', 'true');
  await expect(hand.getByRole('button', { name: /^Заклинание/ })).toHaveCount(6);
  const miniatures = hand.locator('.dh-choice-card');
  const expectHorizontalTray = async () => {
    const cards = await miniatures.evaluateAll((buttons) => buttons.map((button) => {
      const label = Array.from(button.querySelectorAll('span')).find((span) =>
        span.textContent === button.getAttribute('aria-label') && span.getClientRects().length > 0
      );
      const style = label && getComputedStyle(label);
      return {
        rect: button.getBoundingClientRect().toJSON(), mode: style?.writingMode, color: style?.color,
        background: getComputedStyle(button.querySelector('[data-layout]')!).backgroundColor
      };
    }));
    expect(new Set(cards.map((card) => card.rect.top)).size).toBe(1);
    expect(cards.every(({ rect }, i) => rect.width === 62 && (!i || rect.left > cards[i - 1].rect.right))).toBe(true);
    expect(new Set(cards.map((card) => card.mode))).toEqual(new Set(['horizontal-tb']));
    expect(cards.every((card) => card.background === 'rgb(255, 255, 255)' && card.color === 'rgb(32, 24, 33)')).toBe(true);
  };
  await expectHorizontalTray();
  await expect(hand.locator('[data-layout="domain"] img[src*="/banner/"]').first()).toBeVisible();
  await expect(reader).toHaveAttribute('data-pinned', 'true');
  await expect(reader).toHaveAttribute('aria-label', 'Заклинание 1');
  const width = hand.getByRole('slider', { name: 'Ширина колоды' });
  const autoWidth = await width.getAttribute('aria-valuenow');
  await width.press('Home');
  await expect(width).toHaveAttribute('aria-valuenow', '225');
  await expectHorizontalTray();
  expect(await reader.boundingBox()).toEqual(pinnedBox);
  await miniatures.first().focus();
  await page.keyboard.press('End');
  await expect(miniatures.last()).toBeFocused();
  await expect(miniatures.last()).toBeInViewport();
  await menu(/Автоширина/);
  await expect(width).toHaveAttribute('aria-valuenow', autoWidth!);
  await button('Набор карт и Хранилище').click();
  const filters = page.getByRole('menu', { name: 'Набор карт' });
  const rows = filters.getByRole('menuitem');
  await expect(rows).toHaveCount(5);
  await expect(rows.first()).toHaveAccessibleName(/^Активные \d+$/);
  await expect(rows.first()).toHaveAttribute('aria-current', 'true');
  await expect(filters.getByRole('menuitem', { name: 'Рука 6/6' })).toBeVisible();
  const layout = await rows.evaluateAll((items) => items.map((item) => {
    const count = item.lastElementChild!;
    const label = count.previousElementSibling!;
    return {
      lines: Math.round(label.getBoundingClientRect().height / parseFloat(getComputedStyle(label).lineHeight)),
      right: count.getBoundingClientRect().right,
      left: label.getBoundingClientRect().left
    };
  }));
  expect(layout.every((row) => row.lines === 1 && row.right === layout[0].right && row.left === layout[0].left)).toBe(true);
  await page.keyboard.press('Escape');
  await trayButton('Заклинание 6').hover();
  await expect(reader).toHaveAttribute('aria-label', 'Заклинание 1');
  await button('Скрыть колоду').click();
  expect(await sheetPosition()).toEqual(middle);
  expect(await reader.boundingBox()).toEqual(pinnedBox);
  await list.click();
  await expect(list).toHaveAttribute('aria-expanded', 'false');
  await expect(hand).toHaveCount(0);
  await expect(reader).toHaveAttribute('data-pinned', 'true');
  await button('Показать колоду').click();
  await expect(list).toHaveAttribute('aria-expanded', 'false');
  await button('Открыть панель костей').click();
  await button('Закрыть панель броска').click();
  await expect(reader).toHaveAttribute('aria-label', 'Заклинание 1');
  await button('Закрыть карту').click();
  await expect(reader).toHaveCount(0);
  await trayButton('Заклинание 6').hover();
  await expect(reader).toContainText('Совершите Бросок Заклинания');
  const position = await reader.boundingBox();
  await trayButton('Заклинание 1').hover();
  await expect(reader).toContainText('Восстановите 1d4 Ран.');
  expect(await reader.boundingBox()).toEqual(position);
  await trayButton('Заклинание 1').focus();
  await page.keyboard.press('ArrowRight');
  await expect(trayButton('Заклинание 2')).toBeFocused();
  await expect(reader).toHaveAttribute('aria-label', 'Заклинание 2');
  // A stationary mouse re-enters the first card when WebKit uncovers it after history traversal.
  await trayButton('Заклинание 1').dispatchEvent('pointerenter', { pointerType: 'mouse', relatedTarget: null, bubbles: false });
  await expect(reader).toHaveAttribute('aria-label', 'Заклинание 2');
  await trayButton('Заклинание 1').hover({ position: { x: 8, y: 35 } });
  await expect(reader).toHaveAttribute('aria-label', 'Заклинание 1');
  await expect(trayButton('Заклинание 2')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(reader).toHaveAttribute('aria-label', 'Заклинание 2');
  await expect(reader.getByLabel('Текст карты')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(reader).toHaveCount(0);
  await expect(hand).toBeVisible();
  const inventory = page.locator('#player-sheet-gear');
  await expect(inventory).toContainText('Деньги');
  await expect(hand).not.toContainText('Деньги');
  const edit = button('Настроить колоду');
  const done = button('Завершить настройку колоды');
  await expect(inventory.getByRole('button', { name: 'Целебная мазь' })).toHaveCount(1);
  await trayButton('Целебная мазь').click();
  await expect(button('Убрать в инвентарь')).toHaveCount(0);
  await edit.click();
  await expectHorizontalTray();
  for (let i = 0; i < 6; i++) {
    const domain = miniatures.nth(i);
    await expect(domain).toHaveAccessibleName('Заклинание ' + (i + 1));
    await expect(domain.locator('[data-visibility]')).toHaveCount(0);
    expect(await domain.getAttribute('aria-pressed')).toBeNull();
  }
  await expect(trayButton('Заклинание 7')).toHaveCount(0);
  await trayButton('Заклинание 1').click();
  await expect(reader).toContainText('Восстановите 1d4 Ран.');
  await expect(reader.getByRole('button')).toHaveCount(1);
  await expect(reader.getByRole('button', { name: 'Закрыть карту' })).toBeVisible();
  await expect(reader.locator('.player-domain-card-macro')).toHaveCount(0);
  await trayButton('Факел').hover();
  await expect(reader).toHaveAttribute('aria-label', 'Факел');
  await expect(trayButton('Факел')).toHaveAttribute('aria-pressed', 'false');
  await trayButton('Целебная мазь').click();
  await expect(reader).toContainText('Нанесите мазь на рану.');
  await expect(reader.getByRole('button', { name: 'Использовать' })).toHaveCount(0);
  await expect(reader.getByRole('button', { name: 'Показать в колоде' })).toBeVisible();
  await expect(trayButton('Целебная мазь')).toHaveAttribute('aria-pressed', 'false');
  await done.click();
  await expectHorizontalTray();
  await expect(hand).not.toContainText('Целебная мазь');
  await expect(inventory).toContainText('Целебная мазь');
  await expect(reader).toHaveAttribute('data-pinned', 'true');
  await edit.click();
  await trayButton('Целебная мазь').press('ArrowUp');
  await expect(reader.getByLabel('Текст карты')).toBeFocused();
  await button('Закрыть карту').press('Enter');
  await expect(reader).toHaveCount(0);
  await expect(trayButton('Целебная мазь')).toBeFocused();
  await trayButton('Целебная мазь').press('Enter');
  await page.keyboard.press('Escape');
  await expect(edit).toBeFocused();
  await expect(hand).toContainText('Целебная мазь');
  await expect(reader).toContainText('Осталось 2/3');
  await button('Использовать').click();
  await expect(reader).toContainText('Осталось 1/3');
  await menu(/Хранилище 1/);
  await expect(reader).toHaveAttribute('aria-label', 'Целебная мазь');
  await trayButton('Заклинание 7').click();
  await button('В Руку').click();
  await expect(page.getByText('Заменить карту в Руке')).toBeVisible();
  await button('Отмена').click();
  await menu(/Рука 6\/6/);
  await trayButton('Заклинание 6').click();
  await button('В Хранилище').click();
  await expect(hand.getByRole('button', { name: /^Заклинание/ })).toHaveCount(5);
  await menu(/Хранилище 2/);
  await expect(trayButton('Заклинание 6')).toBeVisible();
  await edit.click();
  await trayButton('Факел').click();
  await done.click();
  await menu(/Активные/);
  await expect(trayButton('Факел')).toBeVisible();
  await expect(inventory).toContainText('Факел');
  await button('Свернуть колоду').click();
  await expect(hand).toHaveCount(0);
  await button('Открыть колоду').click();
  await expect(list).toHaveAttribute('aria-expanded', 'false');
  // The preceding domain card transfer is saved asynchronously by the game.
  await page.waitForTimeout(1800);
  await page.reload();
  await scene.getByRole('button', { name: filledCharacterName }).click();
  await expect(hand).toBeVisible();
  await expect(list).toHaveAttribute('aria-expanded', 'false');
  await expect(hand).toContainText('Факел');
  await expect(inventory).toContainText('Факел');
  await expect(hand.getByRole('button', { name: /^Заклинание/ })).toHaveCount(5);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByText('Сцена', { exact: true }).first().click();
  await expect(hand).toBeVisible();
  await expectHorizontalTray();
  await edit.click();
  await expectHorizontalTray();
  await expect(hand.getByRole('button', { name: /^Заклинание/ })).toHaveCount(5);
  await trayButton('Заклинание 1').click();
  await expect(reader).toContainText('Восстановите 1d4 Ран.');
  await expect(reader.getByRole('button')).toHaveCount(1);
  await done.click();
  await expectHorizontalTray();
  await page.getByText('Лист', { exact: true }).first().click();
  await expect(page.getByLabel('Разделы листа персонажа')).toBeVisible();
  await button('Деньги').click();
  await expect(reader).toHaveAttribute('aria-label', 'Деньги');
  await button('Закрыть карту').click();
  await expect(reader).toHaveCount(0);
});

test.describe('touch card controls', () => {
  test.use({ hasTouch: true });

  test('keeps named counters independent and the last action reachable on a short screen', async ({ page }) => {
    const game = createPopulatedGameDocument();
    const hero = game.files['data/characters.json'].entities['e2e-character-cadsuane'];
    const card = hero.domainCards[0];
    card.recallCost = '1';
    card.text = 'Совершите Бросок Заклинания против цели в Ближней дистанции. '.repeat(8);
    hero.usageTrackers = [
      { id: 'short', targetId: card.id, targetKind: 'card', label: 'До отдыха', max: 2, current: 0, reset: 'short' },
      { id: 'long', targetId: card.id, targetKind: 'card', label: 'До продолжительного отдыха', max: 20, current: 4, reset: 'long' }
    ];
    await page.goto('/');
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button('Сменить').click();
    const [file] = await Promise.all([page.waitForEvent('filechooser'), button('Импорт').click()]);
    await file.setFiles({ name: 'counts.dhgame', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(game)) });
    await expect(page.getByText('Мир импортирован: counts.dhgame')).toBeVisible();
    await button('Закрыть миры').click();
    await button('Открыть игру').click();
    await page.getByRole('region', { name: 'Игровая сцена' }).getByRole('button', { name: filledCharacterName }).click();
    await button('Открыть колоду').click();
    await page.setViewportSize({ width: 320, height: 568 });
    await page.getByText('Сцена', { exact: true }).first().tap();
    const hand = page.getByRole('region', { name: 'Карты персонажа' });
    const entry = hand.getByRole('button', { name: card.name, exact: true });
    await entry.tap();
    const actions = page.getByRole('region', { name: 'Действия карты' });
    await expect(actions).toBeVisible();
    expect(await actions.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await button('До отдыха 2 из 2').tap();
    await button('Увеличить До продолжительного отдыха').tap();
    await expect(actions.getByLabel('До отдыха: 2 из 2')).toHaveCount(1);
    await expect(actions.getByLabel('До продолжительного отдыха: 5 из 20')).toHaveCount(1);
    await button('В Хранилище').tap();
    await expect(entry).toHaveCount(0);
  });
});
