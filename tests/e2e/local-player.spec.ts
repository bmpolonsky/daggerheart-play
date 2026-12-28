import { expect, test, type Page } from '@playwright/test';

import { selectWorkspaceOption } from './tools-helpers';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const heroes = (page: Page) => page.getByRole('dialog', { name: 'Мои персонажи' });
const sheet = (page: Page) => page.getByLabel('Персонаж игрока', { exact: true });
const name = 'Эйра Вейл';

async function enter(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await button(page, 'Игрок').click();
  await button(page, 'Играть без комнаты').click();
  await expect(page.locator('.player-view--player')).toBeVisible();
  await expect(button(page, 'Поднять руку')).toHaveCount(0);
}

async function create(page: Page, hero: string) {
  await button(page, 'Создать персонажа').last().click();
  const builder = page.getByRole('dialog', { name: 'Новый герой' });
  await builder.getByRole('button', { name: 'Случайный герой' }).click();
  await builder.getByRole('button', { name: 'Личность', exact: true }).click();
  await builder.getByLabel('Имя', { exact: true }).fill(hero);
  await builder.getByRole('button', { name: 'Итог', exact: true }).click();
  await builder.getByRole('button', { name: 'Создать', exact: true }).click();
  await expect(sheet(page)).toContainText(hero);
  await expect(page).toHaveURL(/#\/local-player\/pc_/);
}

async function openMenu(page: Page) {
  await sheet(page).getByRole('button', { name: 'Мои персонажи' }).click();
  await expect(heroes(page)).toBeVisible();
}

test('local player keeps sheet, editor, compendium and rolls across tabs and reload', async ({ page, context }) => {
  await enter(page);
  await button(page, 'Выбрать или импортировать').click();
  await heroes(page).getByLabel('Доступные материалы').selectOption('hope-and-fear');
  await create(page, name);
  const first = page.url();
  await button(page, 'Открыть панель костей').click();
  await button(page, 'Бросить').click();
  const feed = page.locator('.player-activity-list article.player-activity-event--roll');
  await expect(feed.first()).toContainText('Бросок действия');
  await page.reload();
  await expect(feed.first()).toContainText('Бросок действия');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(sheet(page)).toBeVisible();
  await expect(button(page, 'Сцена')).toBeVisible();
  await expect(button(page, 'Лист')).toBeVisible();
  await openMenu(page);
  await expect(heroes(page).getByLabel('Доступные материалы')).toHaveValue('hope-and-fear');
  await expect(heroes(page)).not.toContainText('в новой вкладке');
  await expect(heroes(page)).not.toContainText(/[\u00b7\u2022]/);
  await heroes(page).getByRole('button', { name: 'Закрыть' }).click();
  await page.getByRole('button', { name: /Чат. Соединение/ }).click();
  await button(page, 'Справочник').click();
  const rulesTab = context.waitForEvent('page');
  await button(page, 'Открыть в новой вкладке').click();
  const rules = await rulesTab;
  await expect(rules.getByLabel('Коллекции справочника').filter({ visible: true })).toContainText('Правила');
  await expect(rules.getByLabel('Коллекции справочника').filter({ visible: true })).not.toContainText('Противники');
  await expect(rules.getByLabel('Коллекции справочника').filter({ visible: true })).not.toContainText('Окружения');
  await rules.reload();
  await expect(rules.getByLabel('Коллекции справочника').filter({ visible: true })).toBeVisible();
  await button(page, 'Закрыть библиотеку').click();
  await button(page, 'Лист').click();
  await selectWorkspaceOption(rules.getByRole('dialog', { name: 'Библиотека игры' }), 'Разделы библиотеки', 'Персонажи');
  const editorTab = context.waitForEvent('page');
  await button(rules, 'Открыть в новой вкладке').click();
  const editor = await editorTab;
  const character = editor.getByLabel('Мой персонаж', { exact: true });
  await selectWorkspaceOption(character, 'Разделы листа персонажа', 'Образ');
  await character.getByRole('button', { name: 'Свободное редактирование' }).click();
  await character.getByLabel('Имя', { exact: true }).fill('Эйра Лесная');
  await character.getByRole('button', { name: 'Готово' }).click();
  await expect(sheet(page)).toContainText('Эйра Лесная');
  await page.reload();
  await expect(sheet(page)).toContainText('Эйра Лесная');
  await openMenu(page);
  const download = page.waitForEvent('download');
  await button(page, 'Скачать Эйра Лесная').click();
  const file = await (await download).path();
  await heroes(page).locator('input[type=file]').setInputFiles(file);
  await expect(heroes(page)).toHaveCount(0);
  await expect(page).not.toHaveURL(first);
  await expect(sheet(page)).toContainText('Эйра Лесная');
  await openMenu(page);
  await expect(heroes(page).getByRole('button', { name: 'Скачать Эйра Лесная' })).toHaveCount(2);
  await page.setViewportSize({ width: 1440, height: 900 });
  await create(page, 'Кай');
  await expect(feed).toHaveCount(0);
  await editor.reload();
  await expect(character).toContainText('Эйра Лесная');
  await expect(sheet(page)).toContainText('Кай');
  await page.goto('/#/local-player');
  await page.reload();
  await expect(heroes(page)).toContainText('Кай');
  await heroes(page).getByRole('button', { name: /^Кай/ }).click();
  await expect(sheet(page)).toContainText('Кай');
  // The existing landing screen opens the GM database to list worlds, but
  // this journey must not have created a single game document.
  expect(await page.evaluate(() => new Promise<number>((resolve, reject) => {
    const request = indexedDB.open('daggerheart-play-game');
    request.onerror = reject;
    request.onsuccess = () => {
      const db = request.result;
      const count = db.transaction('documents').objectStore('documents').count();
      count.onsuccess = () => { resolve(count.result); db.close(); };
      count.onerror = reject;
    };
  }))).toBe(0);
});

test('two concurrent changes to one local sheet preserve both versions', async ({ page, context }) => {
  await enter(page);
  await create(page, name);
  await page.reload();
  await expect(sheet(page)).toContainText(name);
  const second = await context.newPage();
  await second.setViewportSize({ width: 390, height: 844 });
  await second.goto(page.url());
  await expect(sheet(second)).toContainText(name);
  // Hold writes briefly so both real controls act on the same persisted revision.
  await page.evaluate(() => new Promise<void>((ready, reject) => {
    const request = indexedDB.open('daggerheart-local-player');
    request.onerror = reject;
    request.onsuccess = () => {
      const db = request.result;
      const store = db.transaction('heroes', 'readwrite').objectStore('heroes');
      const end = performance.now() + 3500;
      const keep = () => {
        if (performance.now() < end && !document.body.hasAttribute('data-unlock')) store.count().onsuccess = keep;
        else db.close();
      };
      store.count().onsuccess = () => { keep(); ready(); };
    };
  }));
  await Promise.all([button(page, 'Надежда 3 из 6').click(), button(second, 'Надежда 4 из 6').click()]);
  await page.evaluate(() => document.body.setAttribute('data-unlock', ''));
  await expect.poll(() => new Set([page.url(), second.url()]).size).toBe(2);
  await Promise.all([page.reload(), second.reload()]);
  await expect(sheet(page)).toContainText('3/6');
  await expect(sheet(second)).toContainText('4/6');
  await openMenu(page);
  await expect(heroes(page)).toContainText('(копия)');
});

test('direct local entry does not open a world or reconnect a remembered room', async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem('daggerheart-play')) return;
    localStorage.setItem('daggerheart-play', JSON.stringify({ version: 1, p2p: { activeSession: {
      version: 1, protocol: 'roomstep', role: 'player', participantId: 'seat-42', roomId: 'ABC123',
      participantName: 'Участник', updatedAt: new Date().toISOString()
    } } }));
  });
  await page.goto('/#/local-player');
  await expect(button(page, 'Создать персонажа')).toBeVisible();
  await create(page, 'Мира');
  await page.reload();
  await expect(sheet(page)).toContainText('Мира');
  await expect(button(page, 'Поднять руку')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('daggerheart-play')!).p2p.activeSession.participantId)).toBe('seat-42');
  expect(await page.evaluate(async () => (await indexedDB.databases()).map(db => db.name))).not.toContain('daggerheart-play-game');
});

test('exit saves the journal and sheet before lobby, back, forward and a direct link', async ({ page }) => {
  await enter(page);
  await create(page, name);
  const link = page.url();
  await button(page, 'Надежда 4 из 6').click();
  await page.getByLabel('Сообщение в чат').fill('Запись перед выходом');
  await button(page, 'Отправить сообщение').click();
  await button(page, 'В лобби').click();
  await expect(button(page, 'Играть без комнаты')).toBeVisible();
  await page.reload();
  await expect(button(page, 'Играть без комнаты')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(link);
  await expect(sheet(page)).toContainText('4/6');
  await expect(page.getByText('Запись перед выходом', { exact: true })).toBeVisible();
  await page.goForward();
  await button(page, 'Играть без комнаты').click();
  await expect(sheet(page)).toContainText(name);
  await page.setViewportSize({ width: 390, height: 844 });
  await openMenu(page);
  await heroes(page).getByRole('button', { name: 'В лобби' }).click();
  await expect(button(page, 'Играть без комнаты')).toBeVisible();
  await page.goto(link);
  await expect(sheet(page)).toContainText('4/6');
});
