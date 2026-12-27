import { probeRoomstep } from './roomstep-probe';
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { createPopulatedGameDocument, filledCharacterName, importGameDocument } from './filled-game-helpers';
import { openSharedGmGame, openSharedPlayerGame } from './game-route-helpers';
import { openGameLibrary } from './tools-helpers';

async function closeLibrary(page: Page): Promise<void> {
  const library = page.getByRole('dialog', { name: 'Библиотека игры' });
  if (await library.isVisible()) await library.getByRole('button', { name: 'Закрыть библиотеку' }).click();
}
async function joinSeat(page: Page, roomId: string): Promise<void> {
  await openSharedPlayerGame(page, roomId);
  const picker = page.getByRole('region', { name: 'Выбор игрока' });
  await expect(picker).toBeVisible({ timeout: 30_000 });
  const assignedSeat = picker.getByRole('button', { name: `Игрок 1 ${filledCharacterName}` });
  await expect(assignedSeat).toBeVisible({ timeout: 30_000 });
  await assignedSeat.click();
  await expect(page.getByLabel('Персонаж игрока')).toContainText(filledCharacterName, { timeout: 30_000 });
}
async function connectionId(page: Page): Promise<string> {
  const library = await openGameLibrary(page);
  await library.getByLabel('Разделы библиотеки').getByRole('button', { name: 'Настройки', exact: true }).click();
  await library.getByLabel('Разделы настроек').getByRole('button', { name: 'Диагностика', exact: true }).click();
  const technical = library.locator('details').filter({ has: page.locator('summary', { hasText: 'Технические данные' }) });
  if (!await technical.getByLabel('ID подключения', { exact: true }).isVisible()) await technical.locator(':scope > summary').click();
  const id = (await technical.getByLabel('ID подключения', { exact: true }).innerText()).trim();
  await closeLibrary(page);
  return id;
}
async function openGmSheet(gm: Page): Promise<void> {
  await closeLibrary(gm);
  await gm.getByRole('button', { name: filledCharacterName, exact: true }).first().click();
  await expect(gm.getByLabel('Персонаж игрока')).toContainText(filledCharacterName);
}
async function markWounds(player: Page, gm: Page, marked: number): Promise<void> {
  const playerWounds = player.getByLabel('Персонаж игрока').getByRole('group', { name: 'Раны', exact: true });
  await playerWounds.getByRole('button', { name: `Раны ${marked} из 5`, exact: true }).click();
  await expect(playerWounds.getByRole('button', { name: `Раны ${marked} из 5`, exact: true })).toHaveAttribute('aria-pressed', 'true');
  const gmWounds = gm.getByLabel('Персонаж игрока').getByRole('group', { name: 'Раны', exact: true });
  await expect(gmWounds.getByRole('button', { name: `Раны ${marked} из 5`, exact: true })).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 });
  await expect(player.getByLabel('Синхронизация персонажа').getByRole('status')).toContainText('Подтверждено мастером', { timeout: 30_000 });
}

// Keep room credentials and player state out of test artifacts.
test.use({ trace: 'off', video: 'off' });
test(`@live-roomstep: initial roster and wound ACK; trusted-room player/GM reload and concurrent devices`, async ({ browser, browserName }, testInfo) => {
  test.skip(process.env.RUN_ROOMSTEP_E2E !== '1', 'Requires the local Roomstep test build.');
  test.skip(browserName !== 'chromium' && !process.env.ROOMSTEP_QA_PORT, 'Run Roomstep acceptance once in Chromium.');
  test.setTimeout(210_000);
  const contexts = await Promise.all([0, 1, 2].map(() => browser.newContext()));
  for (const context of contexts) await context.route('**/*', route =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  const gm = await contexts[0].newPage();
  const player = await contexts[1].newPage();
  const phone = await contexts[2].newPage();
  const evidence = { transport: 'roomstep', applicationTransportHook: false, firstRosterBeforeGmReload: false,
    distinctPeerIdentities: false, initialWoundAck: false, typedExtraDiceRoundtrip: false, playerReloadWoundAck: false, gmReloadWoundAck: false,
    secondDeviceWoundAck: false, firstDeviceAfterSecondAck: false, backgroundReturnAck: false };
  const roomId = randomBytes(4).toString('hex').slice(0, 6).toUpperCase();
  try {
    await openSharedGmGame(gm, roomId);
    const gameDocument = createPopulatedGameDocument();
    gameDocument.files['data/game.json'].autoApplyRollConsequences = false;
    await importGameDocument(gm, gameDocument, 'synthetic-roomstep-acceptance.dhgame');
    await joinSeat(player, roomId);
    for (const page of [gm, player]) {
      expect(await page.evaluate(() => typeof (window as any).__DAGGERHEART_E2E_P2P_TRANSPORT_FACTORY__ === 'undefined')).toBe(true);
    }
    // This roster/character originates in the first authoritative snapshot;
    // there has been no reload of the GM or player since room creation.
    evidence.firstRosterBeforeGmReload = true;
    const gmId = await connectionId(gm);
    const playerId = await connectionId(player);
    evidence.distinctPeerIdentities = gmId.length > 0 && playerId.length > 0 && gmId !== 'нет' && playerId !== 'нет' && gmId !== playerId;
    expect(evidence.distinctPeerIdentities).toBe(true);
    await openGmSheet(gm);
    await markWounds(player, gm, 2);
    evidence.initialWoundAck = true;
    await player.getByRole('button', { name: 'Открыть панель костей', exact: true }).click();
    const tray = player.getByRole('region', { name: 'Подготовка броска', exact: true });
    await expect(tray.getByRole('button', { name: 'Убрать кость Надежды', exact: true })).toBeVisible();
    await tray.getByRole('button', { name: 'Опыт', exact: true }).click();
    await tray.getByRole('checkbox').first().check();
    await tray.getByRole('button', { name: 'Добавить d6', exact: true }).click();
    await expect(tray.getByRole('button', { name: 'Бросить', exact: true })).toBeEnabled({ timeout: 20_000 });
    await tray.getByRole('button', { name: 'Бросить', exact: true }).click();
    const gmChat = gm.getByRole('button', { name: /^Открыть чат/ });
    if (await gmChat.count()) await gmChat.click();
    await expect(gm.locator('.player-activity-event--roll')).toHaveCount(1, { timeout: 30_000 });
    await expect(gm.locator('.player-activity-event--roll .feed-die-chip')).toHaveCount(3);
    await expect(player.getByLabel('Персонаж игрока').getByRole('group', { name: 'Надежда', exact: true }).locator('[aria-pressed="true"]')).toHaveCount(1);
    evidence.typedExtraDiceRoundtrip = true;
    // Keep GM running: a player reload must not require a compensating GM
    // reload to make the next character change authoritative.
    await player.reload();
    await expect(player.getByLabel('Персонаж игрока')).toContainText(filledCharacterName, { timeout: 30_000 });
    await markWounds(player, gm, 3);
    evidence.playerReloadWoundAck = true;
    await gm.reload();
    await expect(gm.locator('[data-vtt-root]')).toBeVisible({ timeout: 30_000 });
    await openGmSheet(gm);
    await markWounds(player, gm, 4);
    evidence.gmReloadWoundAck = true;
    // A second device may select the same seat. It does not evict the first;
    // state conflicts retain the existing receipt/NACK path.
    await joinSeat(phone, roomId);
    const phoneId = await connectionId(phone);
    const reconnectedPlayerId = await connectionId(player);
    expect(phoneId.length > 0 && phoneId !== 'нет' && phoneId !== reconnectedPlayerId && phoneId !== gmId).toBe(true);
    await markWounds(phone, gm, 5);
    evidence.secondDeviceWoundAck = true;
    await expect(player.getByLabel('Персонаж игрока').getByRole('button', { name: 'Раны 5 из 5', exact: true })).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 });
    await markWounds(player, gm, 2);
    evidence.firstDeviceAfterSecondAck = true;
    // Browser visibility lifecycle only; this does not emulate an OS suspending
    // a physical phone or prove background timers continue while suspended.
    await player.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('online'));
    });
    await markWounds(player, gm, 3);
    evidence.backgroundReturnAck = true;
  } finally {
    const evidencePath = testInfo.outputPath('roomstep-safe-evidence.json');
    await writeFile(evidencePath, JSON.stringify(evidence, null, 2));
    await testInfo.attach('roomstep-safe-evidence', { contentType: 'application/json', path: evidencePath });
    await Promise.all(contexts.map(context => context.close()));
  }
});

test('@live-roomstep shares the assigned editor image once and keeps unassigned files local', async ({ browser }) => {
  test.skip(process.env.RUN_ROOMSTEP_E2E !== '1', 'Local Roomstep relay only');
  test.setTimeout(70000);
  const contexts = await Promise.all([0, 1].map(() => browser.newContext({ viewport: { width: 1440, height: 900 } })));
  let uploads = 0;
  for (const context of contexts) await context.route('**/*', route => {
    const request = route.request();
    if (new URL(request.url()).hostname !== '127.0.0.1') return route.abort();
    return route.continue();
  });
  for (const context of contexts) await probeRoomstep(context, body => {
    if (body.action === 'upload') uploads++;
  });
  const [gm, guest] = await Promise.all(contexts.map(context => context.newPage()));
  const room = randomBytes(3).toString('hex').toUpperCase();
  try {
    await openSharedGmGame(gm, room);
    await importGameDocument(gm, createPopulatedGameDocument(), 'editor-room.dhgame');
    await joinSeat(guest, room);
    const library = await openGameLibrary(gm);
    await library.getByLabel('Разделы библиотеки').getByRole('button', { name: 'Настройки', exact: true }).click();
    await library.getByLabel('Разделы настроек').getByRole('button', { name: 'Эксперименты', exact: true }).click();
    await library.getByRole('checkbox', { name: 'Генератор изображений', exact: true }).check();
    await closeLibrary(gm);
    await gm.getByLabel('Чат игры').getByRole('button', { name: 'Ещё', exact: true }).click();
    await gm.getByRole('menuitem', { name: 'Генератор изображений', exact: true }).click();
    const editor = gm.getByRole('dialog', { name: 'Генератор изображений' });
    await editor.getByLabel('Описание', { exact: true }).fill('Черновик только мастера');
    const png = await gm.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 720;
      canvas.height = 480;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#295441';
      context.fillRect(0, 0, 720, 480);
      return canvas.toDataURL().split(',')[1];
    });
    await editor.locator('input[type=file][multiple]').setInputFiles({
      name: 'editor-test.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64')
    });
    await editor.getByRole('button', { name: 'Сохранить в файлы мира' }).click();
    await expect(editor.getByText('Изображение сохранено в файлах мира.')).toBeVisible();
    expect(uploads).toBe(0);
    await editor.getByLabel('Поместить на сцену').selectOption({ label: 'Сцена боя' });
    await editor.getByRole('button', { name: 'Назначить фоном' }).click();
    await gm.getByRole('dialog', { name: 'Заменить фон сцены?' }).getByRole('button', { name: 'Заменить', exact: true }).click();
    await expect(editor.getByText('Изображение сохранено и назначено сцене.')).toBeVisible();
    const background = guest.locator('.player-scene-stage__background');
    await expect(background).toHaveCSS('background-image', /blob:/, { timeout: 15000 });
    expect(uploads).toBe(1);
    await editor.getByRole('button', { name: 'Закрыть генератор' }).click();
    await expect(editor).toHaveCount(0);
    await guest.reload();
    await expect(background).toHaveCSS('background-image', /blob:/, { timeout: 15000 });
    expect(uploads).toBe(1);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});

test('Roomstep restores a pending edit after exchange outage and preserves it across both reloads', async ({browser}) => {
  test.skip(!process.env.ROOMSTEP_QA_PORT, 'Only via local QA runner');
  test.setTimeout(110000);
  const contexts = await Promise.all([0,1].map(() => browser.newContext({viewport:{width:1560,height:960}})));
  let blocked = 0;
  let offline = false;
  try {
    for (const c of contexts)
      await c.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    await probeRoomstep(contexts[1], body => {
      if (offline && body.action === 'exchange') { blocked++; return false; }
    });
    const [gm, p] = await Promise.all(contexts.map(c => c.newPage()));
    const room = randomBytes(3).toString('hex').toUpperCase();
    await openSharedGmGame(gm,room);
    await importGameDocument(gm,createPopulatedGameDocument(),'synthetic-edit.dhgame');
    await joinSeat(p,room);
    await openGmSheet(gm);
    await markWounds(p,gm,2);
    const wound = (page: Page, n: number) => page.getByLabel('Персонаж игрока')
      .getByRole('group',{name:'Раны',exact:true}).getByRole('button',{name:'Раны '+n+' из 5',exact:true});
    offline = true;
    await wound(p,4).click();
    await expect(wound(p,4)).toHaveAttribute('aria-pressed','true');
    await expect.poll(() => blocked,{timeout:15000}).toBeGreaterThanOrEqual(3);
    await expect(wound(gm,4)).toHaveAttribute('aria-pressed','false');
    const start = Date.now();
    offline = false;
    await expect(wound(gm,4)).toHaveAttribute('aria-pressed','true',{timeout:30000});
    await expect(p.getByLabel('Синхронизация персонажа').getByRole('status'))
      .toContainText('Подтверждено мастером',{timeout:30000});
    console.log('EDIT',JSON.stringify({blocked,ackMs:Date.now()-start}));
    await p.reload();
    await expect(wound(p,4)).toHaveAttribute('aria-pressed','true',{timeout:20000});
    await gm.reload();
    await expect(gm.locator('[data-vtt-root]')).toBeVisible({timeout:20000});
    await openGmSheet(gm);
    await expect(wound(gm,4)).toHaveAttribute('aria-pressed','true',{timeout:20000});
    await markWounds(p,gm,5);
  } finally {
    await Promise.all(contexts.map(c => c.close()));
  }
});
