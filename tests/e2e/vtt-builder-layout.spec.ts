import { expect, test, type Page } from '@playwright/test';
import { cleanRulesText } from '../../src/domain/characterBuilder';
import { cleanLibraryHtmlText } from '../../src/domain/content/libraryPresentation';
import { openGmGame } from './game-route-helpers';
import { expectAbove, expectInsideViewport, expectLeftOf, rect } from './layout-helpers';
import { openGameLibrary, selectWorkspaceOption } from './tools-helpers';

async function openBuilder(page: Page): Promise<void> {
  await openGmGame(page);
  await openGameLibrary(page);
  const toolsModal = page.getByRole('dialog', { name: 'Библиотека игры' });
  await selectWorkspaceOption(toolsModal, 'Разделы библиотеки', 'Персонажи');
  await page.getByRole('button', { name: /Создать героя/ }).first().click();
  await expect(page.getByRole('dialog', { name: 'Новый герой' })).toBeVisible();
}

test.describe('character builder composition', () => {
  test('desktop keeps a focused two-column choice composition', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openBuilder(page);

    const builder = page.getByRole('dialog', { name: 'Новый герой' });
    const nav = builder.getByRole('navigation', { name: 'Шаги создания' });
    const panel = builder.getByRole('region', { name: 'Шаг создания героя' });
    const stage = builder.getByLabel('Сводка героя');
    const workspace = builder.getByRole('region', { name: 'Выборы создания героя' });
    const choiceDetail = builder.getByLabel('Описание выбора');
    const choiceArea = builder.getByRole('group', { name: 'Шаг: Класс' });
    const actions = builder.getByRole('toolbar', { name: 'Действия создания героя' });

    await expect(choiceDetail).toBeVisible();
    await expectInsideViewport(page, builder);
    await expectLeftOf(nav, panel, 0);
    await expectAbove(stage, workspace, 4);
    await expectAbove(workspace, actions, 4);
    await expectLeftOf(choiceArea, choiceDetail, 4);
  });

  test('mobile gives a selected choice a full readable view', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openBuilder(page);

    const builder = page.getByRole('dialog', { name: 'Новый герой' });
    const stage = builder.getByLabel('Сводка героя');
    const workspace = builder.getByRole('region', { name: 'Выборы создания героя' });
    const actions = builder.getByRole('toolbar', { name: 'Действия создания героя' });
    const choiceDetail = builder.getByLabel('Описание выбора');

    await builder.getByRole('button', { name: 'Случайный герой' }).click();
    await selectWorkspaceOption(builder, 'Шаги создания', 'Карты');
    const choiceArea = builder.getByRole('group', { name: 'Шаг: Стартовые карты доменов' });
    await expect(choiceArea).toBeVisible();
    const printed = choiceArea.locator('article .card').first();
    await expect(printed).toBeVisible();
    await expect(choiceDetail).toHaveCount(0);
    await expectInsideViewport(page, builder);
    await expectAbove(stage, workspace, 4);
    await expectAbove(workspace, actions, 4);
    await expect(printed.locator('.description')).toBeVisible();
    await expect(choiceArea).toBeVisible();
    expect((await rect(choiceArea)).height).toBeGreaterThanOrEqual(160);
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 390);
  });

  test('tablet width keeps builder readable without clipping ancestry cards', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 1200 });
    await openBuilder(page);

    const builder = page.getByRole('dialog', { name: 'Новый герой' });
    const stageImage = builder.getByLabel('Сводка героя').locator('.cinematic-builder-stage-art img');
    const initialStageImageUrl = await stageImage.getAttribute('src');
    await selectWorkspaceOption(builder, 'Шаги создания', 'Родословная');
    const choiceDetail = builder.getByRole('region', { name: 'Великан', exact: true });
    const ancestryStep = builder.getByRole('group', { name: 'Шаг: Родословная' });
    const firstCard = ancestryStep.getByRole('button',{name:'Великан',exact:true});
    const printed = firstCard.locator('xpath=ancestor::article[1]');
    const firstCardBody=printed.locator('.description');
    const ancestryImageUrl = await printed.locator('.card img').first().getAttribute('src');

    await expectInsideViewport(page, builder);
    await firstCard.click();
    await expect(stageImage).toHaveAttribute('src', ancestryImageUrl ?? '');
    expect(ancestryImageUrl).not.toBe(initialStageImageUrl);
    await expect(choiceDetail).toBeVisible();
    await builder.getByRole('button',{name:'Закрыть описание',exact:true}).click();
    await expect(firstCard).toBeVisible();
    // ResizeObserver scales the original card canvas after the reader closes.
    await expect.poll(async () => (await rect(firstCardBody)).bottom - (await rect(firstCard)).bottom).toBeLessThanOrEqual(1);
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 1024);
  });

  test('subclass detail explains its starting mechanical effect before cards are chosen', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openBuilder(page);

    const builder = page.getByRole('dialog', { name: 'Новый герой' });
    await builder.getByRole('group', { name: 'Шаг: Класс' }).getByRole('button').filter({ hasText: 'Волшебник' }).click();
    await selectWorkspaceOption(builder, 'Шаги создания', 'Подкласс');
    const subclassStep = builder.getByRole('group', { name: 'Шаг: Подкласс' });
    await subclassStep.getByRole('button').filter({ hasText: 'Школа знаний' }).click();

    const detail = subclassStep.locator('article:has(button[aria-label="Школа знаний"]) .card');
    await expect(detail).toContainText('Подготовленный');
    await expect(detail).toContainText('Знание');
    await expect(detail).toBeVisible();

    await selectWorkspaceOption(builder, 'Шаги создания', 'Карты');
    await expect(builder.getByRole('group', { name: 'Шаг: Стартовые карты доменов' })).toContainText('Выберите 3 карты первого уровня');
  });

  for (const width of [1180, 400]) {
    test(`long class description remains readable to its final feature at ${width}px`, async ({ page, request }) => {
      await page.setViewportSize({ width, height: 757 });
      const response = await request.get('/data/classes.json');
      expect(response.ok()).toBeTruthy();
      const data = await response.json();
      const druid = data.data.find((item: { slug: string }) => item.slug === 'druid');
      expect(druid?.features?.length).toBeGreaterThan(1);
      const last = druid.features.at(-1);
      const expected = cleanLibraryHtmlText(cleanRulesText(last.main_body || last.text));
      expect(expected.length).toBeGreaterThan(10);
      await openBuilder(page);
      const builder = page.getByRole('dialog', { name: 'Новый герой' });
      const close = builder.getByRole('button', { name: 'Закрыть описание' });
      if (await close.isVisible()) await close.click();
      if(width<=680) await builder.getByRole('button', { name: 'Описание класса «Друид»', exact: true }).click();
      else await builder.getByRole('button',{name:'Друид',exact:true}).click();
      const detail = builder.getByLabel('Описание выбора').locator('.cinematic-builder-choice-detail-copy');
      await expect(detail).toBeVisible();
      const text = await detail.innerText();
      expect(text.trim().replace(/\s+/g,' ')).toContain(expected.replace(/\s+/g,' '));
      await detail.press('End');
      await expect.poll(() => detail.evaluate(node => Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop))).toBeLessThanOrEqual(2);
    });
  }

  test('small mobile keeps every wizard choice area usable', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await openBuilder(page);

    const builder = page.getByRole('dialog', { name: 'Новый герой' });
    await builder.getByRole('button', { name: 'Случайный герой' }).click();
    for (const stepLabel of ['Подкласс', 'Экипировка', 'Карты']) {
      await selectWorkspaceOption(builder, 'Шаги создания', stepLabel);
      const choiceArea = builder.getByRole('group', { name: `Шаг: ${stepLabel === 'Экипировка' ? 'Стартовая экипировка' : stepLabel === 'Карты' ? 'Стартовые карты доменов' : stepLabel}` });
      const choiceDetail = builder.getByLabel('Описание выбора');
      if (await choiceDetail.isVisible()) {
        await choiceDetail.getByRole('button', { name: 'Закрыть описание' }).click();
      }
      await expect(choiceArea).toBeVisible();
      expect((await rect(choiceArea)).height, `${stepLabel} choice area should remain usable`).toBeGreaterThanOrEqual(145);
      await expectInsideViewport(page, builder);
    }
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 360);
  });
});
