import { expect, test } from '@playwright/test';
import { createIsolatedDeterministicP2PRelay, installDeterministicP2PTransport, openSharedGmGame } from './game-route-helpers';
import { openGameLibrary } from './tools-helpers';

for (const width of [1440, 390]) {
  test(`received empty player roster is not loading and a new seat appears at ${width}px`, async ({ browser }, info) => {
    test.setTimeout(60_000);
    const relay = await createIsolatedDeterministicP2PRelay(browser, ['empty-roster-gm', 'empty-roster-player'], { viewport: { width, height: 844 } });
    const [gm, player] = relay.clients.map(client => client.page);
    try {
      const roomId = 'ROSTER';
      await openSharedGmGame(gm, roomId);
      await player.goto(`/#/join/${roomId}`);
      const lobby = player.getByLabel('Лобби игрока');
      await expect(lobby.getByText('Данные игры получены.', { exact: true })).toBeVisible({ timeout: 20_000 });
      await expect(lobby.getByText('Места игроков пока не созданы', { exact: true })).toBeVisible();
      await expect(lobby.getByText('Получаем список игроков', { exact: true })).toHaveCount(0);
      await expect(lobby.getByRole('button', { name: 'Войти в игру', exact: true })).toHaveCount(0);
      // The decorative scene is intentionally scaled beyond the clipped lobby. Check the actual roster content.
      expect(await lobby.getByLabel('Игроки комнаты').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      await player.screenshot({ path: info.outputPath('empty-roster.png') });
      const library = await openGameLibrary(gm);
      await library.getByRole('button', { name: 'Настройки', exact: true }).click();
      await library.getByLabel('Разделы настроек').getByRole('button', { name: 'Игроки', exact: true }).click();
      await library.getByRole('button', { name: 'Добавить игрока', exact: true }).click();
      await expect(lobby.getByRole('button', { name: /Игрок 1.*Персонаж не назначен/ })).toBeVisible();
      await expect(lobby.getByText('Места игроков пока не созданы', { exact: true })).toHaveCount(0);
      await lobby.getByRole('button', { name: 'Войти в игру', exact: true }).click();
      await expect(player.locator('[data-vtt-root]')).toBeVisible();
    } finally { await relay.close(); }
  });
}

test('manual join rejects invalid codes and normalizes a valid code', async ({ page }) => {
  await installDeterministicP2PTransport(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Игрок', exact: true }).click();
  const field = page.getByLabel('Код комнаты');
  const join = page.getByRole('button', { name: 'В игру', exact: true });
  await field.fill('7K2Q');
  await join.click();
  await expect(page.getByText('Введите 6 символов — латинские буквы или цифры.')).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('e2e-p2p-connected-room'))).toBeNull();
  await field.fill(' 7k2qab ');
  await join.click();
  await expect(page).toHaveURL(/#\/join\/7K2QAB$/);
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('e2e-p2p-connected-room'))).toBe('7K2QAB');
});

test('before a snapshot the player lobby remains waiting rather than claiming an empty roster', async ({ page }) => {
  await installDeterministicP2PTransport(page);
  await page.goto('/#/join/WAIT01');
  const lobby = page.getByLabel('Лобби игрока');
  await expect(lobby.getByText('Получаем список игроков', { exact: true })).toBeVisible();
  await expect(lobby.getByText('Места игроков пока не созданы', { exact: true })).toHaveCount(0);
  await expect(lobby.getByText('Данные игры получены.', { exact: true })).toHaveCount(0);
  await expect(lobby.getByText('Подключение установлено, но данные игры ещё не получены. Попросите мастера проверить сетевую игру.', { exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(lobby.getByText('Получаем список игроков', { exact: true })).toBeVisible();
  await expect(lobby.getByRole('button', { name: 'Войти в игру', exact: true })).toHaveCount(0);
});

test('long player roster scrolls between the header and enter action', async ({ browser, browserName }, info) => {
  test.setTimeout(60000);
  const relay = await createIsolatedDeterministicP2PRelay(browser, ['roster-gm', 'roster-player']);
  const [gm, player] = relay.clients.map(client => client.page);
  try {
    await openSharedGmGame(gm, 'ROSTER');
    const library = await openGameLibrary(gm);
    await library.getByRole('button', { name: 'Настройки', exact: true }).click();
    await library.getByLabel('Разделы настроек').getByRole('button', { name: 'Игроки', exact: true }).click();
    const add = library.getByRole('button', { name: 'Добавить игрока', exact: true });
    for (let i = 0; i < 28; i++) await add.click();
    await player.goto('/#/join/ROSTER');
    const panel = player.getByLabel('Игроки комнаты');
    const seats = panel.getByRole('button', { name: /Персонаж не назначен/ });
    const enter = panel.getByRole('button', { name: 'Войти в игру' });
    const diagnostics = player.getByRole('button', { name: /Открыть диагностику соединения/ });
    await expect(seats).toHaveCount(28, { timeout: 15000 });
    await expect(panel.getByRole('status')).toHaveText('Данные игры получены.');
    await diagnostics.focus();
    await player.keyboard.press('Enter');
    const dialog = player.getByRole('dialog', { name: 'Диагностика соединения' });
    await expect(dialog.getByRole('button', { name: 'Закрыть', exact: true })).toBeFocused();
    await player.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(diagnostics).toBeFocused();
    const list = panel.locator('.player-join-lobby__seat-list');
    for (const [width, height] of [[320, 568], [390, 844], [844, 390], [1440, 900]]) {
      await player.setViewportSize({ width, height });
      await seats.first().scrollIntoViewIfNeeded();
      await expect(seats.first()).toBeInViewport();
      await expect(enter).toBeInViewport({ ratio: 1 });
      await expect(diagnostics).toBeInViewport({ ratio: 1 });
      const box = (await list.boundingBox())!;
      const trigger = (await diagnostics.boundingBox())!;
      const action = (await enter.boundingBox())!;
      expect(trigger.y + trigger.height).toBeLessThanOrEqual(box.y);
      expect(box.y + box.height).toBeLessThanOrEqual(action.y);
      await player.mouse.move(0, 0);
      await player.screenshot({ path: info.outputPath('roster-' + width + '.png'), animations: 'disabled' });
      await player.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await player.mouse.wheel(0, 5000);
      await expect(seats.last()).toBeInViewport({ ratio: 1 });
      expect(await list.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
      expect(await enter.boundingBox()).toEqual(action);
      expect(await player.evaluate(() => [scrollY, document.documentElement.scrollHeight,
        document.documentElement.scrollWidth])).toEqual([0, height, width]);
    }
    await seats.last().press('Space');
    await expect(seats.last()).toHaveAttribute('aria-pressed', 'true');
    // macOS WebKit uses Option+Tab to include buttons in keyboard navigation.
    await player.keyboard.press(browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab');
    await expect(enter).toBeFocused();
    await player.keyboard.press('Enter');
    await expect(player.locator('[data-vtt-root]')).toBeVisible();
  } finally { await relay.close(); }
});
