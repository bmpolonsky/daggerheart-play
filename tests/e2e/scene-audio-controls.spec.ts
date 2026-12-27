import { listen } from './bard-helpers';
import { expect, test } from '@playwright/test';
import { openGameLibrary, waitForStoredMarker } from './tools-helpers';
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
  await expect(panel.getByText('В игре', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('bard.png') });
  const library = await openGameLibrary(page);
  await library.getByLabel('Разделы библиотеки').getByRole('button', { name: 'Настройки' }).click();
  await button('О приложении').click();
  const credits = library.locator('details').filter({ hasText: 'Лицензии звуков и музыки' });
  await expect(credits.locator('a').first()).toBeHidden();
  await credits.locator('summary').click();
  await expect(credits.locator('a')).toHaveCount(15);
  await expect(credits.locator('a[href*="/sounds/"]')).toHaveCount(0);
  await expect(credits.getByText('CC0 1.0', { exact: true })).toHaveCount(1);
  await expect(credits.getByText(/Composed by Jonathan Shaw/)).toBeVisible();
  await expect(credits.getByText(/созданы в Sound/)).toBeVisible();
  for (const title of ['W2b-Hills', 'Rain-C-Lower', 'F3b-Calm']) await expect(credits).toContainText(title);
  await expect(credits.getByText(/без изменений/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('licenses.png') });
  await page.reload();
  await expect(credits.locator('summary')).toBeVisible();
});

test('hiding bundled resources keeps playback and custom music across picker changes', async ({ page }, info) => {
  await installDeterministicP2PTransport(page);
  await page.goto('/');
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('Мастер');
  await click('Открыть игру');
  const open = () => page.getByLabel('Контекст мастера').getByRole('button', { name: 'Музыка' }).click();
  await open();
  const bard = page.getByRole('group', { name: 'Бард' });
  const dialog = page.getByRole('dialog', { name: 'Выбор файла мира' });
  const toggle = dialog.getByRole('checkbox', { name: 'Показывать встроенные ресурсы' });
  const add = () => bard.getByRole('button', { name: 'Добавить' }).click();
  await add();
  await expect(toggle).toBeChecked();
  await expect(dialog.getByRole('button', { name: /^Выбрать / })).toHaveCount(5);
  await dialog.getByRole('button', { name: 'Выбрать Таверна' }).click();
  const player = bard.getByRole('region', { name: 'Музыка сцены' });
  await expect(player).toContainText('Сейчас играет');
  await add();
  await toggle.uncheck();
  await expect(dialog.getByText('Доступно файлов для всех игр мира: 0')).toBeVisible();
  await page.screenshot({ path: info.outputPath('empty.png') });
  await click('Закрыть выбор файла');
  await expect(player).toContainText('Таверна');
  await expect(player).toContainText('Сейчас играет');
  await expect(bard.getByRole('button', { name: /^Пауза: / })).toHaveCount(0);
  await player.getByRole('button', { name: 'Пауза' }).click();
  await player.getByRole('button', { name: 'Играть', exact: true }).click();
  await add();
  await dialog.getByLabel('Загрузить файлы мира').setInputFiles(silentFile('Проверка', 10));
  await expect(dialog.getByRole('button', { name: 'Выбрать Проверка.wav' })).toBeVisible();
  await click('Закрыть выбор файла');
  await player.getByRole('button', { name: 'Следующий трек' }).click();
  await expect(player).toContainText('Проверка');
  // A reload before autosave intentionally opens the draft recovery dialog.
  await waitForStoredMarker(page, 'Проверка.wav');
  await page.reload();
  await open();
  await expect(bard.getByRole('button', { name: /^Играть: / })).toHaveCount(1);
  await add();
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await expect(dialog.getByRole('button', { name: /^Выбрать / })).toHaveCount(6);
  await page.screenshot({ path: info.outputPath('audio.png') });
});

test('Bard repeats a complete import on one audio node, then stops at the end with repeat off', async ({ page }) => {
  await listen(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Мастер').click();
  await button('Открыть игру').click();
  await page.getByLabel('Контекст мастера').getByRole('button', { name: 'Музыка' }).click();
  const panel = page.getByRole('group', { name: 'Бард' });
  await panel.getByRole('button', { name: 'Добавить', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Выбор файла мира' });
  await picker.getByLabel('Загрузить файлы мира').setInputFiles(silentFile('Цикл', 1));
  await picker.getByRole('button', { name: 'Выбрать Цикл.wav' }).click();
  const source = await page.waitForFunction(() => (window as any).loopNodes().find(
    (node: AudioBufferSourceNode) => node.loop && node.buffer?.duration === 1 && node.context.state === 'running'
  ) as AudioBufferSourceNode);
  const start = await source.evaluate(node => node.context.currentTime);
  await expect.poll(() => source.evaluate(node => node.context.currentTime)).toBeGreaterThan(start + 2);
  expect(await source.evaluate(node => (window as any).loopNodes().length === 1 && (window as any).loopNodes()[0] === node)).toBe(true);
  await button('Повтор трека').click();
  await expect(panel.getByRole('button', { name: 'Играть', exact: true })).toBeVisible();
  await expect(panel.getByLabel('Перемотка')).toHaveValue('0');
});
