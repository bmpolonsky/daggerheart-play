import { expect, test } from '@playwright/test';
import { openGmGame } from './game-route-helpers';
import { openGameLibrary } from './tools-helpers';

test('shows complete wizard step names in the full-height builder rail', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 760 });
  await openGmGame(page);
  await openGameLibrary(page);
  const workspace = page.getByRole('dialog', { name: 'Библиотека игры' });
  await workspace.getByLabel('Разделы библиотеки').getByRole('button', { name: 'Персонажи' }).click();
  await workspace.getByRole('button', { name: /Создать героя/ }).first().click();

  const builder = page.getByRole('dialog', { name: 'Новый герой' });
  const stepper = builder.getByRole('group', { name: 'Шаги создания' });
  const labels = stepper.getByRole('button');
  await expect(labels).toHaveCount(11);
  expect(await labels.evaluateAll(items => items.every(el => el.scrollWidth <= el.clientWidth))).toBe(true);
  expect(await stepper.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const cardsStep = stepper.getByRole('button', { name: 'Карты' });
  await expect(cardsStep).toBeInViewport();
  await cardsStep.click();
  await expect(builder.getByRole('group', { name: 'Шаг: Стартовые карты доменов' })).toBeVisible();
});
