import { expect, test } from '@playwright/test';
import { createPopulatedGameDocument, filledCharacterName, importGameDocument } from './filled-game-helpers';
import { createIsolatedDeterministicP2PRelay, openSharedGmGame, openSharedPlayerGame } from './game-route-helpers';
import { openGameLibrary, selectWorkspaceOption } from './tools-helpers';

for (const width of [1440, 400]) {
  test(`character sync notices disappear from the table while journals remain in diagnostics (${width}px)`, async ({ browser }) => {
    test.setTimeout(90_000);
    const relay = await createIsolatedDeterministicP2PRelay(browser, ['sync-gm', 'sync-player']);
    const [gm, player] = relay.clients.map(client => client.page);
    const room = 'SYNC' + Date.now().toString().slice(-6);
    try {
      await openSharedGmGame(gm, room);
      await importGameDocument(gm, createPopulatedGameDocument(), 'sync-notices.dhgame');
      await player.setViewportSize({ width, height: 900 });
      await openSharedPlayerGame(player, room);
      const picker = player.getByRole('region', { name: 'Выбор игрока' });
      await expect(picker).toBeVisible();
      await picker.getByRole('button', { name: `Игрок 1 ${filledCharacterName}` }).click();
      if (width < 768) await player.getByLabel('Слой интерфейса').getByRole('button', { name: 'Лист', exact: true }).click();
      const sheet = player.getByLabel('Персонаж игрока');
      await expect(sheet).toContainText(filledCharacterName);
      const sync = player.getByLabel('Синхронизация персонажа', { exact: true });
      await sheet.getByRole('button', { name: 'Раны 2 из 5', exact: true }).click();
      await expect(sync.getByRole('status')).toContainText('Подтверждено мастером', { timeout: 15_000 });
      await expect(gm.getByLabel('Синхронизация персонажа', { exact: true })).toHaveCount(0);
      await expect(player.getByText('Журнал синхронизации')).toHaveCount(0);
      await expect(sync).toHaveCount(0, { timeout: 5000 });

      await sheet.getByRole('button', { name: 'Раны 3 из 5', exact: true }).click();
      await expect(sync.getByRole('status')).toContainText('Подтверждено мастером', { timeout: 15_000 });
      await sync.getByRole('button', { name: 'Закрыть уведомление синхронизации' }).click();
      await expect(sync).toHaveCount(0);

      for (const page of [gm, player]) {
        const library = await openGameLibrary(page);
        await selectWorkspaceOption(library, 'Разделы библиотеки', 'Настройки');
        await selectWorkspaceOption(library, 'Разделы настроек', 'Диагностика');
        const journal = library.locator('details').filter({ has: page.locator('summary', { hasText: 'Журнал синхронизации' }) });
        await expect(journal).toBeVisible();
        await journal.locator(':scope > summary').click();
        await expect(journal).toContainText(filledCharacterName);
        await expect(journal).toContainText('Подтверждено мастером');
        await library.getByRole('button', { name: 'Закрыть библиотеку' }).click();
        await expect(page.getByText('Журнал синхронизации')).toHaveCount(0);
      }
    } finally {
      await relay.close();
    }
  });
}
