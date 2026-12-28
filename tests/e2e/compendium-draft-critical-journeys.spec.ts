import { expect, test } from '@playwright/test';
import { openGmGame } from './game-route-helpers';
import { openGameLibrary, selectWorkspaceOption } from './tools-helpers';

test('Back immediately after the first compendium edit asks before leaving and respects both answers', async ({ page }) => {
  await openGmGame(page);
  const library = await openGameLibrary(page);
  await selectWorkspaceOption(library, 'Разделы библиотеки', 'Справочник');
  await selectWorkspaceOption(library, 'Коллекции справочника', 'Классы');
  await expect(page).toHaveURL(/compendium\/classes$/);
  const previousUrl = page.url();
  await selectWorkspaceOption(library, 'Коллекции справочника', 'Противники');
  await expect(page).toHaveURL(/compendium\/adversaries$/);
  const draftUrl = page.url();
  expect(draftUrl).not.toBe(previousUrl);
  await library.getByRole('button', { name: 'Создать', exact: true }).click();
  const title = library.locator('.player-compendium-editor').getByLabel('Название', { exact: true });
  const prompts: string[] = [];
  page.on('dialog', async dialog => {
    prompts.push(dialog.message());
    if (prompts.length === 1) await dialog.dismiss();
    else await dialog.accept();
  });
  // No intervening click or wait for the next paint before the browser's Back action.
  await title.fill('Черновик перед переходом');
  await page.goBack();
  const prompt = 'Отменить несохранённые изменения?';
  await expect.poll(() => prompts).toEqual([prompt]);
  await expect(page).toHaveURL(draftUrl);
  await expect(title).toHaveValue('Черновик перед переходом');
  await page.goBack();
  await expect(page).toHaveURL(previousUrl);
  await expect(title).toHaveCount(0);
  expect(prompts).toEqual([prompt, prompt]);
});
