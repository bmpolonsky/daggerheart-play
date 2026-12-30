import { expect, test, type Page } from '@playwright/test';
import { readStoredGameState, readStoredPortraitWidth } from './persistence-helpers';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { createIsolatedDeterministicP2PRelay } from './game-route-helpers';
import { createPopulatedGameDocument, filledCharacterName } from './filled-game-helpers';
import { openGameLibrary, selectWorkspaceOption } from './tools-helpers';

const name = 'Лада Лесная';
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const dialog = (p: Page, name: string) => p.getByRole('dialog', { name, exact: true });
const network = (p: Page) => p.getByRole('button', { name: /Сетевая игра:/ });
const sheet = (p: Page) => p.getByLabel('Персонаж игрока', { exact: true });

const privateMarker = 'Личный журнал Лады';

async function localRecords(page: Page) {
  return page.evaluate(() => new Promise<string>((resolve, reject) => {
    const open = indexedDB.open('daggerheart-local-player');
    open.onerror = reject;
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(['heroes', 'journals']);
      const heroes = tx.objectStore('heroes').getAll();
      const journals = tx.objectStore('journals').getAll();
      tx.oncomplete = () => { db.close(); resolve(JSON.stringify([heroes.result, journals.result])); };
      tx.onabort = reject;
    };
  }));
}

async function prepare(gm: Page, player: Page) {
  await gm.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (text: string) => sessionStorage.setItem('copied-link', text)
    } });
  });
  await gm.goto('/');
  const world = createPopulatedGameDocument();
  world.files['data/scene-table.json'].participants['e2e-seat-1'].actorIds = [];
  await button(gm, 'Мои миры').click();
  const library = dialog(gm, 'Игры');
  await library.locator('input[type="file"][accept*=".dhworld"]').setInputFiles({
    name: 'handoff.dhgame', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(world))
  });
  await expect(library.getByText('Мир импортирован: handoff.dhgame')).toBeVisible();
  await button(gm, 'Закрыть миры').click();
  await button(gm, 'Открыть игру').click();
  await network(gm).click();
  await button(gm, 'Копировать ссылку для создания героя').click();
  const link = await gm.evaluate(() => sessionStorage.getItem('copied-link'));
  expect(link).toBe(new URL('/#/local-player', gm.url()).href);
  await expect(button(gm, 'Запустить сетевую игру')).toBeEnabled();
  await dialog(gm, 'Сетевая игра').getByRole('button', { name: 'Закрыть', exact: true }).click();

  await player.goto(link!);
  await button(player, 'Создать персонажа').click();
  await button(player, 'Случайный герой').click();
  await button(player, 'Личность').click();
  await dialog(player, 'Новый герой').getByLabel('Имя', { exact: true }).fill(name);
  await button(player, 'Итог').click();
  await button(player, 'Создать').click();
  await expect(sheet(player)).toContainText(name);
  await player.getByLabel('Сообщение в чат').fill(privateMarker);
  await button(player, 'Отправить сообщение').click();
  await expect.poll(() => localRecords(player)).toContain(privateMarker);
  await player.reload();
  await expect(sheet(player)).toContainText(name);
}

test('GM imports a player file into an existing game once without a room', async ({ browser }) => {
  const relay = await createIsolatedDeterministicP2PRelay(browser, ['file-gm', 'file-player']);
  const [gm, player] = relay.clients.map(c => c.page);
  try {
    await prepare(gm, player);
    const before = await localRecords(player);
    await player.setViewportSize({ width: 390, height: 844 });
    await button(player, 'Лист').click();
    await sheet(player).getByRole('button', { name: 'Мои персонажи' }).click();
    const download = player.waitForEvent('download');
    await button(player, 'Скачать ' + name).click();
    const file = await (await download).path();
    const data = JSON.parse(await readFile(file, 'utf8'));
    expect(JSON.stringify(data)).not.toContain(privateMarker);
    expect(data.character.name).toBe(name);
    // A genuine embedded portrait larger than a network offer travels in the file.
    const portrait = await sharp(randomBytes(400*400*3), {raw:{width:400,height:400,channels:3}}).png().toBuffer();
    const personal = {
      notes:'Заметки для мастера', description:{appearance:'Рыжие волосы', demeanor:'Спокойно', backstory:'Мастер должен знать'},
      connections:[{id:'qa-link',prompt:'Кого знаешь?',answer:'Друга героев'}],
      backgroundAnswers:[{id:'qa-story',prompt:'Где вырос?',answer:'В лесу'}]
    };
    Object.assign(data.character, personal, {portraitUrl:'data:image/png;base64,' + portrait.toString('base64')});
    expect(data.character.domainCards.length).toBeGreaterThan(0);
    const tools = await openGameLibrary(gm);
    await selectWorkspaceOption(tools, 'Разделы библиотеки', 'Персонажи');
    const upload = async () => {
      const chooser = gm.waitForEvent('filechooser');
      await button(gm, 'Импорт персонажа').click();
      await (await chooser).setFiles({name:'full-hero.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
      await expect(dialog(gm, 'Импорт персонажа')).toContainText(name);
    };
    await upload();
    await button(gm, 'Отмена').click();
    const roster = tools.getByLabel('Ростер персонажей');
    await expect(roster).not.toContainText(name);
    await upload();
    await gm.getByLabel('Назначить герою место').selectOption('e2e-seat-1');
    await button(gm, 'Добавить в игру').click();
    await expect(dialog(gm, 'Импорт персонажа')).toHaveCount(0);
    await expect(roster).toContainText(name);
    await expect(roster).toContainText(filledCharacterName);
    const stored = await readStoredGameState(gm);
    const assigned = stored.sceneTable.participants['e2e-seat-1'].actorIds;
    expect(assigned).toHaveLength(1);
    expect(assigned[0]).not.toBe(data.character.id);
    expect(stored.characters.entities[assigned[0]]).toMatchObject({
      name, level: data.character.level, domainCards: data.character.domainCards, inventory: data.character.inventory, ...personal, portraitUrl: expect.stringMatching(/^asset:/)
    });
    await gm.reload();
    await expect(roster).toContainText(name);
    const saved = await readStoredGameState(gm);
    expect(saved.characters.entities[assigned[0]]).toMatchObject(personal);
    await expect.poll(() => readStoredPortraitWidth(gm, assigned[0])).toBe(400);
    await upload();
    await expect(button(gm, 'Добавить в игру')).toBeDisabled();
    await expect(dialog(gm, 'Импорт персонажа')).toContainText('Этот герой уже есть');
    expect(relay.messages).toEqual([]);
    expect(await localRecords(player)).toBe(before);
  } finally { await relay.close(); }
});

test('empty seat proposes a local hero, GM declines then accepts after reload', async ({ browser }) => {
  const relay = await createIsolatedDeterministicP2PRelay(browser, ['offer-gm', 'offer-player']);
  const [gm, player] = relay.clients.map(c => c.page);
  try {
    await prepare(gm, player);
    const before = await localRecords(player);
    const original = player.url();
    await network(gm).click();
    await button(gm, 'Запустить сетевую игру').click();
    const invite = gm.getByLabel('Ссылка приглашения');
    await expect(invite).toHaveValue(/join\//);
    await player.goto(await invite.inputValue());
    await dialog(gm, 'Сетевая игра').getByRole('button', { name: 'Закрыть', exact: true }).click();
    await player.getByRole('button', { name: /Игрок 1.*Персонаж не назначен/ }).click();
    await button(player, 'Войти в игру').click();
    await expect(sheet(player)).toContainText('Персонаж не назначен');
    await player.setViewportSize({ width: 390, height: 844 });
    await button(player, 'Лист').click();
    const propose = async () => {
      await button(player, 'Выбрать своего героя').click();
      await dialog(player, 'Выбрать своего героя').getByRole('button', { name: /^Лада/ }).click();
      await expect(dialog(player, 'Передать героя')).toContainText('заметки');
      await button(player, 'Отправить мастеру').click();
      await expect(sheet(player)).toContainText('Мастер получил заявку');
      await button(gm, 'Посмотреть заявку героя').click();
      await expect(dialog(gm, 'Герой от игрока')).toContainText(name);
    };
    await propose();
    await button(gm, 'Отклонить').click();
    await expect(sheet(player)).toContainText('Мастер отклонил');
    const declined = await readStoredGameState(gm);
    expect(declined.sceneTable.participants['e2e-seat-1'].actorIds).toEqual([]);
    expect(Object.values(declined.characters.entities).some(c => c.name === name)).toBe(false);
    await propose();
    await player.reload();
    await expect(sheet(player)).toContainText('Мастер получил заявку');
    await button(gm, 'Принять и назначить').click();
    await expect(sheet(player)).toContainText(name);
    await expect(button(gm, 'Посмотреть заявку героя')).toHaveCount(0);
    await expect.poll(async () => {
      const state = await readStoredGameState(gm);
      const [id] = state.sceneTable.participants['e2e-seat-1'].actorIds;
      return state.characters.entities[id]?.name;
    }).toBe(name);
    await player.reload();
    await expect(sheet(player)).toContainText(name);
    await network(gm).click();
    await button(gm, 'Остановить сетевую игру').click();
    await expect(dialog(player, 'Игра завершена')).toBeVisible();
    expect(JSON.stringify(relay.messages)).not.toContain(privateMarker);
    expect(JSON.stringify(await readStoredGameState(gm))).not.toContain(privateMarker);
    await player.goto(original);
    await expect(sheet(player)).toContainText(name);
    expect(await localRecords(player)).toBe(before);
  } finally { await relay.close(); }
});
