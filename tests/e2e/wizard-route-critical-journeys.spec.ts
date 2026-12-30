import { expect, test, type Page } from '@playwright/test';
import { createPopulatedGameDocument, importGameDocument } from './filled-game-helpers';
import { openGmGame } from './game-route-helpers';
import { openGameLibrary, selectWorkspaceOption } from './tools-helpers';

async function localWizard(page: Page) {
  await page.goto('/');
  for (const name of ['Игрок', 'Играть без комнаты', 'Создать персонажа']) {
    await page.getByRole('button', { name, exact: true }).last().click();
  }
  return page.getByRole('dialog', { name: 'Новый герой', exact: true });
}

for (const [width, height] of [[1440, 900], [390, 844], [320, 568]]) {
  test('draft stays scoped to its open history entry at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const wizard = await localWizard(page);
    const close = wizard.getByRole('button', { name: 'Закрыть', exact: true });
    const start = page.getByRole('button', { name: 'Создать персонажа', exact: true }).last();
    await expect(close).toHaveCount(1);
    await expect(close).toBeInViewport({ ratio: 1 });
    expect((await close.boundingBox())!.x).toBeGreaterThan(width - 120);
    if (width === 1440) {
      for (const viewport of [1440, 2048, 390, 1440]) {
        await page.setViewportSize({ width: viewport, height });
        const header = wizard.getByLabel(viewport === 390 ? 'Шаги создания' : 'Сводка героя', { exact: true }).first();
        await expect(header.getByRole('button', { name: 'Закрыть', exact: true })).toBeVisible();
        await expect(close).toHaveCount(1);
        if (viewport === 390) continue;
        const button = (await close.boundingBox())!;
        const random = (await wizard.getByRole('button', { name: 'Случайный герой' }).boundingBox())!;
        const gap = button.x - random.x - random.width;
        expect(gap).toBeGreaterThan(0);
        expect(gap).toBeLessThanOrEqual(20);
        expect(viewport - button.x - button.width).toBeLessThanOrEqual(44);
        expect(Math.abs(button.y + button.height / 2 - random.y - random.height / 2)).toBeLessThan(1);
      }
    }
    await selectWorkspaceOption(wizard, 'Шаги создания', 'Личность');
    const name = wizard.getByRole('textbox', { name: 'Имя', exact: true });
    await name.fill('Северная заря');
    await expect(page).toHaveURL(/#\/local-player\/create\/identity$/);
    await page.reload();
    await expect(name).toHaveValue('Северная заря');
    await name.click();
    await expect(name).toBeFocused();
    await page.goBack();
    await expect(page).toHaveURL(/#\/local-player$/);
    await expect(start).toBeVisible();
    await expect(wizard).toHaveCount(0);
    await page.reload();
    await expect(start).toBeVisible();
    await expect(wizard).toHaveCount(0);
    await start.click();
    await expect(name).toHaveValue('Северная заря');
    await close.click();
    await expect(start).toBeVisible();
    await page.reload();
    await expect(start).toBeVisible();
    await expect(wizard).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Ссылка для создания героя' })).toHaveCount(0);
  });

  test('trait notices keep all six fields stationary at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const wizard = await localWizard(page);
    await selectWorkspaceOption(wizard, 'Шаги создания', 'Характеристики');
    const traits = wizard.getByRole('group', { name: 'Шаг: Характеристики' });
    const fields = traits.getByRole('combobox');
    for (const field of await fields.all()) await field.selectOption('');
    for (const [i, value] of ['0','-1','1','0','2','1'].entries()) await fields.nth(i).selectOption(value);
    await fields.nth(1).focus();
    await page.evaluate(() => document.fonts.ready);
    const geometry = () => fields.evaluateAll(items => items.map(field => {
      const box = field.getBoundingClientRect();
      return [box.x, box.y, box.width, box.height];
    }));
    const baseline = await geometry();
    expect(baseline).toHaveLength(6);
    await fields.nth(1).selectOption('2');
    await expect(traits.getByRole('status')).toContainText('Освобождена');
    await expect(fields.nth(4)).toHaveAccessibleDescription('Выберите значение');
    expect(await geometry()).toEqual(baseline);
    await fields.nth(4).selectOption('-1');
    await fields.nth(1).focus();
    await expect(traits.getByRole('status')).not.toContainText('Освобождена');
    expect(await geometry()).toEqual(baseline);
  });

  test('equipment follows active slot, preserves picks and shows ink on paper at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const wizard = await localWizard(page);
    await selectWorkspaceOption(wizard, 'Шаги создания', 'Экипировка');
    const slot = (name: RegExp) => wizard.getByRole('button', { name });
    const armor = slot(/^Броня —/);
    const primary = slot(/^Оружие —/);
    const offhand = slot(/^Вторая рука —/);
    await expect(armor).toHaveAttribute('aria-pressed', 'true');
    const initial = await armor.getAttribute('aria-label');
    await primary.click();
    await expect(primary).toHaveAttribute('aria-pressed', 'true');
    const weapons = wizard.getByRole('region', { name: 'Оружие', exact: true });
    await weapons.getByRole('button').filter({ hasText: 'Двуручное' }).first().click();
    await expect(offhand).toBeDisabled();
    await expect(offhand).toContainText('Занята');
    const selected = await primary.locator('strong').innerText();
    if (width < 680) await slot(/^Подробнее об экипировке/).click();
    const detail = wizard.getByLabel('Описание выбора', { exact: true });
    await expect(detail).toContainText(selected);
    const ink = detail.locator('img');
    await expect(ink).toBeVisible();
    await expect.poll(() => ink.evaluate(node => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    expect(await ink.evaluate(node => getComputedStyle(node).backgroundColor.match(/\d+/g)?.slice(0, 3).map(Number).every(c => c > 170))).toBe(true);
    if (width < 680) await slot(/^К списку$/).click();
    await weapons.getByRole('button').filter({ hasText: 'Одноручное' }).first().click();
    await expect(offhand).toBeEnabled();
    await offhand.click();
    await expect(offhand).toHaveAttribute('aria-pressed', 'true');
    await armor.click();
    await expect(armor).toHaveAttribute('aria-label', initial!);
  });
}

for (const width of [390, 1440]) test('GM copies a preparation link outside a room at ' + width, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { configurable: true,
    value: { writeText: async (link: string) => { document.body.dataset.testLink = link; } } }));
  await openGmGame(page);
  const library = await openGameLibrary(page);
  await selectWorkspaceOption(library, 'Разделы библиотеки', 'Персонажи');
  await library.getByRole('button', { name: 'Ссылка для создания героя', exact: true }).click();
  const expected = new URL('./#/local-player', page.url()).href;
  await expect(library.getByRole('textbox', { name: 'Ссылка для создания героя' })).toHaveValue(expected);
  const copy = library.getByRole('button', { name: 'Копировать ссылку для создания героя' });
  await copy.click();
  await expect(page.locator('body')).toHaveAttribute('data-test-link', expected);
  await expect(page.getByText('Ссылка для создания героя скопирована.', { exact: true }).first()).toBeVisible();
  expect((await copy.boundingBox())!.x + (await copy.boundingBox())!.width).toBeLessThanOrEqual(width);
});

test('a restored entry never applies a GM draft to another world or local player', async ({ page, context }) => {
  await openGmGame(page);
  const library = await openGameLibrary(page);
  await selectWorkspaceOption(library, 'Разделы библиотеки', 'Персонажи');
  const start = library.getByRole('button', { name: 'Создать героя', exact: true });
  await start.click();
  const dialog = page.getByRole('dialog', { name: 'Новый герой', exact: true });
  const identity = () => selectWorkspaceOption(dialog, 'Шаги создания', 'Личность');
  await identity();
  const name = dialog.getByRole('textbox', { name: 'Имя', exact: true });
  await name.fill('Только первый мир');
  await page.reload();
  await expect(name).toHaveValue('Только первый мир');
  const other = await context.newPage();
  await openGmGame(other);
  await importGameDocument(other, createPopulatedGameDocument());
  await page.reload();
  await expect(start).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await start.click();
  await identity();
  await expect(name).not.toHaveValue('Только первый мир');
  await page.goto('/#/local-player');
  await page.getByRole('button', { name: 'Создать персонажа', exact: true }).last().click();
  await identity();
  await expect(name).not.toHaveValue('Только первый мир');
});

async function expectWizardInFront(page: Page) {
  const wizard = page.getByRole('dialog', { name: 'Новый герой', exact: true });
  await expect(wizard).toHaveCount(1);
  // An obscured portal still passes toBeVisible and toHaveValue.
  await expect.poll(() => wizard.evaluate(el => el.contains(document.elementFromPoint(innerWidth / 2, innerHeight / 2)))).toBe(true);
  await expect.poll(() => wizard.evaluate(el => el.contains(document.activeElement))).toBe(true);
  return wizard;
}

test('first GM wizard waits for the fresh world ID to be committed before publishing its route', async ({ page }) => {
  await page.goto('/');
  for (const name of ['Мастер', 'Открыть игру']) await page.getByRole('button', { name, exact: true }).click();
  const library = await openGameLibrary(page);
  await selectWorkspaceOption(library, 'Разделы библиотеки', 'Персонажи');
  // Block the same origin-wide lock used by IndexedDB writes. Opening a
  // scoped URL before the first write completes can lose its draft on reload.
  await page.evaluate(() => new Promise<void>(resolve => {
    void navigator.locks.request('daggerheart-play:game-document', async () => {
      resolve(); await new Promise<void>(release => { (window as any).releaseDraftAnchor = release; });
    });
  }));
  await library.getByRole('button', { name: 'Создать героя', exact: true }).click();
  await expect(page).toHaveURL(/#\/library\/characters$/);
  await expect(page.getByRole('dialog', { name: 'Новый герой', exact: true })).toHaveCount(0);
  await page.evaluate(() => (window as any).releaseDraftAnchor());
  await expect(page).toHaveURL(/#\/library\/characters\/create\/class$/);
  await page.reload();
  await expectWizardInFront(page);
});

for (const width of [1440, 390]) test('GM can use the restored wizard above the roster and reopen with plus at ' + width, async ({ page }) => {
  await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
  await page.goto('/');
  for (const name of ['Мастер', 'Открыть игру']) await page.getByRole('button', { name, exact: true }).click();
  const library = await openGameLibrary(page);
  await selectWorkspaceOption(library, 'Разделы библиотеки', 'Персонажи');
  const plus = library.getByRole('button', { name: 'Создать героя', exact: true });
  await plus.click();
  await expect(page).toHaveURL(/#\/library\/characters\/create\/class$/);
  await page.reload();
  const wizard = await expectWizardInFront(page);
  await selectWorkspaceOption(wizard, 'Шаги создания', 'Личность');
  const name = wizard.getByRole('textbox', { name: 'Имя', exact: true });
  await name.fill('Тайя');
  await expect(page).toHaveURL(/#\/library\/characters\/create\/identity$/);
  await page.reload();
  await expectWizardInFront(page);
  await name.click();
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('Тайя');
  await page.goBack();
  await expect(page).toHaveURL(/#\/library\/characters$/);
  await expect(wizard).toHaveCount(0);
  await page.goForward();
  await expectWizardInFront(page);
  await wizard.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await expect(page).toHaveURL(/#\/library\/characters$/);
  await page.reload();
  await expect(plus).toBeVisible();
  await expect(wizard).toHaveCount(0);
  await plus.click();
  await expectWizardInFront(page);
  await expect(name).toHaveValue('Тайя');
  await expect(page).toHaveURL(/#\/library\/characters\/create\/identity$/);
  await name.click();
  await page.keyboard.press('Escape');
  await expect(wizard).toHaveCount(0);
  await expect(page).toHaveURL(/#\/library\/characters$/);
});

test('a direct GM creation URL uses the requested step and closes to the roster', async ({page}) => {
  await page.goto('/#/library/characters/create/identity');
  const wizard = await expectWizardInFront(page);
  const name = wizard.getByRole('textbox', { name: 'Имя', exact: true });
  await name.fill('Домашний мир');
  await page.goto('/#/library/characters/create/traits');
  await expect(wizard.getByRole('group', { name: 'Шаг: Характеристики' })).toBeVisible();
  await page.goBack();
  await expect(name).toHaveValue('Домашний мир');
  await page.reload();
  await expectWizardInFront(page);
  await expect(name).toHaveValue('Домашний мир');
  await wizard.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await expect(page).toHaveURL(/#\/library\/characters$/);
  await expect(wizard).toHaveCount(0);
  await page.getByRole('button', { name: 'Создать героя', exact: true }).click();
  await expectWizardInFront(page);
  await expect(name).toHaveValue('Домашний мир');
});
