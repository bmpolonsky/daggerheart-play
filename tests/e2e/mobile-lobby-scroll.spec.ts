import { expect, test } from '@playwright/test';
import { installDeterministicP2PTransport } from './game-route-helpers';

test('long mobile GM roster scrolls independently without moving the launch button', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installDeterministicP2PTransport(page);
  await page.goto('/');
  await expect(page.locator('html')).toHaveClass(/dh-mobile-entry-scroll/);
  await page.getByRole('button', { name: 'Мастер', exact: true }).click();
  for (let index = 0; index < 10; index++) await page.getByRole('button', { name: 'Добавить', exact: true }).click();
  const roster = page.getByRole('group', { name: 'Список игроков' });
  const open = page.getByRole('button', { name: 'Открыть игру', exact: true });
  await expect(open).toBeInViewport({ ratio: 1 });
  const initial = await open.boundingBox();
  await roster.getByRole('textbox').first().focus();
  await expect(roster.getByRole('textbox').first()).toBeInViewport();
  await roster.getByRole('textbox').last().focus();
  await expect(roster.getByRole('textbox').last()).toBeInViewport();
  expect(await roster.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  expect(await open.boundingBox()).toEqual(initial);
  await page.getByRole('button', { name: 'Открыть игру', exact: true }).click();
  await expect(page.locator('[data-vtt-root]')).toBeVisible();
  await expect(page.locator('html')).not.toHaveClass(/dh-mobile-entry-scroll/);
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  const gameBounds = await page.locator('[data-vtt-root]').boundingBox();
  expect(gameBounds?.y).toBe(0);
  expect(gameBounds?.height).toBeCloseTo(844, 0);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY)).toBe('clip');
  const url = page.url();
  await page.reload();
  await expect(page.locator('[data-vtt-root]')).toBeVisible();
  expect(page.url()).toBe(url);
  await expect(page.locator('html')).not.toHaveClass(/dh-mobile-entry-scroll/);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test('entry/join scroll opt-in is narrow-route only and removed at desktop width', async ({ page }) => {
  await installDeterministicP2PTransport(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/join/SCROLLTEST');
  await expect(page.getByLabel('Лобби игрока')).toBeVisible();
  await expect(page.locator('html')).toHaveClass(/dh-mobile-entry-scroll/);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.locator('html')).not.toHaveClass(/dh-mobile-entry-scroll/);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY)).toBe('clip');
  await page.goto('/');
  await expect(page.locator('html')).not.toHaveClass(/dh-mobile-entry-scroll/);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator('html')).toHaveClass(/dh-mobile-entry-scroll/);
  await page.evaluate(() => {
    history.pushState({}, '', '/#/tools/combat');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.locator('html')).not.toHaveClass(/dh-mobile-entry-scroll/);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY)).toBe('clip');
});
