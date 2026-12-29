import { expect, test, type Page } from '@playwright/test';
import { createCharacter } from '../../src/domain/rules/factories';
import { openGmGame } from './game-route-helpers';
import { createPopulatedGameDocument, filledCharacterName, filledCharacterResources, importGameDocument, openFilledGmGame } from './filled-game-helpers';
import { openGameLibrary, selectWorkspaceOption } from './tools-helpers';

async function chooseRichOption(page: Page, label: string, index = 0): Promise<void> {
  const trigger = page.getByRole('button', { name: label, exact: true });
  await trigger.scrollIntoViewIfNeeded();
  await expect(trigger).toBeVisible();
  await trigger.click();
  const picker = page.getByRole('dialog', { name: `Выбор: ${label}` });
  const options = picker.getByRole('option');
  const optionCount = await options.count();
  expect(optionCount).toBeGreaterThan(index);
  await options.nth(index).click();
  await picker.getByRole('button', { name: 'Выбрать', exact: true }).click();
}

async function chooseRichOptionByTitle(page: Page, label: string, title: string): Promise<void> {
  const trigger = page.getByRole('button', { name: label, exact: true });
  await trigger.scrollIntoViewIfNeeded();
  await expect(trigger).toBeVisible();
  await trigger.click();
  const picker = page.getByRole('dialog', { name: `Выбор: ${label}` });
  await picker.getByRole('option').filter({ hasText: title }).click();
  await picker.getByRole('button', { name: 'Выбрать', exact: true }).click();
}

test.describe('strict character level-up', () => {
  test('derives effects from weighted choices and applies only a complete valid level-up', async ({ page }) => {
    // Linux WebKit CI measured 7.5s fixture startup plus 23s of progressing
    // wizard actions before the final review. Keep individual action limits,
    // but budget this full multi-dialog journey rather than a single screen.
    test.setTimeout(60_000);
    const { editor, levelUp } = await test.step('Open populated game and level-up wizard', async () => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await openFilledGmGame(page);
      await openGameLibrary(page);

      const workspace = page.getByRole('dialog', { name: 'Библиотека игры' });
      await selectWorkspaceOption(workspace, 'Разделы библиотеки', 'Персонажи');
      await workspace.getByLabel('Ростер персонажей').getByRole('button', { name: new RegExp(filledCharacterName) }).first().click();
      const editor = workspace.getByLabel('Редактор персонажа');
      await editor.getByRole('button', { name: 'Новый уровень' }).click();

      const levelUp = page.getByRole('dialog', { name: 'Повышение уровня' });
      await expect(levelUp).toBeVisible();
      return { editor, levelUp };
    });

    await test.step('Choose weighted advancements and experience', async () => {
      await expect(levelUp.getByText('0 из 2 очков')).toBeVisible();
      await expect(levelUp.getByText('Устаревшая ручная пометка')).toHaveCount(0);
      await levelUp.getByRole('button', { name: 'Добавить: Добавить ячейку Ран' }).click();
      await expect(levelUp.getByText('1 из 2 очков')).toBeVisible();
      await levelUp.getByRole('button', { name: 'Добавить: Добавить ячейку Стресса' }).click();
      await expect(levelUp.getByText('2 из 2 очков')).toBeVisible();

      await levelUp.getByRole('button', { name: 'Дальше' }).click();
      await expect(levelUp.getByRole('group', { name: 'Шаг: Выборы' })).toBeVisible();
      await levelUp.getByLabel('Новый Опыт (+2)').fill('Победитель алой слизи');

      await levelUp.getByRole('button', { name: 'Дальше' }).click();
    });

    await test.step('Choose the required domain card from the scrollable picker', async () => {
      const cardTrigger = page.getByRole('button', { name: 'Обязательная карта домена', exact: true });
      await cardTrigger.click();
      const cardPicker = page.getByRole('dialog', { name: 'Выбор: Обязательная карта домена' });
      const cardOptions = cardPicker.getByRole('listbox');
      expect(await cardOptions.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
      await cardOptions.evaluate((element) => { element.scrollTop = element.scrollHeight; });
      expect(await cardOptions.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
      await cardPicker.getByRole('option').last().click();
      await cardPicker.getByRole('button', { name: 'Выбрать', exact: true }).click();

      await levelUp.getByRole('button', { name: 'Дальше' }).click();
    });

    await test.step('Apply the complete valid level-up', async () => {
      await expect(levelUp.getByText('Всё готово к повышению.')).toBeVisible();
      const apply = levelUp.getByRole('button', { name: 'Применить повышение' });
      await expect(apply).toBeEnabled();
      await apply.click();

      await expect(levelUp).toHaveCount(0);
      await expect(editor.getByText(/уровень 2/i)).toBeVisible();
    });

    await test.step('Verify derived limits without enabling free editing prematurely', async () => {
      await expect(editor.getByLabel('Разделы листа персонажа').getByRole('button', { name: 'Ресурсы' })).toHaveAttribute('aria-pressed', 'true');
      await expect(editor.getByRole('region', { name: 'Базовые лимиты', exact: true }).getByRole('spinbutton', { name: 'Раны', exact: true })).toHaveCount(0);
      await editor.getByRole('button', { name: 'Править' }).click();
      await expect(editor.getByRole('region', { name: 'Базовые лимиты', exact: true }).getByRole('spinbutton', { name: 'Раны', exact: true })).toHaveValue(String(filledCharacterResources.hp.max + 1));
      await expect(editor.getByRole('region', { name: 'Базовые лимиты', exact: true }).getByRole('spinbutton', { name: 'Стресс', exact: true })).toHaveValue(String(filledCharacterResources.stress.max + 1));
    });
  });

  test('keeps every advancement reachable in one mobile scroll owner without premature errors', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openFilledGmGame(page);
    await openGameLibrary(page);
    const workspace = page.getByRole('dialog', { name: 'Библиотека игры' });
    await selectWorkspaceOption(workspace, 'Разделы библиотеки', 'Персонажи');
    await workspace.getByLabel('Ростер персонажей').getByRole('button', { name: new RegExp(filledCharacterName) }).first().click();
    await workspace.getByLabel('Редактор персонажа').getByRole('button', { name: 'Новый уровень' }).click();

    const levelUp = page.getByRole('dialog', { name: 'Повышение уровня' });
    await expect(levelUp.getByRole('alert')).toHaveCount(0);
    const workspaceScroll = levelUp.getByLabel('Выборы повышения');
    await expect(workspaceScroll).toHaveCSS('overflow-y', 'auto');
    await workspaceScroll.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await expect(levelUp.getByText('+1 к Уклонению', { exact: true })).toBeVisible();
    await expect(levelUp.locator('summary').filter({ hasText: 'Свободный режим мастера' })).toHaveCount(0);
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 390);
  });

  test('lets the GM add catalog cards outside the character level and domains in free editing', async ({ page }) => {
    await openFilledGmGame(page);
    await openGameLibrary(page);
    const workspace = page.getByRole('dialog', { name: 'Библиотека игры' });
    await selectWorkspaceOption(workspace, 'Разделы библиотеки', 'Персонажи');
    await workspace.getByLabel('Ростер персонажей').getByRole('button', { name: new RegExp(filledCharacterName) }).first().click();
    const editor = workspace.getByLabel('Редактор персонажа');
    await editor.getByRole('button', { name: 'Править', exact: true }).click();
    await selectWorkspaceOption(editor, 'Разделы листа персонажа', 'Снаряжение');
    await editor.getByRole('button', { name: 'Добавить карту домена', exact: true }).click();

    await expect(page.getByRole('option', { name: /Вихрь Клинок — уровень 1/ })).toBeAttached();
    await page.getByRole('option', { name: /Книга Нораи Кодекс — уровень 3/ }).click();
    await page.getByRole('button', { name: 'Выбрать', exact: true }).click();
    await expect(editor.getByText('Книга Нораи', { exact: true })).toBeVisible();
    await expect(editor.getByText('Ур. 3', { exact: true })).toBeVisible();
  });

  test('keeps the low desktop wizard compact and scrollable', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 400 });
    await openFilledGmGame(page);
    await openGameLibrary(page);

    const workspace = page.getByRole('dialog', { name: 'Библиотека игры' });
    await selectWorkspaceOption(workspace, 'Разделы библиотеки', 'Персонажи');
    await workspace.getByLabel('Ростер персонажей').getByRole('button', { name: new RegExp(filledCharacterName) }).first().click();
    await workspace.getByLabel('Редактор персонажа').getByRole('button', { name: 'Новый уровень' }).click();

    const levelUp = page.getByRole('dialog', { name: 'Повышение уровня' });
    await levelUp.getByRole('button', { name: 'Добавить: +1 к двум неотмеченным характеристикам' }).click();
    await levelUp.getByRole('button', { name: 'Добавить: +1 к Уклонению' }).click();
    await levelUp.getByRole('button', { name: 'Дальше' }).click();

    const workspaceScroll = levelUp.getByLabel('Выборы повышения');
    const automaticNotice = levelUp.getByText(/Автоматически:/);
    await expect(automaticNotice).toBeVisible();
    expect(await automaticNotice.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThan(80);
    expect(await workspaceScroll.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
    await workspaceScroll.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await expect(levelUp.getByLabel('Новый Опыт (+2)')).toBeVisible();
    await expect(levelUp.getByRole('button', { name: 'Дальше' })).toBeVisible();
  });

  test('completes a dense rank transition, card exchange, and real multiclass journey', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    await openGmGame(page);
    const document = createPopulatedGameDocument();
    const characters = document.files['data/characters.json'];
    const original = characters.entities['e2e-character-cadsuane'];
    characters.entities[original.id] = createCharacter({
      ...original,
      level: 4,
      experiences: [
        { id: 'e2e-experience-one', name: 'Архивистка', modifier: 2 },
        { id: 'e2e-experience-two', name: 'Охотница за тайнами', modifier: 2 }
      ],
      advancement: {
        choiceUsesByRank: { 2: { hp: 2 } },
        markedTraits: [],
        multiclass: null
      }
    });
    await importGameDocument(page, document, 'e2e-level-up-rank-three.dhgame');

    await openGameLibrary(page);
    const workspace = page.getByRole('dialog', { name: 'Библиотека игры' });
    await selectWorkspaceOption(workspace, 'Разделы библиотеки', 'Персонажи');
    await workspace.getByLabel('Ростер персонажей').getByRole('button', { name: new RegExp(filledCharacterName) }).first().click();
    const editor = workspace.getByLabel('Редактор персонажа');
    await editor.getByRole('button', { name: 'Новый уровень' }).click();

    let levelUp = page.getByRole('dialog', { name: 'Повышение уровня' });
    const rankSelect = levelUp.getByLabel('Отметки ранга');
    await rankSelect.selectOption('2');
    await expect(rankSelect).toHaveValue('2');
    await expect(rankSelect.locator('option:checked')).toHaveText('Ранг 2 — отмечено 2');
    await expect(levelUp.locator('.dh-list-item').filter({ hasText: 'Добавить ячейку Ран' })).toContainText('отметки закончились');
    await expect(levelUp.getByRole('button', { name: 'Добавить: Добавить ячейку Ран' })).toBeDisabled();
    await levelUp.getByRole('button', { name: 'Добавить: +1 к двум разным Опытам' }).click();
    await rankSelect.selectOption('3');
    await levelUp.getByRole('button', { name: 'Ранг 2 — +1 к двум разным Опытам' }).click();
    await expect(rankSelect).toHaveValue('2');
    await expect(levelUp.getByRole('button', { pressed: true, name: /двум разным Опытам/ })).toBeVisible();
    await rankSelect.selectOption('3');
    await levelUp.getByRole('button', { name: 'Добавить: Дополнительная карта домена' }).click();
    await levelUp.getByRole('button', { name: 'Дальше' }).click();

    await levelUp.getByLabel('Новый Опыт (+2)').fill('Победительница рощи');
    await levelUp.getByLabel('Увеличить Опыт — 1 из 2').selectOption('e2e-experience-one');
    await levelUp.getByLabel('Увеличить Опыт — 2 из 2').selectOption('e2e-experience-two');
    await levelUp.getByRole('button', { name: 'Дальше' }).click();

    await chooseRichOption(page, 'Обязательная карта домена');
    await chooseRichOption(page, 'Дополнительная карта домена 1', 1);
    await chooseRichOption(page, 'Обменять карту из коллекции (необязательно)', 1);
    await chooseRichOption(page, 'Обменять карту из коллекции (необязательно)', 0);
    await expect(levelUp.getByRole('button', { name: 'Карта взамен' })).toHaveCount(0);
    await chooseRichOption(page, 'Обменять карту из коллекции (необязательно)', 1);
    await chooseRichOption(page, 'Карта взамен');
    await levelUp.getByRole('button', { name: 'Дальше' }).click();

    await expect(levelUp.getByText('Победительница рощи +2')).toBeVisible();
    await expect(levelUp.getByText('Архивистка')).toBeVisible();
    await expect(levelUp.getByText('Охотница за тайнами')).toBeVisible();
    await expect(levelUp.getByText(/Обмен карты:/)).toBeVisible();
    await levelUp.getByRole('button', { name: 'Применить повышение' }).click();
    await expect(levelUp).toHaveCount(0);
    await expect(editor.getByText(/уровень 5/i)).toBeVisible();

    await editor.getByRole('button', { name: 'Новый уровень' }).click();
    levelUp = page.getByRole('dialog', { name: 'Повышение уровня' });
    await levelUp.getByRole('button', { name: 'Добавить: Мультикласс' }).click();
    await levelUp.getByRole('button', { name: 'Дальше' }).click();
    await chooseRichOptionByTitle(page, 'Новый класс', 'Воин');
    await levelUp.getByLabel('Новый домен').selectOption('Blade');
    await chooseRichOption(page, 'Подкласс', 1);
    await levelUp.getByRole('button', { name: 'Дальше' }).click();
    await chooseRichOption(page, 'Карта домена мультикласса');
    await levelUp.getByRole('button', { name: 'Дальше' }).click();
    await expect(levelUp.locator('.dh-list-item__title').getByText('Мультикласс', { exact: true })).toBeVisible();
    await expect(levelUp.getByText('Свойства класса', { exact: true })).toBeVisible();
    await expect(levelUp.getByText('Карта подкласса', { exact: true })).toBeVisible();
    await levelUp.getByRole('button', { name: 'Применить повышение' }).click();
    await expect(levelUp).toHaveCount(0);
    await expect(editor.getByText(/уровень 6/i)).toBeVisible();
  });
});
