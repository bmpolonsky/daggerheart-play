import { expect, type Page } from '@playwright/test';

export function cardReader(page: Page) {
  return page.locator('article[data-hand]');
}

export async function showSheetCards(page: Page) {
  const sheet = page.getByLabel('Персонаж игрока', { exact: true });
  const toggle = sheet.getByRole('button', { name: 'Карты и способности', exact: true });
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(sheet.locator('#player-sheet-card-list')).toBeVisible();
  return sheet;
}
