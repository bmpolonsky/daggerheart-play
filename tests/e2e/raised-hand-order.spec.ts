import { expect, test } from '@playwright/test';
import { createPopulatedGameDocument, filledCharacterName, importGameDocument } from './filled-game-helpers';
import { createIsolatedDeterministicP2PRelay, openSharedGmGame, openSharedPlayerGame } from './game-route-helpers';

test('GM sees raised hands in queue order and granting a turn removes the first request', async ({ browser }) => {
  test.setTimeout(90000);
  const relay = await createIsolatedDeterministicP2PRelay(browser, ['hands-gm', 'hands-player-1', 'hands-player-2']);
  const [gm, first, second] = relay.clients.map(client => client.page);
  const room = 'HAND' + Date.now().toString().slice(-6);
  try {
    await openSharedGmGame(gm, room);
    await importGameDocument(gm, createPopulatedGameDocument(), 'raised-hands.dhgame');
    await openSharedPlayerGame(first, room);
    await first.getByRole('region', { name: 'Выбор игрока' }).getByRole('button', { name: `Игрок 1 ${filledCharacterName}` }).click();
    await openSharedPlayerGame(second, room);
    await second.getByRole('region', { name: 'Выбор игрока' }).getByRole('button', { name: 'Игрок 2 Ран' }).click();
    const players = gm.getByLabel('Инструменты сцены').getByLabel('Игроки');
    const raised = players.locator('[data-focused-player="true"]');
    const grant = (name: string) => players.getByRole('button', { name: `Дать активацию ${name}` });

    await second.getByRole('button', { name: 'Поднять руку' }).click();
    await expect(grant('Игрок 2')).toBeVisible();
    await first.getByRole('button', { name: 'Поднять руку' }).click();
    await expect(raised).toHaveCount(2);
    await expect(raised.nth(0)).toContainText('Игрок 2');
    await expect(raised.nth(1)).toContainText('Игрок 1');

    await grant('Игрок 2').click();
    await expect(raised).toHaveCount(1);
    await expect(raised.first()).toContainText('Игрок 1');
    await second.getByRole('button', { name: 'Поднять руку' }).click();
    await expect(raised).toHaveCount(2);
    await expect(raised.nth(0)).toContainText('Игрок 1');
    await expect(raised.nth(1)).toContainText('Игрок 2');
  } finally {
    await relay.close();
  }
});
