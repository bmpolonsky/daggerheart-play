import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('the original card templates still preview and export PNG from the lobby', async ({ page }) => {
  await page.goto('/');
  const popup = page.context().waitForEvent('page');
  await page.getByRole('button', { name: 'Редактор карт', exact: true }).click();
  const cards = await popup;
  await expect(cards).toHaveURL(/#\/tools\/cards$/);
  await cards.locator('.template-card').first().click();
  await expect(cards.getByRole('button', { name: 'Карточки противников' })).toHaveCount(0);
  const editor = cards.locator('#card-type');
  for (const type of ['ancestry', 'community', 'subclass', 'domain-card']) {
    await editor.selectOption(type);
    await expect(cards.locator('.card-preview .card').first()).toHaveClass(new RegExp(type.replace('-', '_')));
  }
  const downloading = cards.waitForEvent('download');
  await cards.getByRole('button', { name: 'Экспорт PNG' }).click();
  const png = await downloading;
  expect(png.suggestedFilename()).toMatch(/\.png$/);
  const data = await readFile(await png.path());
  expect(data.subarray(0, 8)).toEqual(Buffer.from('89504e470d0a1a0a', 'hex'));
});
