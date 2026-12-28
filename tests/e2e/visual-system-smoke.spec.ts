import { expect, test, type Locator, type Page } from '@playwright/test';
import { openGmGame, openPlayerGame } from './game-route-helpers';
import { expectInsideViewport, expectNoOverlap, rect } from './layout-helpers';
import { openGameLibrary } from './tools-helpers';

async function expectNoHorizontalOverflow(page: Page, width: number): Promise<void> {
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', width);
}

async function expectStableButton(locator: Locator): Promise<void> {
  await expect(locator).toBeVisible();
  const styles = await locator.evaluate((element) => {
    const computed = window.getComputedStyle(element);
    return {
      borderRadius: Number.parseFloat(computed.borderRadius),
      minHeight: Number.parseFloat(computed.minHeight),
      height: element.getBoundingClientRect().height
    };
  });
  expect(styles.borderRadius).toBeGreaterThanOrEqual(8);
  expect(Math.max(styles.minHeight || 0, styles.height)).toBeGreaterThanOrEqual(32);
}

test.describe('dark glass visual system smoke', () => {
  test('lobby desktop and mobile keep glass cards inside viewport', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    const lobby = page.locator('.role-entry');
    const gmCard = page.locator('.role-entry__gm-card');
    const joinCard = page.locator('.role-entry__join-card');

    await expect(lobby).toBeVisible();
    await expectInsideViewport(page, gmCard);
    await expectStableButton(gmCard.getByRole('button', { name: 'Открыть игру' }));
    await expectNoHorizontalOverflow(page, 1440);

    const roleTabs = page.getByLabel('Роль');
    await roleTabs.getByRole('button', { name: 'Игрок' }).click();
    await expectInsideViewport(page, joinCard);
    await page.reload();
    await expect(joinCard).toBeVisible();
    await roleTabs.getByRole('button', { name: 'Мастер' }).click();

    await page.setViewportSize({ width: 390, height: 844 });
    await expectInsideViewport(page, page.locator('.role-entry__gm-card'));
    await expectNoHorizontalOverflow(page, 390);
  });

  test('GM VTT, tools modal, and character builder use stable glass surfaces', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openGmGame(page);

    const feed = page.getByLabel('Чат игры');
    const scene = page.getByLabel('Игровая сцена');
    const sheet = page.getByLabel('Инструменты сцены');

    await expectInsideViewport(page, feed);
    await expectInsideViewport(page, scene);
    await expectInsideViewport(page, sheet);
    await expectStableButton(page.getByRole('button', { name: 'Справочник', exact: true }));

    await openGameLibrary(page);
    const modal = page.getByRole('dialog', { name: 'Библиотека игры' });
    await expect(modal).toBeVisible();
    await expectInsideViewport(page, modal);
    await modal.getByLabel('Разделы библиотеки').getByRole('button', { name: 'Персонажи' }).click();
    const createHeroButton = modal.getByRole('button', { name: 'Создать героя' }).first();
    await expectStableButton(createHeroButton);
    await createHeroButton.click();

    const builder = page.getByRole('dialog', { name: 'Новый герой' });
    await expect(builder).toBeVisible();
    await expectInsideViewport(page, builder);
    // The shared table theme uses the neutral --dh-paper-100 token.
    await expect(builder.getByLabel('Сводка героя')).toHaveCSS('color', 'rgb(246, 245, 242)');
    await expectNoHorizontalOverflow(page, 1440);
  });

  test('GM tools modal keeps wide tablet layout from overlapping content', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 1200 });
    await openGmGame(page);

    await openGameLibrary(page);
    const modal = page.getByRole('dialog', { name: 'Библиотека игры' });
    const nav = modal.getByRole('group', { name: 'Разделы библиотеки', exact: true });
    const body = modal.getByLabel('Содержимое библиотеки');

    await expect(modal).toBeVisible();
    await expectInsideViewport(page, modal);
    await expect(nav).toBeVisible();
    await expectInsideViewport(page, body);
    await expectNoOverlap(nav, body, 2);
    expect((await rect(nav)).height).toBeGreaterThanOrEqual(36);
    expect((await rect(nav.getByRole('button', { name: 'Сцены' }))).height).toBeGreaterThanOrEqual(30);
    await expectNoHorizontalOverflow(page, 1024);
  });

  test('player mobile layers keep document width stable', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openPlayerGame(page);

    const tabs = page.getByLabel('Слой интерфейса');
    await expectInsideViewport(page, tabs);
    await tabs.getByRole('button', { name: 'Чат' }).click();
    await expectInsideViewport(page, page.getByLabel('Чат игры'));
    await tabs.getByRole('button', { name: 'Лист' }).click();
    await expectInsideViewport(page, page.getByLabel('Персонаж игрока'));
    await expectNoHorizontalOverflow(page, 390);
  });

  test('combat and card tool shells render with dark glass chrome', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/#/tools/combat');
    await expect(page.locator('.tool-viewport--combat')).toBeVisible();
    await expectInsideViewport(page, page.locator('.tool-viewport--combat'));
    await expectNoHorizontalOverflow(page, 1440);

    await page.goto('/#/tools/cards');
    await expect(page.locator('.tool-viewport--cards')).toBeVisible();
    await expectInsideViewport(page, page.locator('.tool-viewport--cards'));
    await expectStableButton(page.locator('.tool-viewport--cards button').first());
    await expectNoHorizontalOverflow(page, 1440);
  });
});
