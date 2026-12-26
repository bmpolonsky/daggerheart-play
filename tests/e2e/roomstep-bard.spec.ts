import { test, expect, type Page } from '@playwright/test';
import { importPopulatedGame, filledCharacterName } from './filled-game-helpers';
import { listen, status } from './bard-helpers';
import { silentFile } from './silent-file';

test.use({ trace: 'off', video: 'off' });

async function join(page: Page, url: string) {
  await page.goto(url);
  const lobby = page.getByLabel('Лобби игрока');
  await lobby.getByRole('button', { name: new RegExp(filledCharacterName) }).first().click({ timeout: 20000 });
  await lobby.getByRole('button', { name: 'Войти в игру' }).click();
  await expect(page.locator('[data-vtt-root]')).toBeVisible();
}

test('Roomstep plays a quarter-file, pauses, seeks, switches, joins late and respects local mute', async ({ browser }, info) => {
  test.skip(process.env.RUN_ROOMSTEP_E2E !== '1', 'Local relay only');
  test.setTimeout(95000);
  const contexts = await Promise.all([0, 1, 2].map(() => browser.newContext({ viewport: { width: 1560, height: 960 } })));
  let release!: () => void;
  const tail = new Promise<void>(resolve => { release = resolve; });
  let held = false;
  let completed = false;
  let parts = 0;
  for (const context of contexts) await context.route('**/*', async route => {
    const request = route.request();
    if (new URL(request.url()).hostname !== '127.0.0.1') return route.abort();
    if (request.method() === 'POST' && request.url().endsWith('/functions/v1/roomstep')) {
      const body = request.postDataJSON();
      if (body.action === 'upload' && body.part === 1) { held = true; await tail; }
      if (body.action === 'download') {
        parts++;
        if (body.part === 3) completed = true;
      }
    }
    await route.continue();
  });
  const [gm, player, late] = await Promise.all(contexts.map(c => c.newPage()));
  try {
    await listen(gm);
    await listen(player);
    await listen(late, true);
    await gm.goto('/');
    await gm.getByRole('button', { name: 'Мастер', exact: true }).click();
    await gm.getByRole('button', { name: 'Открыть игру', exact: true }).click();
    await expect(gm.locator('[data-vtt-root]')).toBeVisible();
    await importPopulatedGame(gm);
    await gm.getByRole('button', { name: /Сетевая игра:/ }).click();
    const network = gm.getByRole('dialog', { name: 'Сетевая игра' });
    const start = network.getByRole('button', { name: 'Запустить сетевую игру' });
    if (await start.isVisible()) await start.click();
    const link = network.getByRole('textbox', { name: 'Ссылка приглашения' });
    await expect(link).toHaveValue(/^http:\/\/127.0.0.1:\d+\/#\/join\//, { timeout: 15000 });
    const url = await link.inputValue();
    await network.getByRole('button', { name: 'Закрыть', exact: true }).click();
    if (new URL(url).port === '54630') {
      // The local preview offers a second origin for a separate storage partition.
      await player.goto('http://127.0.0.1:54629/');
      await player.getByRole('button', { name: 'Игрок', exact: true }).click();
      await player.getByLabel('Код комнаты').fill(url.split('/').at(-1)!);
      await player.getByRole('button', { name: 'В игру', exact: true }).click();
      await player.getByRole('button', { name: 'Войти в игру', exact: true }).click({ timeout: 15000 });
      await expect(player.locator('[data-vtt-root]')).toBeVisible();
    } else await join(player, url);
    await expect.poll(() => player.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await gm.getByLabel('Контекст мастера').getByRole('button', { name: 'Музыка' }).click();
    const panel = gm.getByRole('group', { name: 'Бард' });
    const button = (name: string) => panel.getByRole('button', { name, exact: true });
    await expect(panel.getByText('За столом')).toBeVisible();
    await button('Добавить').click();
    const dialog = gm.getByRole('dialog', { name: 'Выбор файла мира' });
    await dialog.getByLabel('Загрузить файлы мира').setInputFiles([silentFile('Первый', 196), silentFile('Второй', 39)]);
    await dialog.getByRole('button', { name: 'Выбрать Первый.wav' }).click();
    await expect.poll(() => held, { timeout: 12000 }).toBe(true);
    await expect.poll(async () => (await status(player))[0]?.time, { timeout: 8000 }).toBeGreaterThan(0.2);
    await expect.poll(async () => {
      const [a, b] = await Promise.all([status(gm), status(player)]);
      return Math.abs(a[0].time - b[0].time);
    }, { timeout: 3500 }).toBeLessThan(0.08);
    const first = await status(player);
    expect(first).toMatchObject([{ prefix: true, paused: false, duration: 196 }]);
    expect(parts).toBe(1);
    const [master, listener] = await Promise.all([status(gm), status(player)]);
    const drift = Math.abs(master[0].time - listener[0].time);
    console.log('First of four parts, measured clock difference (ms)', Math.round(drift * 1000));
    expect(drift).toBeLessThan(0.12);
    await button('Пауза').click();
    await expect.poll(async () => (await status(player))[0]?.paused).toBe(true);
    await panel.getByLabel('Перемотка').fill('8');
    await expect.poll(async () => (await status(player))[0]?.time).toBeCloseTo(8, 1);
    await panel.getByLabel('Перемотка').fill('120');
    await expect.poll(async () => (await status(player))[0]?.time).toBeCloseTo(120, 1);
    await button('Играть').click();
    await expect.poll(async () => (await status(player))[0]?.paused).toBe(false);
    await player.getByLabel('Громкость у меня').fill('40');
    await player.getByRole('button', { name: 'Выключить звук у себя' }).click();
    await button('Играть: Второй.wav').click();
    await expect.poll(async () => (await status(player))[0]?.duration).toBe(39);
    expect(completed).toBe(false);
    release();
    await expect.poll(() => completed).toBe(true);
    await join(late, url);
    await late.getByRole('button', { name: 'Включить звук', exact: true }).click();
    await expect.poll(async () => (await status(late))[0]?.time).toBeGreaterThan(0.2);
    await expect.poll(async () => {
      const [a, b] = await Promise.all([status(gm), status(late)]);
      return Math.abs(a[0].time - b[0].time);
    }).toBeLessThan(0.12);
    expect(await status(player)).toMatchObject([{ duration: 39, paused: false, muted: true }]);
    expect((await status(player))[0].volume).toBeCloseTo(0.28);
    expect(await status(gm)).toMatchObject([{ duration: 39, muted: false }]);
    expect(await status(late)).toMatchObject([{ duration: 39, muted: false }]);
    await button('Пауза').click();
    await panel.getByLabel('Перемотка').fill('13');
    await expect.poll(async () => (await status(player))[0]?.time).toBeCloseTo(13, 1);
    const downloaded = parts;
    await player.reload();
    await expect.poll(() => status(player), { timeout: 15000 })
      .toMatchObject([{ paused: true, muted: true, duration: 39, time: 13 }]);
    expect(parts).toBe(downloaded);
    await button('Играть').click();
    await expect.poll(async () => (await status(player))[0]?.time).toBeGreaterThan(13);
    await button('Ветер').click();
    await expect.poll(() => status(late)).toHaveLength(2);
    await expect.poll(() => status(player)).toHaveLength(2);
    expect((await status(player)).every(v => v.muted)).toBe(true);
    await gm.screenshot({ path: info.outputPath('gm.png') });
    await player.screenshot({ path: info.outputPath('guest.png') });
    await button('Остановить всё').click();
    for (const guest of [player, late]) await expect.poll(() => status(guest)).toHaveLength(0);
  } finally {
    release();
    await Promise.all(contexts.map(c => c.close()));
  }
});
