import { expect, test, type Locator } from '@playwright/test';
import { selectWorkspaceOption, openGameLibrary } from './tools-helpers';
import { openFilledGmGame } from './filled-game-helpers';

const button = (root: Locator, name: string) => root.getByRole('button', { name, exact: true });
const section = (root: Locator, name: string) => selectWorkspaceOption(root, 'Разделы листа персонажа', name);

for (const width of [1366, 390]) {
  test(`editor protects partial choices and keeps actions accessible at ${width}`, async ({ page }) => {
    test.setTimeout(65_000);
    const viewport = { width, height: width === 390 ? 844 : 768 };
    await page.setViewportSize(viewport);
    await page.goto('/#/local-player');
    await page.getByRole('button', { name: 'Создать персонажа', exact: true }).last().click();
    const builder = page.getByRole('dialog', { name: 'Новый герой', exact: true });
    await button(builder, 'Случайный герой').click();
    await selectWorkspaceOption(builder, 'Шаги создания', 'Итог');
    await button(builder, 'Создать').click();
    const editor = page.getByRole('dialog', { name: 'Редактор моего персонажа' });
    const open = async () => {
      await page.getByRole('button', { name: 'Редактировать', exact: true }).click();
      await expect(editor.locator('.player-character-editor-dialog')).toHaveCSS('width', width + 'px');
      await button(editor, 'Свободное редактирование').click();
    };
    await open();
    await section(editor, 'Характеристики');
    const control = editor.locator('.trait-card select').first();
    const allocated = editor.locator('.trait-card select');
    const swapper = editor.getByRole('button', { name: /^Обменять значение/ });
    const values = await allocated.evaluateAll(items => items.map(el => (el as HTMLSelectElement).value));
    const a = values.indexOf('2');
    const b = values.indexOf('-1');
    const swap = async () => {
      await swapper.nth(a).click();
      await editor.locator('.trait-grid button').nth(b).click();
    };
    await swap();
    await expect(allocated.nth(a)).toHaveValue('-1');
    await expect(allocated.nth(b)).toHaveValue('2');
    await swap();
    await expect(allocated.nth(a)).toHaveValue('2');
    const original = await control.inputValue();
    await control.selectOption('');
    await expect(editor.getByRole('status')).toContainText('Черновик сохранён');
    await section(editor, 'Заметки');
    await editor.getByRole('textbox', { name: 'Заметки персонажа' }).fill('Старт на рассвете');
    await section(editor, 'Характеристики');
    await expect(control).toHaveValue('');
    await button(editor, 'Закрыть редактор персонажа').click();
    await page.reload();
    await open();
    await section(editor, 'Характеристики');
    await expect(control).toHaveValue('');
    await button(editor, 'Сбросить выбор').click();
    await expect(control).toHaveValue(original);
    await section(editor, 'Заметки');
    await expect(editor.getByRole('textbox', { name: 'Заметки персонажа' })).toHaveValue('Старт на рассвете');
    await section(editor, 'Свойства');
    await button(editor, 'Добавить свойство').click();
    const feature = page.getByRole('dialog', { name: 'Новое свойство' });
    await feature.getByLabel('Название').fill('Письмо с перевала');
    await feature.getByLabel('Текст правила').fill('Карта для разведчика');
    await page.reload();
    await open();
    await section(editor, 'Свойства');
    await expect(editor).not.toContainText('Письмо с перевала');
    await button(editor, 'Добавить свойство').click();
    await expect(feature.getByLabel('Название')).toHaveValue('Письмо с перевала');
    await expect(feature.getByRole('status')).toContainText('Черновик восстановлен');
    await page.keyboard.press('Escape');
    await button(page.getByRole('dialog', { name: 'Закрыть без сохранения?' }), 'Продолжить правку').click();
    await expect(feature.getByLabel('Текст правила')).toHaveValue('Карта для разведчика');
    await button(feature, 'Сохранить').click();
    await expect(editor).toContainText('Письмо с перевала');
    await button(editor, 'Добавить свойство').click();
    await expect(feature.getByLabel('Название')).toHaveValue('');
    await button(feature, 'Отмена').click();
    await section(editor, 'Снаряжение');
    const find = editor.getByRole('searchbox', { name: 'Поиск по снаряжению' });
    await find.fill('Инвентарь');
    const found = editor.getByRole('region', { name: 'Найденное снаряжение' }).getByRole('button').first();
    const title = await found.locator('.dh-list-item__title').innerText();
    await find.press('Enter');
    const summary = editor.locator('details[open] > summary').filter({ hasText: title });
    await expect(summary).toBeFocused();
    await expect(summary).toBeInViewport();
    await expect(find).toHaveValue('');
    await find.fill('Рука');
    await editor.getByRole('region', { name: 'Найденное снаряжение' }).getByRole('button').first().click();
    await expect(editor.locator('.domain-card-row:focus')).toContainText('Рука');
    const scroll = editor.locator('.character-editor-workspace');
    for (const size of [viewport, { width: 844, height: 390 }, { width: 360, height: 740 }]) {
      await page.setViewportSize(size);
      for (const [index, title] of ['Оружие', 'Карты', 'Инвентарь'].entries()) {
        await editor.getByRole('button', { name: new RegExp('^' + title + ' [0-9]+$') }).click();
        const group = editor.locator('.editor-loadout > section').nth(index);
        await expect(group).toBeFocused();
        await expect(group.locator('h3').first()).toBeInViewport();
        await expect(button(editor, 'Готово')).toBeInViewport();
        expect(await scroll.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      }
    }
    await button(editor, 'Готово').click();
    await expect(editor).toContainText('Рука');
    await section(editor, 'История');
    await expect(editor.getByLabel('История изменений персонажа')).toContainText('Заметки');
  });
}

test('switching the GM roster closes free editing and keeps allocations separate', async ({page}) => {
  await page.setViewportSize({width: 1440, height: 900});
  await openFilledGmGame(page);
  const library = await openGameLibrary(page);
  await selectWorkspaceOption(library, 'Разделы библиотеки', 'Персонажи');
  const rows = library.getByRole('navigation', {name: 'Ростер персонажей'}).locator('.player-tools-character-card > button');
  const editor = library.getByRole('region', {name: 'Редактор персонажа', exact: true});
  await rows.first().click();
  await button(editor, 'Править').click();
  await section(editor, 'Характеристики');
  const trait = editor.locator('.trait-card select').first();
  await trait.selectOption('');
  await rows.nth(1).click();
  await expect(button(editor, 'Править')).toBeVisible();
  await button(editor, 'Править').click();
  await section(editor, 'Характеристики');
  await expect(trait).not.toHaveValue('');
  await rows.first().click();
  await button(editor, 'Править').click();
  await section(editor, 'Характеристики');
  await expect(trait).toHaveValue('');
});
