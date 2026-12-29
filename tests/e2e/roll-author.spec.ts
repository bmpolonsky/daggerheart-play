import { expect, test } from '@playwright/test';
import { createPopulatedGameDocument, filledCharacterName, importGameDocument } from './filled-game-helpers';
import { createIsolatedDeterministicP2PRelay, openSharedGmGame, openSharedPlayerGame } from './game-route-helpers';

test('GM chat identifies which hero and player rolled', async ({ browser }) => {
  test.setTimeout(90000);
  const relay = await createIsolatedDeterministicP2PRelay(browser, ['roll-gm', 'roll-player']);
  const [gm, player] = relay.clients.map(client => client.page);
  const room = 'ROLL' + Date.now().toString().slice(-6);
  try {
    await openSharedGmGame(gm, room);
    await importGameDocument(gm, createPopulatedGameDocument(), 'roll-author.dhgame');
    await openSharedPlayerGame(player, room);
    await player.getByRole('region',{name:'Выбор игрока'}).getByRole('button',{name:'Игрок 1 '+filledCharacterName}).click();
    await player.getByRole('button',{name:'Открыть панель костей'}).click();
    await player.getByRole('button',{name:'Бросить',exact:true}).click();
    const label=gm.locator('.player-activity-event--roll .feed-roll-author').last();
    await expect(label).toContainText(filledCharacterName,{timeout:15000});
    await expect(label).toContainText('Игрок 1');
  } finally { await relay.close(); }
});
