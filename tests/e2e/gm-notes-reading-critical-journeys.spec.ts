import { expect, test } from '@playwright/test';
import { openGameLibrary, selectWorkspaceOption } from './tools-helpers';

for (const [width, height] of [[1440, 900], [390, 844], [320, 568]]) {
  test('GM can scroll to the last paragraph without losing note controls at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    for (const name of ['Мастер', 'Открыть игру']) await page.getByRole('button', { name, exact: true }).click();
    const library = await openGameLibrary(page);
    await selectWorkspaceOption(library, 'Разделы библиотеки', 'Заметки');
    const text = '# Хроника\n' + 'ДлиннаяСтрока'.repeat(50) + '\n\n' +
      'Запись\nУ переправы горели огни.\n\n'.repeat(60) + 'Последняя строка.';
    const editor = library.getByRole('textbox', { name: 'Заметки кампании' });
    await editor.fill(text);
    await library.getByRole('button', { name: 'Читать', exact: true }).click();
    const reader = library.getByRole('article', { name: 'Заметки кампании' });
    const edit = library.getByRole('button', { name: 'Править', exact: true });
    const end = reader.getByText('Последняя строка.', { exact: true });
    await expect(reader).toBeVisible();
    await expect(reader.locator('p').first()).toHaveCSS('font-size', '15px');
    await expect(reader.locator('p').first()).toHaveCSS('font-weight', '400');
    await expect(reader.locator('h3').first()).toHaveCSS('font-size', '16px');
    const header = await edit.boundingBox();
    await expect(end).not.toBeInViewport();
    await reader.press('End');
    await expect(end).toBeInViewport({ ratio: 0.95 });
    expect(await reader.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    expect(await reader.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expect(edit).toBeInViewport();
    expect(await edit.boundingBox()).toEqual(header);
    await edit.click();
    await expect(editor).toHaveValue(text);
    await expect(editor).toHaveCSS('font-size', '15px');
  });
}
