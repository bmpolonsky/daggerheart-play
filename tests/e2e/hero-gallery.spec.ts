import { expect, test, type Locator } from '@playwright/test';
import { openGmGame } from './game-route-helpers';
import { openGameLibrary, selectWorkspaceOption } from './tools-helpers';

const button = (root: Locator, name: string) => root.getByRole('button', { name, exact: true });
const title = (row: Locator) => row.locator('.title').evaluate(el => el.textContent!);
const selected = (root: Locator) => root.locator('article:has(button[aria-pressed=true]) .title').allTextContents();

for (const width of [1366, 390]) test('browse game cards and create a local hero at ' + width, async ({ page }) => {
  await page.setViewportSize({ width, height: width === 390 ? 844 : 768 });
  await page.goto('/');
  for (const name of ['Игрок', 'Играть без комнаты', 'Создать персонажа']) await button(page.locator('body'), name).last().click();
  const builder = page.getByRole('dialog', { name: 'Новый герой', exact: true });
  const go = (name: string) => selectWorkspaceOption(builder, 'Шаги создания', name);
  await expect(button(builder, 'Картами')).toHaveCount(0);
  const classGallery = builder.locator('[data-gallery=class]');
  await expect(classGallery.locator('.card.class-choice-print').first()).toBeVisible();
  const bard = classGallery.locator('article').filter({ has: page.getByRole('button', { name: 'Бард', exact: true }) });
  await expect(bard).toContainText('Уклонение:');
  await expect(bard).toContainText('Раны:');
  await expect(bard).not.toContainText('Сплочение');
  await expect(bard).not.toContainText('Устроить сцену');
  await button(bard, 'Бард').click();
  const mark = bard.locator('[data-selection-mark]');
  await expect(mark).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(mark).toHaveCSS('color', 'rgb(18, 20, 22)');
  await expect(mark).toHaveCSS('z-index', '3');
  if (width > 680) {
    await expect(builder.getByRole('region', { name: 'Бард', exact: true })).toBeVisible();
  } else {
    await button(bard, 'Описание класса «Бард»').click();
    await expect(builder.getByRole('region', { name: 'Бард', exact: true })).toBeVisible();
    await button(builder, 'Закрыть описание').click();
  }
  await button(builder, 'Случайный герой').click();
  const confirmRandom = page.getByRole('dialog', { name: 'Собрать случайного героя?' });
  if (await confirmRandom.isVisible()) await button(confirmRandom, 'Продолжить').click();
  await go('Родословная');
  const list = builder.locator('[data-gallery]');
  const choices = list.locator('article');
  const unselected = list.locator('article:has(button[aria-pressed=false])').first();
  await expect(list.locator('.card.ancestry').first()).toBeVisible();
  const original = await selected(list);
  expect(original).toHaveLength(1);
  const target = await title(unselected);
  const selectAncestry = button(list, target);
  await selectAncestry.click();
  const lore = page.getByRole('region', { name: target, exact: true });
  await expect(lore).toBeVisible();
  await expect(lore.locator('.card, details')).toHaveCount(0);
  expect((await lore.innerText()).length).toBeGreaterThan(60);
  expect(await selected(list)).toEqual([target]);
  await page.keyboard.press('Escape');
  await expect(selectAncestry).toBeFocused();
  await expect(lore).toHaveCount(0);
  const search = builder.getByLabel('Поиск родословной', { exact: true });
  await search.fill(target);
  await expect(selectAncestry).toBeVisible();
  await search.clear();
  await button(builder, 'Смешанная').click();
  await expect(list).toHaveCount(0);
  await expect(builder.getByRole('region', { name: 'Выбор свойств смешанной родословной' })).toBeVisible();
  await button(builder, 'Одна родословная').click();
  expect(await selected(list)).toEqual([target]);
  await go('Сообщество');
  const community = await title(unselected);
  await button(list, community).click();
  expect(await selected(list)).toEqual([community]);
  await go('Подкласс');
  await expect(choices).toHaveCount(2);
  const subclass = await selected(list);
  expect((await choices.first().locator('.card').boundingBox())!.width).toBeLessThanOrEqual(288);
  await expect(choices.first().locator('.subclass_tier')).toHaveText('Основа');
  await expect(list.getByRole('button', { name: /Подробнее/ })).toHaveCount(0);
  expect(await selected(list)).toEqual(subclass);
  await go('Карты');
  const cards = await selected(list);
  expect(cards.length).toBeGreaterThanOrEqual(2);
  await expect(list.getByRole('button', { name: /Подробнее/ })).toHaveCount(0);
  await expect(button(builder, 'Списком')).toHaveCount(0);
  expect(await selected(list)).toEqual(cards);
  const incoming = await title(unselected);
  await button(list, incoming).click();
  const swap = page.getByRole('dialog', { name: 'Заменить карту?' });
  await button(swap, 'Отмена').click();
  expect(await selected(list)).toEqual(cards);
  await button(list, incoming).click();
  await button(swap, cards[1]).click();
  const expected = [...cards.filter((_, i) => i !== 1), incoming].sort();
  expect((await selected(list)).sort()).toEqual(expected);
  await page.reload();
  await expect(button(builder, 'Картами')).toHaveCount(0);
  await expect(list.locator('.card.domain_card').first()).toBeVisible();
  expect((await selected(list)).sort()).toEqual(expected);
  await go('Итог');
  await button(builder, 'Создать').click();
  await expect(builder).toHaveCount(0);
  await page.reload();
  await expect(button(page.locator('body'), 'Редактировать')).toBeVisible();
});

test.describe('Touch gallery', () => {
  test.use({ hasTouch: true });

  test('GM can compare and read the entire grimoire across viewport changes', async ({ page }) => {
    await openGmGame(page);
    const library = await openGameLibrary(page);
    await selectWorkspaceOption(library, 'Разделы библиотеки', 'Персонажи');
    await button(library, 'Создать героя').tap();
    const builder = page.getByRole('dialog', { name: 'Новый герой', exact: true });
    await selectWorkspaceOption(builder, 'Шаги создания', 'Карты');
    await expect(button(builder, 'Картами')).toHaveCount(0);
    const list = builder.locator('[data-gallery=cards]');
    const book = list.locator('article').filter({ has: page.getByRole('button', { name: 'Книга Авы', exact: true, includeHidden: true }) });
    await button(book, 'Книга Авы').tap();
    const original = await selected(list);
    const pick = button(book, 'Книга Авы');
    for (const [width, height] of [[1280, 800], [390, 844], [320, 640], [844, 390]]) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => list.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBeGreaterThanOrEqual(width <= 560 ? 1 : 2);
      const sizes = () => list.locator('.card').evaluateAll(els => els.map(el => {
        const box = el.getBoundingClientRect();
        return [Math.round(box.width), Math.round(box.height)];
      }));
      await pick.scrollIntoViewIfNeeded();
      const before = await sizes();
      expect(new Set(before.map(size => size.join('x'))).size).toBe(1);
      expect(before[0][0] / before[0][1]).toBeCloseTo(63 / 88, 2);
      expect(await list.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      expect(before[0][0]).toBeGreaterThan(220);
      await expect(book).toContainText('Ледяной шип');
      await expect(book.getByRole('button', { name: /Подробнее/ })).toHaveCount(0);
      await expect.poll(() => book.locator('img').evaluateAll(els => els.length > 0 && els.every(el => el instanceof HTMLImageElement && el.complete && el.naturalWidth > 0))).toBe(true);
      expect(await sizes()).toEqual(before);
      await list.locator('article').last().scrollIntoViewIfNeeded();
      await expect(list.locator('article').last()).toBeInViewport();
      expect(await selected(list)).toEqual(original);
    }
  });
});

test('class summary stays readable while the reader shows full Markdown abilities at either viewport', async ({ page }, info) => {
  await page.goto('/#/local-player');
  await page.getByLabel('Персонаж игрока',{exact:true}).getByRole('button', { name: 'Мои персонажи', exact: true }).click();
  const roster=page.getByRole('dialog',{name:'Библиотека игры'}).getByRole('region',{name:'Мои персонажи'});
  await roster.getByLabel('Доступные материалы').selectOption('all');
  await roster.getByRole('button', { name: 'Создать персонажа', exact: true }).click();
  const builder = page.getByRole('dialog', { name: 'Новый герой' });
  await expect(button(builder, 'Картами')).toHaveCount(0);
  const cards = builder.locator('[data-gallery=class] .class-choice-print');
  await expect.poll(() => cards.count()).toBeGreaterThanOrEqual(13);
  for (const [width, height] of [[1536,900], [390,844]]) {
    await page.setViewportSize({width,height});
    await expect.poll(() => cards.evaluateAll(items => items.every(card => {
      const text = card.querySelector('.text')!;
      const last = card.querySelector('.description')!.lastElementChild!;
      return text.scrollHeight <= text.clientHeight + 1 && last.getBoundingClientRect().bottom < card.getBoundingClientRect().bottom;
    }))).toBe(true);
  }
  await page.setViewportSize({width:1536,height:900});
  const druid = cards.filter({has:page.locator('.title',{hasText:'Друид'})});
  await expect(druid).not.toContainText('Касание Природы');
  await button(builder,'Друид').click();
  const reader=builder.getByRole('region',{name:'Друид',exact:true});
  await expect(reader.getByRole('heading',{name:'Свойства',exact:true})).toBeVisible();
  await expect(reader.getByRole('heading',{name:'Звериная Форма',exact:true})).toHaveCount(1);
  await expect(reader.getByRole('heading',{name:'Касание Природы',exact:true})).toHaveCount(1);
  await expect(reader.locator('.player-library-richtext strong').first()).toBeAttached();
  await expect(reader.locator('.player-library-richtext li').first()).toBeAttached();
  await expect(reader.locator('.player-library-richtext p').first()).toHaveCSS('font-size','12.8px');
  await expect(reader.locator('.player-library-richtext li').first()).toHaveCSS('font-size','12.8px');
  const headings = await reader.locator('.player-library-richtext h5').allTextContents();
  expect(headings.indexOf('Касание Природы')).toBeLessThan(headings.indexOf('Варианты Звериной Формы'));
  await page.screenshot({path:info.outputPath('class-reader.png'),animations:'disabled'});
});

test('class gallery reflows before narrowing the desktop rule reader', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 900 });
  await page.goto('/');
  for (const name of ['Игрок', 'Играть без комнаты', 'Создать персонажа']) await button(page.locator('body'), name).last().click();
  const builder = page.getByRole('dialog', { name: 'Новый герой', exact: true });
  const gallery = builder.locator('[data-gallery=class]');
  await button(gallery, 'Бард').click();
  const reader = builder.getByRole('region', { name: 'Бард', exact: true });
  for (const [width, readerWidth, columns] of [[1920,380,3],[1680,380,3],[1600,380,3],[1440,380,2],[1280,380,2]]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(async () => Math.round((await reader.boundingBox())!.width)).toBe(readerWidth);
    await expect.poll(() => gallery.evaluate(el => {
      const items = Array.from(el.querySelectorAll(':scope > article'), item => item.getBoundingClientRect());
      return items.filter(item => Math.abs(item.top - items[0].top) < 2).length;
    })).toBe(columns);
    expect(await gallery.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect((await gallery.locator('article').first().boundingBox())!.width).toBeLessThanOrEqual(288);
  }
  await page.setViewportSize({ width: 1024, height: 900 });
  await expect(gallery).toBeVisible();
  await expect(reader).toBeHidden();
  await button(gallery, 'Описание класса «Бард»').click();
  await expect(reader).toBeVisible();
  await expect(gallery).toBeHidden();
  await button(builder, 'Закрыть описание').click();
  await expect(gallery).toBeVisible();
});
