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
  if (!await technical.getByLabel('ID подключения', { exact: true }).isVisible()) await technical.locator('summary').click();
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

// No trace: signaling frames may contain SDP. Attach safe numeric aggregates only.
test.use({ trace: 'off', video: 'off' });
test(`@live-roomstep: initial roster and wound ACK; trusted-room player/GM reload and concurrent devices`, async ({ browser, browserName }, testInfo) => {
  test.skip(process.env.RUN_ROOMSTEP_E2E !== '1', 'Requires the local Roomstep test build.');
  test.skip(browserName !== 'chromium', 'Run Roomstep acceptance once in Chromium.');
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
