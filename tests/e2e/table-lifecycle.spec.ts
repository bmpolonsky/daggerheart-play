import { expect, test, type Page } from '@playwright/test';
import { exportHero } from '../../src/domain/rules/localHeroFile';
import { createIsolatedDeterministicP2PRelay } from './game-route-helpers';
import { createPopulatedGameDocument, filledCharacterName } from './filled-game-helpers';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const network = (page: Page) => page.getByRole('button', { name: /Сетевая игра:/ });

async function leaveGm(page: Page) {
  await page.getByLabel('Чат игры').getByRole('button', { name: 'Ещё', exact: true }).click();
  await page.getByText('В лобби', { exact: true }).click();
}

async function loadGame(page: Page) {
  const document = createPopulatedGameDocument();
  document.files['data/characters.json'].entities['e2e-character-cadsuane'].notes = 'Private room note';
  await button(page, 'Мои миры').click();
  const worlds = page.getByRole('dialog', { name: 'Игры' });
  await worlds.locator('input[type="file"][accept*=".dhworld"]').setInputFiles({
    name: 'lifecycle.dhgame', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(document))
  });
  await expect(worlds.getByText('Мир импортирован: lifecycle.dhgame')).toBeVisible();
  await button(page, 'Закрыть миры').click();
  await button(page, 'Открыть игру').click();
  await expect(button(page, filledCharacterName).first()).toBeVisible();
  return document.files['data/characters.json'].entities['e2e-character-cadsuane'];
}

async function createLocalHero(page: Page) {
  await button(page, 'Создать персонажа').click();
  await button(page, 'Случайный герой').click();
  await button(page, 'Личность').click();
  await page.getByRole('dialog', { name: 'Новый герой' }).getByLabel('Имя', { exact: true }).fill('Локальный герой');
  await button(page, 'Итог').click();
  await button(page, 'Создать').click();
  await expect(page.getByLabel('Персонаж игрока')).toContainText('Локальный герой');
}

async function startRoom(page: Page) {
  await network(page).click();
  await button(page, 'Запустить сетевую игру').click();
  const invite = page.getByRole('textbox', { name: 'Ссылка приглашения' });
  await expect(invite).toHaveValue(/join\//);
  const link = await invite.inputValue();
  await page.getByRole('dialog', { name: 'Сетевая игра' }).getByRole('button', { name: 'Закрыть', exact: true }).click();
  return link.split('/').pop()!;
}

async function join(page: Page, code: string) {
  await page.getByLabel('Код комнаты').fill(code);
  await button(page, 'В игру').click();
  await page.getByRole('button', { name: new RegExp('Игрок 1.*' + filledCharacterName) }).click();
  await button(page, 'Войти в игру').click();
  await expect(page.getByLabel('Персонаж игрока')).toContainText(filledCharacterName);
}

for (const keep of [false, true]) test('GM and player through lobby and room closure, keep copy = ' + keep, async ({ browser }) => {
  const relay = await createIsolatedDeterministicP2PRelay(browser, ['lifecycle-gm', 'lifecycle-player']);
  const [gm, player] = relay.clients.map(client => client.page);
  try {
    await gm.goto('/');
    await button(gm, 'Открыть игру').click();
    await leaveGm(gm);
    await expect(gm.getByLabel('Выбор роли')).toBeVisible();
    await loadGame(gm);
    const code = await startRoom(gm);
    await player.goto('/');
    await button(player, 'Игрок').click();
    await button(player, 'Играть без комнаты').click();
    if (keep) await createLocalHero(player);
    const original = player.url();
    await button(player, 'В лобби').click();
    await join(player, code);
    if (keep) {
      // The sheet can already render from the lobby snapshot before the
      // selected actor has replaced the guest identity in this tab.
      const expectAssignedSession = () => expect.poll(() => player.evaluate(() =>
        JSON.parse(sessionStorage.getItem('daggerheart-play') || '{}').p2p
      )).toMatchObject({
        resumeRoomId: code,
        seats: { [code]: 'e2e-seat-1' },
        activeSession: {
          role: 'player', roomId: code, participantId: 'e2e-seat-1', actorIds: ['e2e-character-cadsuane']
        }
      });
      await expectAssignedSession();
      await player.reload();
      await expect(player.getByLabel('Персонаж игрока')).toContainText(filledCharacterName);
      await expectAssignedSession();
    }
    await network(gm).click();
    await button(gm, 'Остановить сетевую игру').click();
    await gm.getByRole('dialog', { name: 'Сетевая игра' }).getByRole('button', { name: 'Закрыть', exact: true }).click();
    const end = player.getByRole('dialog', { name: 'Игра завершена' });
    await expect(end).toContainText(filledCharacterName);
    await expect(end.getByLabel('Сохранить заметки из листа персонажа')).not.toBeChecked();
    if (keep) {
      await button(player, 'Сохранить и открыть копию').click();
      await expect(player).toHaveURL(/#\/local-player\/pc_/);
      await expect(player.getByLabel('Персонаж игрока')).toContainText(filledCharacterName);
      await player.reload();
      await expect(player.getByLabel('Персонаж игрока')).toContainText(filledCharacterName);
      await player.getByLabel('Персонаж игрока').getByRole('button', { name: 'Мои персонажи' }).click();
      await expect(player.getByRole('dialog').getByRole('button', { name: /^Скачать / })).toHaveCount(2);
      const copy = await player.evaluate(() => new Promise<string>((resolve, reject) => {
        const request = indexedDB.open('daggerheart-local-player');
        request.onerror = reject;
        request.onsuccess = () => {
          const db = request.result;
          const row = db.transaction('heroes').objectStore('heroes').get(location.hash.split('/')[2]!);
          row.onsuccess = () => { resolve(JSON.stringify(row.result)); db.close(); };
          row.onerror = reject;
        };
      }));
      expect(copy).toContain(filledCharacterName);
      expect(copy).not.toMatch(/Private room note|e2e-character-|playerSyncRevision|Защитник каравана/);
      await button(player, 'Закрыть библиотеку').click();
      await button(player, 'Редактировать').click();
      await button(player, 'Новый уровень').click();
      await expect(player.getByRole('region', { name: 'Шаг повышения уровня' })).toBeVisible();
      await player.goto(original);
      await expect(player.getByLabel('Персонаж игрока')).toContainText('Локальный герой');
    } else {
      await end.getByRole('button', { name: 'В лобби' }).click();
      await button(player, 'Играть без комнаты').click();
      await createLocalHero(player);
      await expect(player).toHaveURL(/#\/local-player\/pc_/);
      await expect(player.getByLabel('Персонаж игрока')).not.toContainText(filledCharacterName);
    }
    await leaveGm(gm);
    await expect(gm.getByLabel('Выбор роли')).toBeVisible();
    await gm.reload();
    await button(gm, 'Открыть игру').click();
    await expect(button(gm, filledCharacterName).first()).toBeVisible();
  } finally { await relay.close(); }
});

async function storedWorld(page: Page) {
  return page.evaluate(() => new Promise<string>((resolve, reject) => {
    const request = indexedDB.open('daggerheart-play-game');
    request.onerror = reject;
    request.onsuccess = () => {
      const db = request.result;
      const rows = db.transaction('documents').objectStore('documents').getAll();
      rows.onsuccess = () => { resolve(JSON.stringify(rows.result)); db.close(); };
      rows.onerror = reject;
    };
  }));
}

test('a local player round trip leaves the GM documents unchanged in the same profile', async ({ page }) => {
  await page.goto('/');
  await loadGame(page);
  await leaveGm(page);
  await button(page, 'Игрок').click();
  const world = await storedWorld(page);
  expect(world).toContain('Private room note');
  await button(page, 'Играть без комнаты').click();
  await createLocalHero(page);
  await button(page, 'В лобби').click();
  await expect(button(page, 'Играть без комнаты')).toBeVisible();
  expect(await storedWorld(page)).toBe(world);
  await button(page, 'Мастер').click();
  await button(page, 'Открыть игру').click();
  await expect(button(page, filledCharacterName).first()).toBeVisible();
});

test('manual disconnect leaves room open until GM confirms exit', async ({ browser }) => {
  const relay = await createIsolatedDeterministicP2PRelay(browser, ['manual-gm', 'manual-player']);
  const [gm, player] = relay.clients.map(client => client.page);
  try {
    await gm.goto('/');
    await loadGame(gm);
    const code = await startRoom(gm);
    await player.goto('/');
    await button(player, 'Игрок').click();
    await join(player, code);
    await leaveGm(gm);
    await button(gm, 'Остаться').click();
    await player.goto('/#/library/settings/connection');
    await expect(player).toHaveURL(/#\/library\/settings\/connection$/);
    await button(player, 'Отключиться').click();
    await expect(button(player, 'Играть без комнаты')).toBeVisible();
    await expect(player.getByLabel('Код комнаты')).toHaveValue(code);
    await expect(player.getByText('Сохранить и открыть копию')).toHaveCount(0);
    await leaveGm(gm);
    await button(gm, 'Остановить и выйти').click();
    await expect(gm.getByLabel('Выбор роли')).toBeVisible();
  } finally { await relay.close(); }
});

test('closing a room while previewing seats never offers or saves a hero', async ({ browser }) => {
  const relay = await createIsolatedDeterministicP2PRelay(browser, ['preview-gm', 'preview-player']);
  const [gm, player] = relay.clients.map(client => client.page);
  try {
    await gm.goto('/');
    await loadGame(gm);
    const code = await startRoom(gm);
    await player.setViewportSize({ width: 390, height: 844 });
    await player.goto('/#/join/' + code);
    await expect(button(player, 'Войти в игру')).toBeVisible();
    await network(gm).click();
    await button(gm, 'Остановить сетевую игру').click();
    const end = player.getByRole('dialog', { name: 'Игра завершена' });
    await expect(end).toBeVisible();
    await expect(end).not.toContainText(filledCharacterName);
    await expect(button(player, 'Сохранить и открыть копию')).toHaveCount(0);
    await button(player, 'В лобби').click();
    await expect(button(player, 'Играть без комнаты')).toBeVisible();
    expect(await player.evaluate(async () => (await indexedDB.databases()).map(db => db.name)))
      .not.toContain('daggerheart-local-player');
  } finally { await relay.close(); }
});

test('GM workspace keeps the same controls when a guest connects', async ({ browser }) => {
  const relay = await createIsolatedDeterministicP2PRelay(browser, ['parity-gm', 'parity-guest']);
  const [gm, guest] = relay.clients.map(client => client.page);
  const root = gm.locator('.player-view--gm');
  const controls = () => root.locator('button:visible').evaluateAll(buttons =>
    buttons.map(button => (button.ariaLabel || button.textContent?.trim() || button.getAttribute('title') || '')
      .replace(/(Сетевая игра|Соединение): .+$/, '$1')));
  try {
    await gm.goto('/');
    await button(gm, 'Открыть игру').click();
    await expect(root).toBeVisible();
    await expect(network(gm)).toHaveAccessibleName('Сетевая игра: Не подключено');
    const before = await controls();
    const classes = await root.getAttribute('class');
    const code = await startRoom(gm);
    await guest.goto('/#/join/' + code);
    await expect(guest.getByLabel('Лобби игрока')).toBeVisible();
    await expect(network(gm)).toHaveAccessibleName('Сетевая игра: Подключено (1)');
    expect(await root.getAttribute('class')).toBe(classes);
    expect(await controls()).toEqual(before);
    expect(relay.messages.length).toBeGreaterThan(0);
  } finally { await relay.close(); }
});

test('the same local and connected hero have identical mobile sheet text and bounds', async ({ browser, browserName, page: local }) => {
  const relay = await createIsolatedDeterministicP2PRelay(browser, ['sheet-gm', 'sheet-player']);
  const [gm, player] = relay.clients.map(client => client.page);
  const sheet = (page: Page) => page.getByLabel('Персонаж игрока', { exact: true });
  try {
    await gm.goto('/');
    const character = await loadGame(gm);
    const code = await startRoom(gm);
    for (const page of [player, local]) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto('/');
      await button(page, 'Игрок').click();
    }
    await join(player, code);
    await button(local, 'Играть без комнаты').click();
    await button(local, 'Мои персонажи').click();
    await local.getByLabel('Файл персонажа').setInputFiles({
      name: 'sheet.json', mimeType: 'application/json', buffer: Buffer.from(exportHero({ character, access: 'all' }))
    });
    await button(local, 'Открыть лист').click();
    for (const page of [player, local]) {
      await expect(sheet(page)).toContainText(character.name);
      await page.setViewportSize({ width: 390, height: 844 });
      await button(page, 'Лист').click();
      await expect(sheet(page)).toBeVisible();
      await expect(button(page, 'Сцена')).toBeVisible();
    }
    await expect.poll(async () => sheet(local).innerText()).toBe(await sheet(player).innerText());
    const { height, ...bounds } = (await sheet(player).boundingBox())!;

    // WebKit can snap the connected sheet one layout unit below the local one.
    // Keep the origin and width exact and require identical rendered bottom edges.
    await expect(async () => {
      const { height: localHeight, ...localBounds } = (await sheet(local).boundingBox())!;
      expect(localBounds).toEqual(bounds);
      expect(Math.abs(localHeight - height)).toBeLessThanOrEqual(browserName === 'webkit' ? 1 / 64 : 0);
    }).toPass({ timeout: 5000 });
    const edge = (page: Page) => sheet(page).evaluate(el => Math.round(el.getBoundingClientRect().bottom * devicePixelRatio));
    expect(await edge(local)).toBe(await edge(player));
  } finally { await relay.close(); }
});

test('reload waits for the authoritative sheet without offering a new character', async ({ browser }) => {
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  let releaseBroadcasts!: () => void;
  const broadcasts = new Promise<void>(resolve => { releaseBroadcasts = resolve; });
  let restoring = false;
  const relay = await createIsolatedDeterministicP2PRelay(browser, ['restore-gm', 'restore-player'], {
    beforeDelivery: message => {
      if (!restoring) return;
      // A broadcast queued by lobby presence can arrive before the new document
      // connects. Require the rejoined seat to get its own snapshot without it.
      if (message.peerId === 'restore-gm' && message.type === 'envelope' && !message.targetPeerId
        && (message.envelope as { payload?: { kind?: string } }).payload?.kind === 'snapshot') return broadcasts;
      if (message.type === 'join') return gate;
    }
  });
  const [gm, player] = relay.clients.map(client => client.page);
  const assignment = () => player.evaluate(() => {
    const session = JSON.parse(sessionStorage.getItem('daggerheart-play')!).p2p;
    return [session.seats[session.resumeRoomId], session.activeSession.participantId, session.activeSession.actorIds];
  });
  const expected = ['e2e-seat-1', 'e2e-seat-1', ['e2e-character-cadsuane']];
  try {
    await gm.goto('/');
    await loadGame(gm);
    const code = await startRoom(gm);
    await player.goto('/');
    await button(player, 'Игрок').click();
    await join(player, code);
    await expect.poll(assignment).toEqual(expected);
    const beforeReload = relay.messages.length;
    restoring = true;
    await player.reload();
    await expect.poll(() => relay.messages.filter(message =>
      message.peerId === 'restore-player' && message.type === 'join').length).toBe(2);
    const sheet = player.getByLabel('Персонаж игрока');
    await expect(sheet).toBeVisible();
    await expect(sheet).not.toContainText('Персонаж не назначен');
    await expect(button(player, 'Создать персонажа')).toHaveCount(0);
    expect(await assignment()).toEqual(expected);
    resume();
    await expect(sheet).toContainText(filledCharacterName);
    expect(relay.messages.slice(beforeReload)).toContainEqual(expect.objectContaining({
      peerId: 'restore-gm', targetPeerId: 'e2e-seat-1',
      envelope: expect.objectContaining({ payload: expect.objectContaining({ kind: 'snapshot' }) })
    }));
    await expect.poll(assignment).toEqual(expected);
    await expect(sheet.getByRole('button', { name: 'Редактировать' })).toBeVisible();
  } finally {
    resume();
    releaseBroadcasts();
    await relay.close();
  }
});
