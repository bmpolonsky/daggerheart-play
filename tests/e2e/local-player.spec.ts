import { expect, test, type Page } from '@playwright/test';

import { exportHero } from '../../src/domain/rules/localHeroFile';
import { createCharacter } from '../../src/domain/rules/factories';
import { selectWorkspaceOption } from './tools-helpers';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const heroes = (page: Page) => page.getByRole('region', { name: 'Мои персонажи' });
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
  if (await page.getByRole('dialog', { name: 'Библиотека игры' }).isVisible()) await button(page, 'Закрыть библиотеку').click();
  await expect(sheet(page)).toContainText(hero);
  await expect(page).toHaveURL(/#\/local-player\/pc_/);
}

async function openMenu(page: Page) {
  if (!(await heroes(page).isVisible())) await sheet(page).getByRole('button', { name: 'Мои персонажи' }).click();
  await expect(heroes(page)).toBeVisible();
}

test('local player keeps sheet, editor, compendium and rolls across tabs and reload', async ({ page, context }) => {
  await enter(page);
  await button(page, 'Мои персонажи').click();
  await heroes(page).getByLabel('Доступные материалы').selectOption('hope-and-fear');
  await create(page, name);
  const first = page.url();
  await button(page, 'Открыть панель костей').click();
  await button(page, 'Бросить').click();
  const feed = page.locator('.player-activity-list article.player-activity-event--roll');
  await expect(feed.first().getByRole('group',{name:'Кости Надежды и Страха'})).toBeVisible();
  await page.reload();
  await expect(feed.first().getByRole('group',{name:'Кости Надежды и Страха'})).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(sheet(page)).toBeVisible();
  await expect(button(page, 'Сцена')).toBeVisible();
  await expect(button(page, 'Лист')).toBeVisible();
  await openMenu(page);
  await expect(heroes(page).getByLabel('Доступные материалы')).toHaveValue('hope-and-fear');
  await expect(heroes(page)).not.toContainText('в новой вкладке');
  await expect(heroes(page)).not.toContainText(/[\u00b7\u2022]/);
  await button(page, 'Закрыть библиотеку').click();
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
  await button(page, 'Закрыть библиотеку').click();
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
  await button(page, 'Открыть лист').click();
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

async function localRows(page: Page) {
  return page.evaluate(() => new Promise<Record<string, string>>((resolve, reject) => {
    const request = indexedDB.open('daggerheart-local-player');
    request.onerror = reject;
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(['heroes', 'journals']);
      const rows: Record<string, string> = {};
      for (const table of ['heroes', 'journals']) {
        const cursor = tx.objectStore(table).openCursor();
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (!row) return;
          rows[table + ':' + row.key] = JSON.stringify(row.value);
          row.continue();
        };
      }
      tx.onabort = reject;
      tx.oncomplete = () => { db.close(); resolve(rows); };
    };
  }));
}

test('an immediate reload preserves the actual local roll exactly once while the journal is locked', async ({ page }) => {
  await enter(page);
  await create(page, name);
  const id = page.url().split('/').pop()!;
  await expect.poll(async () => (await localRows(page))['heroes:' + id]).toBeTruthy();
  await button(page, 'Открыть панель костей').click();

  const key = 'daggerheart:local-pending-rolls:v1';
  await page.evaluate(key => window.addEventListener('pagehide', () => {
    sessionStorage.setItem('captured-rolls', sessionStorage.getItem(key) ?? '[]');
  }, { once: true }), key);

  // Simulate another reader. No journal write can finish until navigation releases this tab's lock.
  await page.evaluate(() => new Promise<void>((ready, reject) => {
    const request = indexedDB.open('daggerheart-local-player');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const store = request.result.transaction('journals').objectStore('journals');
      const keepReading = () => { store.count().onsuccess = keepReading; };
      keepReading();
      ready();
    };
  }));
  await button(page, 'Бросить').click();
  const rolls = page.locator('.player-activity-list article.player-activity-event--roll');
  await expect(rolls.getByRole('group',{name:'Кости Надежды и Страха'})).toBeVisible();
  await page.reload();
  await expect(rolls).toHaveCount(1);
  await expect(rolls.getByRole('group',{name:'Кости Надежды и Страха'})).toBeVisible();
  const record = (await localRows(page))['journals:' + id];
  const captured = await page.evaluate(() => JSON.parse(sessionStorage.getItem('captured-rolls')!));
  expect(captured).toEqual([JSON.parse(record)]);
  expect(captured[0].entries).toHaveLength(1);
  expect(await page.evaluate(key => sessionStorage.getItem(key), key)).toBeNull();

  // A late commit may already be in IndexedDB. Replay must neither replace it nor revive a deleted hero.
  captured[0].entries[0].title = 'Stale copy';
  await page.evaluate(({ key, captured }) => {
    sessionStorage.setItem(key, JSON.stringify([...captured, { ...captured[0], hero: 'pc_deleted' }]));
  }, { key, captured });
  await page.reload();
  await expect(rolls).toHaveCount(1);
  const rows = await localRows(page);
  expect(rows['journals:' + id]).toBe(record);
  expect(rows['journals:pc_deleted']).toBeUndefined();
  expect(await page.evaluate(key => sessionStorage.getItem(key), key)).toBeNull();
});

test('delete local heroes with their own journals, cancel, reload and restore a downloaded copy', async ({ page, context }) => {
  await page.goto('/#/local-player');
  const add = async (label: string) => {
    await create(page, label);
    const id = page.url().split('/').pop()!;
    await page.getByLabel('Сообщение в чат').fill('Журнал ' + label);
    await button(page, 'Отправить сообщение').click();
    await expect.poll(async () => (await localRows(page))['journals:' + id]).toContain('Журнал ' + label);
    await openMenu(page);
    return id;
  };
  const confirm = (label: string) => page.getByRole('dialog', { name: 'Удалить персонажа «' + label + '»?' });
  const ask = async (label: string) => {
    await button(page, 'Удалить персонажа ' + label).click();
    await expect(confirm(label)).toContainText('личный журнал');
    const action = button(page, 'Удалить');
    await expect(action).toBeInViewport();
    expect(await action.evaluate(node => node.clientHeight)).toBeLessThanOrEqual(56);
  };
  const first = await add('Мира');
  const download = page.waitForEvent('download');
  await button(page, 'Скачать Мира').click();
  const file = await (await download).path();
  const second = await add('Кай');
  const third = await add('Лея');
  const expected = await localRows(page);
  expect(Object.keys(expected)).toHaveLength(6);
  const active = page.url();
  const sibling = await context.newPage();
  await sibling.goto(active.replace('/library/characters', ''));
  await expect(sheet(sibling)).toContainText('Лея');

  await page.setViewportSize({ width: 390, height: 844 });
  await ask('Мира');
  await button(page, 'Отмена').click();
  await expect(confirm('Мира')).toHaveCount(0);
  expect(await localRows(page)).toEqual(expected);

  const remove = async (label: string, id: string) => {
    await ask(label);
    await button(page, 'Удалить').click();
    await expect(button(page, 'Удалить персонажа ' + label)).toHaveCount(0);
    delete expected['heroes:' + id];
    delete expected['journals:' + id];
    await expect.poll(() => localRows(page)).toEqual(expected);
  };
  await remove('Мира', first);
  await expect(page).toHaveURL(active);
  await page.reload();
  await expect(sheet(page)).toContainText('Лея');
  await openMenu(page);
  await remove('Лея', third);
  for (const tab of [page, sibling]) {
    await expect(tab).toHaveURL(/#\/local-player\/-\/library\/characters$/);
    await expect(heroes(tab)).toBeVisible();
    await expect(button(tab, 'Скачать Кай')).toBeVisible();
    await expect(button(tab, 'Скачать Лея')).toHaveCount(0);
  }
  await heroes(page).getByRole('button', { name: /^Кай/ }).click();
  await button(page, 'Открыть лист').click();
  await expect(sheet(page)).toContainText('Кай');
  await openMenu(page);
  await remove('Кай', second);
  for (const tab of [page, sibling]) {
    await expect(heroes(tab)).toBeVisible();
    await expect(heroes(tab).getByRole('button', { name: 'Создать персонажа' })).toBeVisible();
  }
  await page.reload();
  await expect(heroes(page).getByRole('button', { name: 'Создать персонажа' })).toBeVisible();
  expect(await localRows(page)).toEqual({});
  await heroes(page).locator('input[type=file]').setInputFiles(file);
  await button(page, 'Открыть лист').click();
  await expect(sheet(page)).toContainText('Мира');
  await expect.poll(async () => Object.keys(await localRows(page))).toEqual([expect.stringMatching(/^heroes:pc_/)]);
  expect(page.url()).not.toContain(first);
  await page.reload();
  await expect(sheet(page)).toContainText('Мира');
});

test('delete confirmation cannot remove a hero updated in a second tab', async ({ page, context }) => {
  await page.goto('/#/local-player');
  await create(page, name);
  await openMenu(page);
  await button(page, 'Удалить персонажа ' + name).click();
  const sibling = await context.newPage();
  await sibling.goto(page.url().replace('/library/characters', ''));
  await button(sibling, 'Надежда 4 из 6').click();
  await expect(sheet(page)).toContainText('4/6');
  await button(page, 'Удалить').click();
  await expect(page.getByText(/Герой изменился/)).toBeVisible();
  await page.reload();
  await expect(sheet(page)).toContainText(name);
  await expect(sheet(page)).toContainText('4/6');
});

test('sheet and library share one level draft that is removed with its local hero', async ({ page, context }) => {
  await enter(page);
  await create(page, name);
  await button(page, 'Редактировать').click();
  await button(page, 'Новый уровень').click();
  await button(page, 'Добавить: Добавить ячейку Ран').click();
  await button(page, 'Добавить: Добавить ячейку Стресса').click();
  await button(page, 'Дальше').click();
  const experience = 'Следопыт Севера';
  await page.getByLabel('Новый Опыт (+2)').fill(experience);
  await page.reload();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: /Чат. Соединение/ }).click();
  await button(page, 'Справочник').click();
  const libraryTab = context.waitForEvent('page');
  await button(page, 'Открыть в новой вкладке').click();
  const library = await libraryTab;
  await selectWorkspaceOption(library.getByRole('dialog', { name: 'Библиотека игры' }), 'Разделы библиотеки', 'Персонажи');
  await button(library, 'Новый уровень').click();
  await expect(library.getByLabel('Новый Опыт (+2)')).toHaveValue(experience);
  await library.getByLabel('Новый Опыт (+2)').fill('Следопыт Юга');
  await library.close();
  const drafts = () => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('dh:wizard:')));
  expect(await drafts()).toHaveLength(1);
  await button(page, 'Закрыть библиотеку').click();
  await button(page, 'Лист').click();
  await openMenu(page);
  await button(page, 'Удалить персонажа ' + name).click();
  await button(page, 'Удалить').click();
  await expect(button(page, 'Удалить персонажа ' + name)).toHaveCount(0);
  expect(await drafts()).toEqual([]);
});

test('local character workspace can create and choose heroes without closing the library', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/#/local-player/-/library/characters');
  const library = page.getByRole('dialog', { name: 'Библиотека игры' });
  await expect(library.getByRole('button', { name: 'Создать персонажа', exact: true })).toBeVisible();
  await expect(heroes(page).getByRole('button', { name: 'Импорт персонажа' })).toBeVisible();
  await library.getByRole('button', { name: 'Создать персонажа', exact: true }).click();
  const builder = page.getByRole('dialog', { name: 'Новый герой' });
  await expect(builder).toBeVisible();
  await expect(page).toHaveURL(/#\/local-player\/-\/library\/characters\/create\/class$/);
  await builder.getByRole('button', { name: 'Случайный герой' }).click();
  await builder.getByRole('button', { name: 'Личность', exact: true }).click();
  await builder.getByLabel('Имя', { exact: true }).fill('Герой из библиотеки');
  await page.reload();
  await expect(builder.getByLabel('Имя', { exact: true })).toHaveValue('Герой из библиотеки');
  await builder.getByRole('button', { name: 'Итог', exact: true }).click();
  await builder.getByRole('button', { name: 'Создать', exact: true }).click();
  await expect(builder).toHaveCount(0);
  await expect(page).toHaveURL(/#\/local-player\/pc_[^/]+\/library\/characters$/);
  await expect(library.getByLabel('Мой персонаж')).toContainText('Герой из библиотеки');
  await expect(heroes(page).getByRole('button', { name: /^Герой из библиотеки/ })).toBeVisible();
  await heroes(page).getByRole('button', { name: /^Герой из библиотеки/ }).click();
  await expect(library.getByLabel('Мой персонаж')).toContainText('Герой из библиотеки');
  await expect(page).toHaveURL(/#\/local-player\/pc_[^/]+\/library\/characters$/);
});

test.describe('Missing portrait without service-worker cache', () => {
  test.use({serviceWorkers:'block'});
test('imported hero with missing catalog art shows initials instead of a broken portrait', async ({ page }) => {
  const portrait = './image/ancestry/card/skykin.webp';
  await page.route('**/skykin.webp', route => route.fulfill({status:404,body:''}));
  await enter(page);
  await button(page, 'Мои персонажи').click();
  const hero = createCharacter({name:'Тест Портрет', portraitUrl:portrait});
  await page.getByLabel('Файл персонажа').setInputFiles({
    name:'missing-portrait.json',mimeType:'application/json', buffer:Buffer.from(exportHero({character:hero,access:'all'}))
  });
  await expect(heroes(page).locator('.player-tools-character-card .player-tools-character-portrait')).toContainText('ТЕ');
  await button(page, 'Открыть лист').click();
  const header = sheet(page).locator('.player-character-panel__hero');
  await expect(header.locator('.player-character-panel__portrait-fallback')).toContainText('ТП');
  await expect(header.locator('img')).toHaveCount(0);
  await expect(header).toHaveCSS('--player-character-portrait','none');
  await page.reload();
  await expect(header.locator('.player-character-panel__portrait-fallback')).toBeVisible();
});

});
