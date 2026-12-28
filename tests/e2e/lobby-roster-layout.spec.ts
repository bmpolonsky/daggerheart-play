import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { openGmGame } from './game-route-helpers';
import { openGameLibrary, selectWorkspaceOption } from './tools-helpers';
import { readStoredGameState } from './persistence-helpers';

for (const viewport of [
  { width: 2048, height: 889 },
  { width: 1440, height: 900 },
  { width: 1280, height: 720 },
  { width: 320, height: 568 },
  { width: 1024, height: 640 },
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 568, height: 320 }
]) {
  test(`imported 26-player lobby can scroll and open the game at ${viewport.width}x${viewport.height}`, async ({ page, browserName }, info) => {
    test.setTimeout(60_000);
    await page.setViewportSize(viewport);
    await openGmGame(page);
    const library = await openGameLibrary(page);
    await selectWorkspaceOption(library, 'Разделы библиотеки', 'Настройки');
    await selectWorkspaceOption(library, 'Разделы настроек', 'Миры');
    await library.locator('input[type="file"][accept*=".dhworld"]').setInputFiles(resolve('tests/fixtures/qa-world/synthetic-coverage-world.dhworld'));
    await expect(library.getByText('Мир импортирован: synthetic-coverage-world.dhworld', { exact: true })).toBeVisible();
    await page.goto('/');
    const rows = page.locator('.role-entry__player-row');
    const open = page.getByRole('button', { name: 'Открыть игру', exact: true });
    // World archives carry characters; player seats are session setup.
    for (let index = 0; index < 26; index++) {
      await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    }
    await expect(rows).toHaveCount(26);
    await expect(page.getByText('QA все поддерживаемые подклассы', { exact: true })).toBeVisible();
    const roster = page.getByRole('group', { name: 'Список игроков' });
    const add = page.getByRole('button', { name: 'Добавить', exact: true });
    const change = page.getByRole('button', { name: 'Сменить', exact: true });
    const lastSeat = rows.last();
    await expect(open).toBeInViewport({ ratio: 1 });
    await expect(add).toBeInViewport({ ratio: 1 });
    await expect(change).toBeInViewport({ ratio: 1 });
    const action = await open.boundingBox();
    await add.click();
    await expect(rows).toHaveCount(27);
    await expect(lastSeat).toBeInViewport({ ratio: 1 });
    await lastSeat.getByRole('textbox').fill('Временный игрок');
    await lastSeat.getByRole('combobox').selectOption({ index: 1 });
    await expect(lastSeat.getByRole('combobox')).not.toHaveValue('');
    await lastSeat.getByRole('button', { name: 'Удалить игрока Временный игрок' }).click();
    await expect(rows).toHaveCount(26);
    await rows.first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('lobby-before-scroll.png') });
    const box = (await roster.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 10000);
    await expect(lastSeat).toBeInViewport({ ratio: 1 });
    expect(await roster.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    expect(await roster.evaluate(el => el.scrollWidth)).toBe(await roster.evaluate(el => el.clientWidth));
    expect(await open.boundingBox()).toEqual(action);
    await expect(add).toBeInViewport({ ratio: 1 });
    await expect(change).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => [scrollY, document.documentElement.scrollWidth, document.documentElement.scrollHeight]))
      .toEqual([0, viewport.width, viewport.height]);
    await lastSeat.getByRole('button').focus();
    await page.keyboard.press(browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab');
    await expect(open).toBeFocused();
    await page.screenshot({ path: info.outputPath('lobby-after-scroll.png') });
    await expect.poll(async () => Object.values((await readStoredGameState(page)).sceneTable.participants).filter(seat => seat.role === 'player').length).toBe(26);
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-vtt-root]')).toBeVisible();
    expect(await page.evaluate(() => scrollY)).toBe(0);
    await page.reload();
    await expect(page.locator('[data-vtt-root]')).toBeVisible();
    // Returning and re-entering must keep the selected world and working scroll.
    await page.goto('/');
    await expect(rows).toHaveCount(26);
    await expect(open).toBeInViewport({ ratio: 1 });
    await open.click();
    await expect(page.locator('[data-vtt-root]')).toBeVisible();
  });
}
