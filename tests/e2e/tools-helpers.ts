import { expect, type Locator, type Page } from '@playwright/test';

export async function openGameLibrary(page: Page): Promise<Locator> {
  const dialog = page.getByRole('dialog', { name: 'Библиотека игры' });
  if (await dialog.count()) return dialog;

  const libraryButton = page.getByRole('button', { name: 'Справочник', exact: true });
  // Navigation completes before the persisted game and its chrome render.
  // Wait for an actual entry point instead of mistaking that gap for mobile UI.
  await expect.poll(async () =>
    await libraryButton.isVisible()
    || await page.getByRole('button', { name: /^Открыть чат/ }).isVisible()
    || await page.getByLabel('Слой интерфейса').getByRole('button', { name: 'Чат' }).isVisible()
  ).toBe(true);
  if (!await libraryButton.isVisible()) {
    const desktopToggle = page.getByRole('button', { name: /^Открыть чат/ });
    if (await desktopToggle.isVisible()) {
      await desktopToggle.click();
    } else {
      await page.getByLabel('Слой интерфейса').getByRole('button', { name: 'Чат' }).click();
    }
  }
  await libraryButton.click();
  return dialog;
}

export function currentGameRow(library: Locator) {
  return library.getByLabel(/^Игры мира /).locator('.dh-list-item').filter({ hasText: 'Текущая' });
}

export async function renameGameRow(page: Page, row: Locator, name: string) {
  await row.getByRole('button', { name: /^Действия с игрой / }).click();
  await page.getByRole('menuitem', { name: 'Переименовать', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Переименовать игру' });
  await dialog.getByLabel('Название игры').fill(name);
  await dialog.getByRole('button', { name: 'Сохранить' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Действия с игрой ' + name, exact: true })).toBeVisible();
}
