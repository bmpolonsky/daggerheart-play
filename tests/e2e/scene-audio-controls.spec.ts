import { listen } from './bard-helpers';
import { expect, test } from '@playwright/test';
import { openGameLibrary, waitForStoredMarker, selectWorkspaceOption } from './tools-helpers';
import { installDeterministicP2PTransport } from './game-route-helpers';
import { importPopulatedGame, openFilledGmGame } from './filled-game-helpers';

import { silentFile } from './silent-file';

test.beforeEach(async ({ page }) => {
  await page.route(/\/bard-[A-Za-z0-9]+-[^/]+\.mp3$/, route =>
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
  await button('Настроить').click();
  const dialog = page.getByRole('dialog', { name: 'Фонотека Барда' });
  await dialog.getByLabel('Загрузить файлы мира').setInputFiles([
    silentFile('Старый маяк', 25), silentFile('Горная тропа', 30), silentFile('Тихая заводь', 48)
  ]);
  await expect(dialog.getByRole('checkbox', { name: 'Тихая заводь.wav' })).toBeChecked();
  await dialog.getByRole('button', { name: 'Готово' }).click();
  await panel.getByRole('button', { name: 'Играть: Тихая заводь.wav' }).click();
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
  const personal = () => page.getByRole('button', { name: 'Звук стола', exact: true }).click();
  await expect(panel.getByLabel('Громкость для всех')).toHaveValue('100');
  await personal();
  await page.getByRole('button', { name: 'Выключить звук у себя' }).click();
  await page.getByLabel('Громкость у меня').fill('40');
  await button('Остановить всё').click();
  await expect(button('Костёр')).toHaveAttribute('aria-pressed', 'false');
  await expect(button('Ветер')).toHaveAttribute('aria-pressed', 'false');
  await expect(seek).toHaveValue('0');
  await personal();
  await expect(page.getByRole('button', { name: 'Включить звук у себя' })).toBeVisible();
  await expect(page.getByLabel('Громкость у меня')).toHaveValue('40');
  await page.reload();
  await open();
  await personal();
  await expect(page.getByRole('button', { name: 'Включить звук у себя' })).toBeVisible();
  await expect(page.getByLabel('Громкость у меня')).toHaveValue('40');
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
  await panel.getByRole('button', { name: 'Настроить' }).click();
  const library = page.getByRole('dialog', { name: 'Фонотека Барда' });
  await library.getByLabel('Загрузить файлы мира').setInputFiles([silentFile('Горная тропа', 90), silentFile('На причале', 62)]);
  await library.getByRole('checkbox', { name: 'Штурм' }).uncheck();
  await library.getByRole('button', { name: 'Прослушать На причале.wav' }).click();
  await expect(library.getByText('01:02')).toBeVisible();
  await library.getByLabel('Перемотка прослушивания').fill('24');
  await library.locator('footer button').click();
  await expect(library.locator('audio')).toHaveJSProperty('paused', true);
  await expect(library.getByRole('button', { name: 'Готово' })).toBeInViewport();
  expect(await library.locator('section').first().evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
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
  await expect(panel.getByRole('button', { name: /^Играть: / })).toHaveCount(21);
  await expect(panel.locator('details, a')).toHaveCount(0);
  await expect(panel.getByText('В игре', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('bard.png') });
  const library = await openGameLibrary(page);
  await selectWorkspaceOption(library, 'Разделы библиотеки', 'Настройки');
  await button('О приложении').click();
  const source = library.getByRole('link', { name: 'Исходный код на GitHub' });
  await expect(source).toBeVisible();
  await expect(source).toHaveAttribute('href', 'https://github.com/bmpolonsky/daggerheart-play');
  const credits = library.locator('details').filter({ hasText: 'Лицензии звуков и музыки' });
  await expect(credits.locator('a').first()).toBeHidden();
  await credits.locator('summary').click();
  await expect(credits.locator('a')).toHaveCount(24);
  await expect(credits.locator('a[href*="/poema2/"]')).toBeVisible();
  await expect(credits.locator('li')).toHaveCount(8);
  for (const credit of await credits.locator('li').all()) {
    await expect(credit.locator('a[href^="https://"]')).toHaveCount(3);
  }
  await expect(credits.locator('a[href*="/sounds/"]')).toHaveCount(0);
  await expect(credits.getByText('CC0 1.0', { exact: true })).toHaveCount(1);
  await expect(credits.getByText(/Composed by Jonathan Shaw/)).toBeVisible();
  await expect(credits).not.toContainText(/Sound|Окружение|W2b-Hills|Rain-C-Lower|F3b-Calm/);
  await expect(credits).toContainText(/выровняли громкость.*MP3/);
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
  const dialog = page.getByRole('dialog', { name: 'Фонотека Барда' });
  const add = () => bard.getByRole('button', { name: 'Настроить' }).click();
  const player = bard.getByRole('region', { name: 'Музыка сцены' });
  await click('Играть: Таверна');
  await add();
  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(21);
  for (const box of await dialog.getByRole('checkbox').all()) await box.uncheck();
  await dialog.getByRole('button', { name: 'Готово' }).click();
  await expect(player).toContainText('Таверна');
  await expect(player).toContainText('Сейчас играет');
  await expect(bard.getByRole('button', { name: /^Пауза: / })).toHaveCount(0);
  await add();
  await dialog.getByLabel('Загрузить файлы мира').setInputFiles(silentFile('Проверка', 10));
  await expect(dialog.getByRole('checkbox', { name: 'Проверка.wav' })).toBeChecked();
  await dialog.getByRole('button', { name: 'Готово' }).click();
  await player.getByRole('button', { name: 'Следующий трек' }).click();
  await expect(player).toContainText('Проверка');
  await waitForStoredMarker(page, 'Проверка.wav');
  await page.reload();
  await open();
  await expect(bard.getByRole('button', { name: /^Играть: / })).toHaveCount(1);
  await add();
  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(1);
  await dialog.getByRole('checkbox', { name: 'Таверна' }).check();
  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(2);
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
  await panel.getByRole('button', { name: 'Настроить', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Фонотека Барда' });
  await picker.getByLabel('Загрузить файлы мира').setInputFiles(silentFile('Цикл', 1));
  await expect(picker.getByRole('checkbox', { name: 'Цикл.wav' })).toBeChecked();
  await picker.getByRole('button', { name: 'Готово' }).click();
  expect(await page.evaluate(() => (window as any).loopNodes().length)).toBe(0);
  await panel.getByRole('button', { name: 'Играть: Цикл.wav' }).click();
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

test('Bard imports eligible PCM as seekable WebM and keeps the final partial Opus frame', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Other engines may retain the source file');
  await listen(page);
  await page.goto('/#/game');
  await page.getByLabel('Контекст мастера').getByRole('button', { name: 'Музыка' }).click();
  const panel = page.getByRole('group', { name: 'Бард' });
  await panel.getByRole('button', { name: 'Настроить' }).click();
  const library = page.getByRole('dialog', { name: 'Фонотека Барда' });
  const file = silentFile('Импорт', 37);
  file.buffer.writeUInt32LE(48000, 24);
  file.buffer.writeUInt32LE(48000, 28);
  await library.getByLabel('Загрузить файлы мира').setInputFiles(file);
  await expect(library.getByRole('checkbox', { name: 'Импорт.webm' })).toBeChecked();
  await library.getByLabel('Загрузить файлы мира').setInputFiles(file);
  await expect(library.getByRole('button', { name: 'Загрузить', exact: true })).toBeEnabled();
  await expect(library.getByRole('checkbox', { name: 'Импорт.webm' })).toHaveCount(1);
  await library.getByRole('button', { name: 'Прослушать Импорт.webm' }).click();
  const seek = library.getByLabel('Перемотка прослушивания');
  await expect(seek).toBeEnabled();
  await seek.fill('3');
  await expect.poll(() => library.locator('audio').evaluate((el: HTMLAudioElement) => el.seeking ? 0 : el.currentTime)).toBeGreaterThanOrEqual(3);
  await library.getByRole('button', { name: 'Готово' }).click();
  await panel.getByRole('button', { name: 'Играть: Импорт.webm' }).click();
  await expect.poll(() => page.evaluate(() => {
    const source: AudioBufferSourceNode | undefined = (window as any).loopNodes()[0];
    return source?.buffer && Math.round(source.buffer.duration * 48000);
  })).toBe(file.buffer.length - 44);
});

test('cancelling a Bard import keeps only finished files', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Requires WebCodecs');
  await listen(page);
  await page.goto('/#/game');
  await page.getByLabel('Контекст мастера').getByRole('button', { name: 'Музыка' }).click();
  await page.getByRole('group', { name: 'Бард' }).getByRole('button', { name: 'Настроить' }).click();
  const library = page.getByRole('dialog', { name: 'Фонотека Барда' });
  const long = silentFile('Второй', 720);
  long.buffer.writeUInt32LE(48000, 24);
  long.buffer.writeUInt32LE(48000, 28);
  // Cancel on the first progress update, independent of encoder speed.
  await library.evaluate(dialog => {
    const observer = new MutationObserver(() => {
      const progress = dialog.querySelector('progress');
      if (!progress?.value || !dialog.textContent?.includes('Второй.wav')) return;
      observer.disconnect();
      dialog.querySelector<HTMLButtonElement>('[aria-label="Отменить импорт"]')?.click();
    });
    observer.observe(dialog, { attributes: true, childList: true, subtree: true });
  });
  await library.getByLabel('Загрузить файлы мира').setInputFiles([silentFile('Первый', 1), long, silentFile('Третий', 2)]);
  await expect(library.getByRole('checkbox', { name: 'Первый.wav' })).toBeChecked();
  await expect(library.getByRole('button', { name: 'Загрузить', exact: true })).toBeEnabled();
  await expect(library.getByRole('progressbar')).toHaveCount(0);
  await expect(library.getByRole('checkbox', { name: /Второй|Третий/ })).toHaveCount(0);
});

test('a full asset store preserves the previous scene track across reload', async ({ page }) => {
  await installDeterministicP2PTransport(page);
  await page.goto('/#/game');
  const library = await openGameLibrary(page);
  await selectWorkspaceOption(library, 'Разделы библиотеки', 'Сцены');
  const music = library.getByLabel('Параметры сцены').getByRole('button', { name: 'Музыка' });
  await music.click();
  const picker = library.getByRole('region', { name: 'Музыка' });
  const chooser = page.getByRole('dialog', { name: 'Выбор файла мира' });
  const input = chooser.getByLabel('Загрузить файлы мира');
  await picker.getByRole('button', { name: 'Выбрать трек' }).click();
  await input.setInputFiles(silentFile('Первый', 2));
  await chooser.getByRole('button', { name: 'Выбрать Первый.wav' }).click();
  await expect(picker).toContainText('Первый.wav');
  await waitForStoredMarker(page, 'Первый.wav');
  await page.evaluate(() => {
    for (const method of ['add', 'put'] as const) {
      const write = IDBObjectStore.prototype[method];
      IDBObjectStore.prototype[method] = function (...args) {
        if (this.name === 'assets') throw new DOMException('Storage full', 'QuotaExceededError');
        return write.apply(this, args);
      };
    }
  });
  const change = picker.getByRole('button', { name: 'Сменить трек' });
  await change.click();
  await input.setInputFiles(silentFile('Второй', 3));
  await expect(chooser.getByRole('alert')).toContainText('Не удалось загрузить аудио');
  await chooser.getByRole('button', { name: 'Закрыть выбор файла' }).click();
  await expect(picker).toContainText('Первый.wav');
  await page.reload();
  await music.click();
  await expect(picker).toContainText('Первый.wav');
  await change.click();
  await expect(chooser.getByRole('button', { name: 'Выбрать Первый.wav' })).toBeVisible();
  await expect(chooser.getByText('Второй.wav', { exact: true })).toHaveCount(0);
});
