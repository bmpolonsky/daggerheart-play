import { test, expect, type Page } from '@playwright/test';
import sharp from 'sharp';
import { readFile } from 'node:fs/promises';
import { installDeterministicP2PTransport } from './game-route-helpers';
import { openGameLibrary } from './tools-helpers';

async function openEditor(page: Page) {
  await page.goto('/#/tools/cards');
  await page.getByRole('button', { name: 'Карточки противников' }).click();
  await expect(page.getByLabel('Карточка противника', { exact: true })).toBeVisible();
}

async function worldRecords(page: Page) {
  return page.evaluate(() => new Promise<{ name: string; id: number; slug: string }[]>((resolve, reject) => {
    const db = indexedDB.open('daggerheart-play-game');
    db.onerror = () => reject(db.error);
    db.onsuccess = () => {
      const tx = db.result.transaction('documents', 'readonly');
      const read = tx.objectStore('documents').get('current-game');
      read.onsuccess = () => {
        const doc = read.result;
        const world = doc?.worlds?.[doc?.activeWorldId] ?? doc;
        resolve(world?.shared?.customContent?.adversaries ?? []);
      };
      read.onerror = () => reject(read.error);
      tx.oncomplete = () => db.result.close();
    };
  }));
}

test('standalone card edits, prints and round-trips without a world', async ({ page }) => {
  await openEditor(page);
  const field = (name: string) => page.getByLabel(name, { exact: true });
  await expect(page.getByRole('button', { name: /в мире «/ })).toHaveCount(0);
  const preview = page.locator('.adversary-paper');
  await field('Название').fill('Лунный следопыт');
  const portrait = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#005577' } }).png().toBuffer();
  await field('Изображение').setInputFiles({ name: 'portrait.png', mimeType: 'image/png', buffer: portrait });
  await expect(preview.locator('img')).toHaveAttribute('src', /^data:image/);
  await field('Тип').selectOption('horde');
  await field('Противников на Рану').fill('3');
  await field('Кость урона').selectOption('0');
  await field('Фиксированный урон').fill('7');
  await field('Ощутимый порог').fill('5');
  await field('Тяжёлый порог').fill('11');
  await page.getByRole('button', { name: 'Добавить', exact: true }).click();
  await field('Название свойства 1').fill('Светляки');
  await field('Текст свойства 1').fill('Освещают тропу.');
  await expect(preview).toContainText('Светляки');
  await expect(preview).not.toContainText(/[·•⋅]/);
  await expect(preview).toContainText('5 / 11');
  await expect(preview).toContainText('7 Физический');
  const json = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Скачать JSON' }).click();
  const bytes = await readFile(await (await json).path());
  expect(JSON.parse(bytes.toString()).adversary.horde_per_hp).toBe(3);
  await page.getByRole('button', { name: 'Новый', exact: true }).click();
  await expect(field('Название')).toHaveValue('');
  await field('Открыть JSON').setInputFiles({ name: 'card.json', mimeType: 'application/json', buffer: bytes });
  await expect(field('Название')).toHaveValue('Лунный следопыт');
  await expect(field('Текст свойства 1')).toHaveValue('Освещают тропу.');
  await expect(preview.locator('img')).toHaveAttribute('src', /^data:image/);
  const png = page.waitForEvent('download');
  await page.getByRole('button', { name: 'PNG', exact: true }).click();
  const image = sharp(await readFile(await (await png).path()));
  expect(await image.metadata()).toMatchObject({ format: 'png', width: 680, height: 950 });
  const pixel = await image.extract({ left: 560, top: 100, width: 1, height: 1 }).raw().toBuffer();
  expect(pixel[2]).toBeGreaterThan(pixel[0]);
  await page.evaluate(() => { window.print = () => document.body.setAttribute('data-print-called','yes'); });
  await page.getByRole('button', { name: 'Печать / PDF' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-print-called', 'yes');
  await page.emulateMedia({ media: 'print' });
  const box = await preview.boundingBox();
  expect(box!.width * 25.4 / 96).toBeCloseTo(63, 1);
  expect(box!.height * 25.4 / 96).toBeCloseTo(88, 1);
  await expect(field('Название')).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.locator('.adversary-workspace').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await field('Текст свойства 1').fill('Лунный свет. '.repeat(500));
  await expect(page.getByRole('button', { name: 'Печать / PDF' })).toBeDisabled();
  await expect(page.getByText(/Текст не помещается/)).toBeVisible();
});

test('separate cards tab updates the same Compendium entity in a disposable world', async ({ page, context }) => {
  // Enter through the lobby so this tab owns a GM workspace on reload.
  await installDeterministicP2PTransport(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Мастер', exact: true }).click();
  await page.getByRole('button', { name: 'Открыть игру', exact: true }).click();
  const library = await openGameLibrary(page);
  await library.getByLabel('Разделы библиотеки').getByRole('button', { name: 'Справочник', exact: true }).click();
  await library.getByLabel('Коллекции справочника').getByRole('button', { name: 'Противники' }).click();
  await library.getByRole('button', { name: 'Создать', exact: true }).click();
  await library.getByLabel('Название', { exact: true }).fill('Лунный дозорный');
  await library.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect.poll(async () => (await worldRecords(page)).map(a => a.name)).toContain('Лунный дозорный');
  const [original] = await worldRecords(page);
  const cards = await context.newPage();
  await openEditor(cards);
  await cards.getByLabel('Открыть противника').selectOption({ label: original.name });
  const name = cards.getByLabel('Название', { exact: true });
  await expect(name).toHaveValue(original.name);
  const staleTab = await context.newPage();
  await openEditor(staleTab);
  await staleTab.getByLabel('Открыть противника').selectOption({ label: original.name });
  await name.fill('Дозорный моста');
  await cards.getByRole('button', { name: /Обновить в мире/ }).click();
  await expect(cards.getByText(/Сохранено в справочнике мира/)).toBeVisible();
  await expect.poll(async () => (await worldRecords(page)).map(a => a.name)).toEqual(['Дозорный моста']);
  expect((await worldRecords(page))[0]).toMatchObject({ id: original.id, slug: original.slug });
  await staleTab.getByLabel('Название', { exact: true }).fill('Устаревшая версия');
  await staleTab.getByRole('button', { name: /Обновить в мире/ }).click();
  await expect(staleTab.getByText(/Запись изменилась/)).toBeVisible();
  await staleTab.close();
  const download = cards.waitForEvent('download');
  await cards.getByRole('button', { name: 'Скачать JSON' }).click();
  const saved = await readFile(await (await download).path());
  await cards.getByRole('button', { name: 'Новый', exact: true }).click();
  await cards.getByLabel('Открыть JSON').setInputFiles({ name: 'world.json', mimeType: 'application/json', buffer: saved });
  await expect(name).toHaveValue('Дозорный моста');
  await cards.getByLabel('Раны', { exact: true }).fill('7');
  await cards.getByRole('button', { name: /Обновить в мире/ }).click();
  await expect(cards.getByText(/Сохранено в справочнике мира/)).toBeVisible();
  await expect.poll(() => worldRecords(page)).toEqual([expect.objectContaining({ id: original.id, slug: original.slug, hp: 7 })]);
  await cards.getByRole('button', { name: 'Новый', exact: true }).click();
  await name.fill('Второй дозорный');
  await cards.getByRole('button', { name: /Добавить в мире/ }).click();
  await expect.poll(async () => (await worldRecords(page)).map(a => a.name).sort()).toEqual(['Второй дозорный', 'Дозорный моста']);
  await page.reload();
  await expect(library).toBeVisible();
  await library.getByLabel('Разделы библиотеки').getByRole('button', { name: 'Справочник', exact: true }).click();
  await library.getByLabel('Коллекции справочника').getByRole('button', { name: 'Противники' }).click();
  await library.getByLabel('Источник материалов').getByRole('button', { name: 'Свои' }).click();
  await expect(library.locator('.player-library-card').filter({ hasText: 'Дозорный моста' })).toHaveCount(1);
});

test('returning from the adversary form keeps the other card types and PNG action', async ({ page }) => {
  await page.goto('/#/tools/cards');
  await page.locator('.template-card').first().click();
  const editor = page.locator('#card-type');
  for (const type of ['ancestry', 'community', 'subclass', 'domain-card']) {
    await editor.selectOption(type);
    await expect(page.locator('.card-preview .card').first()).toHaveClass(new RegExp(type.replace('-', '_')));
  }
  await page.getByRole('button', { name: 'Карточки противников' }).click();
  await page.getByRole('button', { name: 'К шаблонам' }).click();
  await expect(editor).toHaveValue('domain-card');
  const png = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Экспорт PNG' }).click();
  expect((await png).suggestedFilename()).toMatch(/\.png$/);
});
