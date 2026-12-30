import { expect, test } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { createAdversary } from '../../src/domain/rules/factories';
import { createPopulatedGameDocument, filledCharacterName, importGameDocument } from './filled-game-helpers';
import { openSharedGmGame, openSharedPlayerGame } from './game-route-helpers';

test('GM can show or hide the exact prepared NPC from its sheet and return to scene tabs', async ({ browser }, testInfo) => {
  test.skip(process.env.RUN_ROOMSTEP_E2E !== '1', 'Requires local Roomstep');
  test.setTimeout(100000);
  const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
  for (const context of contexts) await context.route('**/*', route =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  const [gm, player] = await Promise.all(contexts.map(context => context.newPage()));
  const roomId = randomBytes(4).toString('hex').slice(0, 6).toUpperCase();
  const baseName = 'Лесной дозорный';
  const secondName = `${baseName} 2`;
  try {
    await gm.setViewportSize({ width: 1440, height: 900 });
    await player.setViewportSize({ width: 1440, height: 900 });
    const fixture = createPopulatedGameDocument();
    const encounter = fixture.files['data/encounter.json'];
    const template = createAdversary({ id: 'qa-social-template', name: baseName, type: 'Social' });
    encounter.adversaries[template.id] = template;
    encounter.order.push(template.id);
    const table = fixture.files['data/scene-table.json'];
    const gmOnly = table.scenes[table.activeSceneId].tokens.find(token => token.actor.id === 'e2e-adversary-ooze')!;
    gmOnly.ownership.visibility = 'gm';
    await openSharedGmGame(gm, roomId);
    await importGameDocument(gm, fixture, 'visibility-sheet.dhworld');
    await openSharedPlayerGame(player, roomId);
    await player.getByRole('region', {name:'Выбор игрока'}).getByRole('button', {name:`Игрок 1 ${filledCharacterName}`}).click({ timeout:30000 });
    await expect(player.getByLabel('Персонаж игрока')).toContainText(filledCharacterName, {timeout:30000});
    for (const page of [gm, player]) expect(await page.evaluate(() => typeof (window as any).__DAGGERHEART_E2E_P2P_TRANSPORT_FACTORY__ === 'undefined')).toBe(true);
    const gmBoard = gm.getByLabel('Игровая сцена', {exact:true});
    const playerBoard = player.getByLabel('Игровая сцена', {exact:true});
    const nav = gm.getByRole('group', {name:'Контекст мастера'});
    const sheet = gm.getByLabel('Противник мастера', {exact:true});
    const token = (name: string) => gmBoard.getByRole('button', { name, exact:true });
    const playerToken = (name: string) => playerBoard.getByRole('button', { name, exact:true });
    const show = (name: string) => sheet.getByRole('button', { name:`Показать ${name} игрокам`, exact:true });
    const hide = (name: string) => sheet.getByRole('button', { name:`Скрыть ${name} от игроков`, exact:true });
    const prepared = gm.getByLabel('Подготовлено', {exact:true}).filter({has: gm.getByLabel('Поиск подготовленных ресурсов')});
    await nav.getByRole('button', {name:'Подготовлено'}).click();
    await prepared.getByRole('button', {name:`Добавить ${baseName} на сцену`}).click();
    await prepared.getByRole('button', {name:`Добавить ${baseName} на сцену`}).click();
    await expect(token(baseName)).toHaveClass(/dh-is-hidden/);
    await expect(token(secondName)).toHaveClass(/dh-is-hidden/);
    await expect(playerToken(baseName)).toHaveCount(0);
    await expect(playerToken(secondName)).toHaveCount(0);

    await token(baseName).click();
    await expect(sheet).toContainText(baseName);
    await expect(show(baseName)).toBeVisible();
    await expect(show(baseName)).toHaveText('Скрыт');
    await gm.screenshot({path:testInfo.outputPath('npc-hidden-sheet.png')});
    await show(baseName).focus();
    await show(baseName).press('Enter');
    await expect(hide(baseName)).toBeFocused();
    await expect(playerToken(baseName)).toBeVisible({timeout:20000});
    await expect(playerToken(secondName)).toHaveCount(0);
    await expect(player.locator('.player-character-panel__hero-action')).toHaveCount(0);
    await gm.screenshot({path:testInfo.outputPath('npc-visible-sheet.png')});

    // Reopening the same token while sitting in Participants must really return to its sheet.
    await nav.getByRole('button', {name:'Участники'}).click();
    const roster = gm.getByLabel('Участники сцены').filter({hasText:baseName});
    await expect(roster.getByRole('button', {name:`Скрыть ${baseName} от игроков`})).toBeVisible();
    await token(baseName).focus();
    await token(baseName).press('Enter');
    await expect(hide(baseName)).toBeVisible();
    await nav.getByRole('button', {name:'Подготовлено'}).click();
    await expect(prepared).toBeVisible();
    await nav.getByRole('button', {name:`Лист: ${baseName}`}).click();
    await expect(hide(baseName)).toBeVisible();
    await hide(baseName).click();
    await expect(playerToken(baseName)).toHaveCount(0, {timeout:20000});
    await token(secondName).focus();
    await token(secondName).press('Enter');
    await expect(show(secondName)).toBeVisible();
    await show(secondName).click();
    await expect(playerToken(secondName)).toBeVisible({timeout:20000});
    await expect(playerToken(baseName)).toHaveCount(0);

    // The prepared template is not a token, so its read-only sheet cannot reveal instances.
    await nav.getByRole('button', {name:'Подготовлено'}).click();
    await prepared.getByRole('button', {name:baseName, exact:true}).click();
    await expect(sheet.getByText('Подготовленный шаблон')).toBeVisible();
    await expect(sheet.locator('.player-character-panel__hero-action')).toHaveCount(0);
    await expect(playerToken(secondName)).toBeVisible();

    // A GM-only token has an independent visibility restriction; explicit reveal clears both.
    await expect(playerToken('Алая Слизь')).toHaveCount(0);
    await token('Алая Слизь').focus();
    await token('Алая Слизь').press('Enter');
    await expect(show('Алая Слизь')).toHaveText('Только мастеру');
    await show('Алая Слизь').click();
    await expect(playerToken('Алая Слизь')).toBeVisible({timeout:20000});
    await expect(token('Алая Слизь')).not.toHaveClass(/dh-is-gm-only/);
    await hide('Алая Слизь').click();
    await expect(playerToken('Алая Слизь')).toHaveCount(0, {timeout:20000});
  } finally { await Promise.all(contexts.map(context => context.close())); }
});
