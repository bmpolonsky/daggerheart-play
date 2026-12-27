import { expect, test } from '@playwright/test';
import { openGameLibrary } from './tools-helpers';
import { installDeterministicP2PTransport } from './game-route-helpers';
import { importPopulatedGame, openFilledGmGame } from './filled-game-helpers';

import { silentFile } from './silent-file';

test.beforeEach(async ({ page }) => {
  await page.route(/\/(mystery|combat|dark-fantasy|lost-autumn|old-tower-inn)-[^/]+\.(ogg|mp3|wav)$/, route =>
    route.fulfill({ contentType: 'audio/wav', body: silentFile('standard', 23).buffer }));
});

test('Bard plays world files locally and keeps the mix when switching GM tabs', async ({ page }, info) => {
  await page.setViewportSize({ width: 1560, height: 960 });
  await installDeterministicP2PTransport(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Мастер', exact: true }).click();
  await page.getByRole('button', { name: 'Открыть игру', exact: true }).click();
  await expect(page.locator('[data-vtt-root]')).toBeVisible();
  await importPopulatedGame(page);
  const tabs = page.getByLabel('Контекст мастера');
  const open = () => tabs.getByRole('button', { name: 'Музыка' }).click();
  await open();
  const panel = page.getByRole('group', { name: 'Бард' });
  const button = (name: string) => panel.getByRole('button', { name, exact: true });
  await button('Добавить').click();
  const dialog = page.getByRole('dialog', { name: 'Выбор файла мира' });
  await dialog.getByLabel('Загрузить файлы мира').setInputFiles([
    silentFile('Старый маяк', 25), silentFile('Горная тропа', 30), silentFile('Тихая заводь', 48)
  ]);
  await dialog.getByRole('button', { name: 'Выбрать Тихая заводь.wav' }).click();
  await expect(panel.getByText('00:48')).toBeVisible();
  const seek = panel.getByRole('slider', { name: 'Перемотка' });
  await expect.poll(async () => Number(await seek.inputValue())).toBeGreaterThan(0.1);
  await button('Пауза').click();
  await seek.fill('17');
  await expect(seek).toHaveValue('17');
  await button('Играть').click();
  await button('Ветер').click();
  await button('Костёр').click();
  await panel.getByLabel('Громкость слоя: Костёр').fill('65');
  await button('Костёр').click();
  await button('Костёр').click();
  await expect(panel.getByLabel('Громкость слоя: Костёр')).toHaveValue('65');
  await tabs.getByRole('button', { name: 'Участники' }).click();
  await open();
  await expect(button('Ветер')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => Number(await seek.inputValue())).toBeGreaterThan(17.1);
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('Bard-Play.png') });
  await button('Повтор трека').click();
  await expect(button('Повтор трека')).toHaveAttribute('aria-pressed', 'false');
  await button('Следующий трек').click();
  await expect(panel.getByText('00:25').or(panel.getByText('00:30'))).toBeVisible();
  await button('Предыдущий трек').click();
  await expect(panel.getByText('00:48')).toBeVisible();
  await panel.getByLabel('Поиск треков').fill('маяк');
  await button('Играть: Старый маяк.wav').click();
  await expect(panel.getByText('00:25')).toBeVisible();
  await button('Выключить звук у себя').click();
  await panel.getByLabel('Громкость у меня').fill('40');
  await button('Остановить всё').click();
  await expect(button('Костёр')).toHaveAttribute('aria-pressed', 'false');
  await expect(button('Ветер')).toHaveAttribute('aria-pressed', 'false');
  await expect(seek).toHaveValue('0');
  await expect(button('Включить звук у себя')).toBeVisible();
  await expect(panel.getByLabel('Громкость у меня')).toHaveValue('40');
  await page.reload();
  await open();
  await expect(button('Включить звук у себя')).toBeVisible();
  await expect(panel.getByLabel('Громкость у меня')).toHaveValue('40');
  await expect(panel.getByRole('region', { name: 'Треки' }).getByRole('button', { name: /^Играть: .*\.wav$/ })).toHaveCount(3);
  await expect(button('Ветер')).toHaveAttribute('aria-pressed', 'false');
});

test('Bard fits mobile and supports ambience without any files', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openFilledGmGame(page);
  await page.getByLabel('Слой интерфейса').getByRole('button', { name: 'Лист' }).click();
  await page.getByLabel('Контекст мастера').getByRole('button', { name: 'Музыка' }).click();
  const panel = page.getByRole('group', { name: 'Бард' });
  await expect(panel.getByRole('region', { name: 'Музыка сцены' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Играть', exact: true })).toBeEnabled();
  await panel.getByRole('button', { name: 'Дождь' }).click();
  await expect(panel.getByRole('button', { name: 'Дождь' })).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByRole('button', { name: 'Остановить всё' })).toBeInViewport();
  expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath('Bard-Mobile.png') });
});

test('audio credits open on demand under About, outside the Bard', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Мастер').click();
  await expect(button('Войти')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('lobby.png') });
  await button('Открыть игру').click();
  await page.getByLabel('Контекст мастера').getByRole('button', { name: 'Музыка' }).click();
  const panel = page.getByRole('group', { name: 'Бард' });
  await expect(panel.getByRole('button', { name: /^Играть: / })).toHaveCount(5);
  await expect(panel.locator('details, a')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('bard.png') });
  const library = await openGameLibrary(page);
  await library.getByLabel('Разделы библиотеки').getByRole('button', { name: 'Настройки' }).click();
  await button('О приложении').click();
  const credits = library.locator('details').filter({ hasText: 'Лицензии звуков и музыки' });
  await expect(credits.locator('a').first()).toBeHidden();
  await credits.locator('summary').click();
  await expect(credits.locator('a')).toHaveCount(24);
  await expect(credits.locator('a[href*="/sounds/"]')).toHaveCount(3);
  await expect(credits.getByText('CC0 1.0', { exact: true })).toHaveCount(4);
  await expect(credits.getByText(/Composed by Jonathan Shaw/)).toBeVisible();
  await expect(credits.getByText(/обработаны и зациклены/)).toBeVisible();
  await expect(credits.getByText(/без изменений/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('licenses.png') });
  await page.reload();
  await expect(credits.locator('summary')).toBeVisible();
});
