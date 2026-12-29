import { openGameLibrary } from './tools-helpers';
import { probeRoomstep } from './roomstep-probe';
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

async function openBardRoom(gm: Page, preload = true) {
  await gm.goto('/');
  await gm.getByRole('button', { name: 'Мастер', exact: true }).click();
  await gm.getByRole('button', { name: 'Открыть игру', exact: true }).click();
  await expect(gm.locator('[data-vtt-root]')).toBeVisible();
  await importPopulatedGame(gm);
  await gm.getByRole('button', { name: /Сетевая игра:/ }).click();
  const network = gm.getByRole('dialog', { name: 'Сетевая игра' });
  const start = network.getByRole('button', { name: 'Запустить сетевую игру' });
  if (await start.isVisible()) {
    if (!preload) await network.getByRole('checkbox', { name: 'Загрузить медиа заранее' }).uncheck();
    await start.click();
  }
  const link = network.getByRole('textbox', { name: 'Ссылка приглашения' });
  await expect(link).toHaveValue(/^http:\/\/127.0.0.1:\d+\/#\/join\//, { timeout: 15000 });
  const url = await link.inputValue();
  await network.getByRole('button', { name: 'Закрыть', exact: true }).click();
  return url;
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
  let uploads = 0;
  const substitute = silentFile('standard', 23);
  for (const context of contexts) await context.route('**/*', async route => {
    const request = route.request();
    if (new URL(request.url()).hostname !== '127.0.0.1') return route.abort();
    if (/\/(wind-hills|rain-lower|fire-calm)-[^/]+\.mp3$/.test(request.url())) return route.continue();
    if (/\.(ogg|mp3|wav)(\?|$)/.test(request.url())) {
      const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers().range ?? '');
      const size = substitute.buffer.byteLength;
      const start = Number(range?.[1] ?? 0);
      const end = Math.min(size - 1, Number(range?.[2] || size - 1));
      if (start > end) return route.fulfill({ status: 416, headers: { 'Content-Range': 'bytes */' + size } });
      const headers: Record<string, string> = { 'Accept-Ranges': 'bytes' };
      if (range) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
      return route.fulfill({ status: range ? 206 : 200, contentType: substitute.mimeType, headers,
        body: substitute.buffer.subarray(start, end + 1) });
    }
    await route.continue();
  });
  for (const context of contexts) await probeRoomstep(context, async body => {
    if (body.action === 'upload') uploads++;
    if (body.action === 'upload' && body.part === 1) { held = true; await tail; }
    if (body.action === 'download') {
      parts++;
      if (body.part === 3) completed = true;
    }
  });
  const [gm, player, late] = await Promise.all(contexts.map(c => c.newPage()));
  try {
    await listen(gm);
    await listen(player);
    await listen(late, true);
    const url = await openBardRoom(gm, false);
    if (!process.env.ROOMSTEP_QA_PORT && new URL(url).port === '54650') {
      // The local preview offers a second origin for a separate storage partition.
      await player.goto('http://127.0.0.1:54649/');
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
    await expect(panel.locator('details, a')).toHaveCount(0);
    await panel.getByLabel('Поиск треков').fill('torone');
    await expect(panel.getByRole('button', { name: /^Играть: / })).toHaveCount(4);
    await panel.getByLabel('Поиск треков').fill('');
    await button('Настроить').click();
    const dialog = gm.getByRole('dialog', { name: 'Фонотека Барда' });
    await dialog.getByLabel('Загрузить файлы мира').setInputFiles([silentFile('Первый', 196), silentFile('Второй', 39)]);
    await expect(dialog.getByRole('checkbox', { name: 'Первый.wav' })).toBeChecked();
    await dialog.getByRole('button', { name: 'Готово' }).click();
    await panel.getByRole('button', { name: 'Играть: Первый.wav' }).click();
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
    const sound = (page: Page) => page.getByRole('button', { name: 'Звук стола', exact: true });
    await sound(player).click();
    await player.getByLabel('Громкость у меня').fill('40');
    await player.getByRole('button', { name: 'Выключить звук у себя' }).click();
    await button('Играть: Второй.wav').click();
    await expect.poll(async () => (await status(player))[0]?.duration).toBe(39);
    expect(completed).toBe(false);
    release();
    await expect.poll(() => completed).toBe(true);
    await panel.getByLabel('Громкость для всех').fill('50');
    await panel.getByLabel('Громкость музыки').fill('60');
    await sound(gm).click();
    await gm.getByLabel('Громкость у меня').fill('25');
    await expect.poll(async () => (await status(player))[0]?.volume).toBeCloseTo(0.12);
    await expect(sound(player)).toHaveAttribute('title', /звучит.*выключено/);
    await join(late, url);
    await late.getByRole('button', { name: 'Включить звук', exact: true }).click();
    await expect.poll(async () => (await status(late))[0]?.time).toBeGreaterThan(0.2);
    await expect.poll(async () => {
      const [a, b] = await Promise.all([status(gm), status(late)]);
      return Math.abs(a[0].time - b[0].time);
    }).toBeLessThan(0.12);
    expect(await status(player)).toMatchObject([{ duration: 39, paused: false, muted: true }]);
    expect((await status(player))[0].volume).toBeCloseTo(0.12);
    expect((await status(gm))[0].volume).toBeCloseTo(0.075);
    expect((await status(late))[0].volume).toBeCloseTo(0.24);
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
    expect((await status(player))[0].volume).toBeCloseTo(0.12);
    await button('Играть').click();
    await expect.poll(async () => (await status(player))[0]?.time).toBeGreaterThan(13);
    await button('Ветер').click();
    await expect.poll(() => status(late)).toHaveLength(2);
    await expect.poll(() => status(player)).toHaveLength(2);
    expect((await status(player)).every(v => v.muted)).toBe(true);
    for (const guest of [gm, player, late]) {
      await expect.poll(async () => (await status(guest))[1]?.time).toBeGreaterThan(0.05);
      expect((await status(guest))[1].duration).toBeCloseTo(20, 0);
      expect((await status(guest))[0].time).toBeGreaterThan(13);
    }
    await panel.getByLabel('Громкость слоя: Ветер').fill('30');
    for (const [guest, personal] of [[gm, 0.25], [player, 0.4], [late, 0.8]] as const) {
      await expect.poll(async () => (await status(guest))[1]?.volume).toBeCloseTo(0.5 * 0.3 * personal);
    }
    await sound(player).click();
    await expect(player.getByLabel('Личный звук')).not.toContainText('Второй');
    await gm.screenshot({ path: info.outputPath('gm.png') });
    await player.screenshot({ path: info.outputPath('guest.png') });
    await button('Остановить всё').click();
    for (const guest of [player, late]) await expect.poll(() => status(guest)).toHaveLength(0);
    await expect(sound(player)).toHaveAttribute('title', /тихо/);
    const transfers = { uploads, parts };
    await button('Играть: Путешествие').click();
    for (const guest of [gm, player, late]) {
      await expect.poll(() => status(guest)).toMatchObject([{ duration: 23, paused: false }]);
      expect(await guest.evaluate(() => (window as any).musicFetches.at(-1))).toMatch(/\/bard-J2-.*\.mp3$/);
    }
    await button('Пауза').click();
    await panel.getByLabel('Перемотка').fill('9');
    for (const guest of [gm, player, late]) {
      await expect.poll(() => status(guest)).toMatchObject([{ paused: true, time: 9 }]);
    }
    await button('Следующий трек').click();
    for (const guest of [player, late]) {
      await expect.poll(() => guest.evaluate(() => (window as any).musicFetches.at(-1))).toMatch(/\/bard-M18-.*\.mp3$/);
      await expect.poll(() => status(guest)).toMatchObject([{ duration: 23, paused: false }]);
    }
    expect((await status(player))[0].muted).toBe(true);
    expect({ uploads, parts }).toEqual(transfers);
    await gm.screenshot({ path: info.outputPath('standard.png') });
    await button('Остановить всё').click();
  } finally {
    release();
    await Promise.all(contexts.map(c => c.close()));
  }
});

test('Nature loops play through their own boundaries without music, with a synchronized late join', async ({ browser }, info) => {
  test.skip(process.env.RUN_ROOMSTEP_E2E !== '1', 'Local relay only');
  test.setTimeout(95000);
  const contexts = await Promise.all([0, 1].map(() => browser.newContext({ viewport: { width: 1560, height: 960 } })));
  const received: string[] = [];
  for (const context of contexts) await context.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname !== '127.0.0.1') return route.abort();
    if (request.resourceType() === 'media' && !/\/(wind-hills|rain-lower|fire-calm)-[^/]+\.mp3$/.test(url.pathname))
      return route.abort();
    if (request.method() === 'POST' && url.pathname.endsWith('/functions/v1/roomstep')) {
      const action = request.postDataJSON().action;
      if (action === 'upload' || action === 'download') received.push(action);
    }
    return route.continue();
  });
  const [gm, late] = await Promise.all(contexts.map(c => c.newPage()));
  try {
    await listen(gm);
    await listen(late);
    const url = await openBardRoom(gm);
    await gm.getByLabel('Контекст мастера').getByRole('button', { name: 'Музыка' }).click();
    const panel = gm.getByRole('group', { name: 'Бард' });
    const button = (name: string) => panel.getByRole('button', { name, exact: true });
    for (const name of ['Ветер', 'Дождь', 'Костёр']) await button(name).click();
    await panel.getByLabel('Громкость слоя: Дождь').fill('44');
    await expect.poll(async () => (await status(gm)).filter(v => v.time > 0.15 && !v.paused && !v.error)).toHaveLength(3);
    await gm.screenshot({ path: info.outputPath('nature.png') });
    const durations = (await status(gm)).map(v => Math.round(v.duration));
    expect(durations).toEqual([20, 30, 23]);
    // Tap each live loop for a full cycle, with no seeks or accelerated clock.
    // Check actual PCM across the wrap, not just a modulo time calculation.
    const cycles = await gm.evaluate(async () => {
      const voices: AudioBufferSourceNode[] = (window as any).loopNodes();
      const context = voices[0].context as AudioContext;
      const module = URL.createObjectURL(new Blob([`
        class LoopMeter extends AudioWorkletProcessor {
          frames = 0; run = 0; longest = 0;
          process([input]) {
            if (!input[0]) return true;
            for (const v of input[0]) {
              this.run = v === 0 ? this.run + 1 : 0;
              this.longest = Math.max(this.longest, this.run);
            }
            this.frames += input[0].length;
            if (this.frames % sampleRate < 128)
              this.port.postMessage({ frames: this.frames, longest: this.longest });
            return true;
          }
        }
        registerProcessor('loop-meter', LoopMeter);
      `], { type: 'text/javascript' }));
      try { await context.audioWorklet.addModule(module); } finally { URL.revokeObjectURL(module); }
      return Promise.all(voices.map(source => new Promise<{ frames: number; longest: number; rate: number }>(resolve => {
        const meter = new AudioWorkletNode(context, 'loop-meter');
        meter.port.onmessage = ({ data }) => {
          if (data.frames <= source.buffer!.length) return;
          source.disconnect(meter);
          meter.disconnect();
          meter.port.close();
          resolve({ ...data, rate: context.sampleRate });
        };
        source.connect(meter).connect(context.destination);
      })));
    });
    console.log('Rendered Sound loops', JSON.stringify(cycles));
    for (const cycle of cycles) expect(cycle.longest).toBeLessThan(cycle.rate * 0.001);
    await join(late, url);
    await expect.poll(async () => (await status(late)).filter(v => v.time > 0.05 && !v.paused && !v.error)).toHaveLength(3);
    const [a, b] = await Promise.all([status(gm), status(late)]);
    const drift = a.map((v, i) => {
      const delta = Math.abs(v.time - b[i].time);
      return Math.min(delta, v.duration - delta);
    });
    console.log('Nature late join differences in ms', drift.map(d => Math.round(d * 1000)));
    await late.waitForTimeout(2000);
    const [c,d] = await Promise.all([status(gm),status(late)]);
    console.log('AMBIENT', JSON.stringify(c.map((v,i) => Math.round((v.time-d[i].time)*1000))));
    console.log('LOOP_EVENTS', JSON.stringify(await Promise.all([gm,late].map(page => page.evaluate(() => (window as any).audioEvents)))));
    expect(Math.max(...drift)).toBeLessThan(0.35);
    expect(b[1].volume).toBeCloseTo(0.8 * 0.44);
    await late.getByRole('button', { name: 'Звук стола' }).click();
    await late.getByLabel('Громкость у меня').fill('40');
    await late.getByRole('button', { name: 'Выключить звук у себя' }).click();
    expect((await status(late)).every(v => v.muted)).toBe(true);
    expect((await status(gm)).every(v => !v.muted)).toBe(true);
    await button('Дождь').click();
    await expect.poll(async () => (await status(late)).map(v => Math.round(v.duration))).toEqual([20, 23]);
    await button('Дождь').click();
    await expect.poll(async () => (await status(late)).map(v => Math.round(v.duration))).toEqual([20, 23, 30]);
    expect((await status(late))[2].volume).toBeCloseTo(0.4 * 0.44);
    expect((await status(late))[2].muted).toBe(true);
    await late.getByRole('button', { name: 'Включить звук у себя' }).click();
    await gm.getByRole('button', { name: 'Звук стола' }).click();
    await gm.getByRole('button', { name: 'Выключить звук у себя' }).click();
    expect((await status(late)).every(v => !v.muted)).toBe(true);
    expect((await status(gm)).every(v => v.muted)).toBe(true);
    expect(received).toEqual([]);
    await button('Остановить всё').click();
    await expect.poll(() => status(late)).toHaveLength(0);
    expect(await status(gm)).toHaveLength(0);
  } finally {
    await Promise.all(contexts.map(c => c.close()));
  }
});

test('Roomstep resumes after seek beyond a stalled prefix', async ({ browser }) => {
  test.skip(!process.env.ROOMSTEP_QA_PORT, 'Only via local QA runner');
  test.setTimeout(60000);
  const contexts = await Promise.all([0, 1].map(() => browser.newContext({ viewport: {width:1560,height:960} })));
  let release!: () => void;
  const tail = new Promise<void>(resolve => { release = resolve; });
  let held = false;
  let downloads = 0;
  try {
    for (const context of contexts) {
      await context.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
      await probeRoomstep(context, async body => {
        if (body.action === 'upload' && body.part === 1) { held = true; await tail; }
        if (body.action === 'download') downloads++;
      });
    }
    const [gm, p] = await Promise.all(contexts.map(c => c.newPage()));
    await listen(gm);
    await listen(p);
    await join(p, await openBardRoom(gm));
    await gm.getByLabel('Контекст мастера').getByRole('button', { name: 'Музыка' }).click();
    const panel = gm.getByRole('group', { name: 'Бард' });
    await panel.getByRole('button', { name:'Настроить', exact:true }).click();
    const dialog = gm.getByRole('dialog', { name: 'Фонотека Барда' });
    await dialog.getByLabel('Загрузить файлы мира').setInputFiles(silentFile('Stall',196));
    await expect(dialog.getByRole('checkbox', { name: 'Stall.wav' })).toBeChecked();
    await dialog.getByRole('button', { name: 'Готово' }).click();
    await panel.getByRole('button', { name: 'Играть: Stall.wav' }).click();
    await expect.poll(() => held, {timeout:10000}).toBe(true);
    await expect.poll(() => downloads, {timeout:10000}).toBe(1);
    await panel.getByLabel('Перемотка').fill('120');
    await expect.poll(async () => (await status(gm))[0]?.time).toBeGreaterThanOrEqual(120);
    await p.waitForTimeout(3500); // deliberately hold the missing range while the GM advances
    const stalled = (await status(p))[0];
    expect(downloads).toBe(1);
    const start = Date.now();
    release();
    await expect.poll(async () => (await status(p))[0]?.time, {timeout:15000}).toBeGreaterThan(121);
    await p.waitForTimeout(1500);
    const [a,b] = await Promise.all([status(gm),status(p)]);
    const driftMs = Math.round((a[0].time-b[0].time)*1000);
    console.log('BUFFER', JSON.stringify({stalled,downloads,elapsedMs:Date.now()-start,driftMs}));
    expect(downloads).toBe(4);
    expect(b[0].paused).toBe(false);
    console.log('SEEK_EVENTS', JSON.stringify(await Promise.all([gm,p].map(page => page.evaluate(() => (window as any).audioEvents)))));
    expect(Math.abs(driftMs)).toBeLessThan(350);
  } finally {
    release();
    await Promise.all(contexts.map(c => c.close()));
  }
});

test('Bard library keeps scene first and GM preview private across 41 tracks', async ({ browser }, info) => {
  test.skip(!process.env.ROOMSTEP_QA_PORT, 'Disposable local relay only');
  test.setTimeout(90000);
  const contexts = await Promise.all([0, 1].map(() => browser.newContext({ viewport: { width: 1440, height: 900 } })));
  let uploads = 0;
  try {
    for (const context of contexts) {
      await context.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
      await probeRoomstep(context, body => { if (body.action === 'upload') uploads++; });
    }
    const [gm, player] = await Promise.all(contexts.map(context => context.newPage()));
    await Promise.all([listen(gm), listen(player)]);
    const url = await openBardRoom(gm, false);
    await join(player, url);
    await gm.getByLabel('Контекст мастера').getByRole('button', { name: 'Музыка' }).click();
    const panel = gm.getByRole('group', { name: 'Бард' });
    const button = (name: string) => panel.getByRole('button', { name, exact: true });
    const dialog = gm.getByRole('dialog', { name: 'Фонотека Барда' });
    const box = (name: string) => dialog.getByRole('checkbox', { name, exact: true });
    const done = () => dialog.getByRole('button', { name: 'Готово' }).click();
    const tracks = panel.getByRole('button', { name: /^(Играть|Пауза): / });
    await button('Настроить').click();
    await dialog.getByLabel('Загрузить файлы мира').setInputFiles([
      ...Array.from({ length: 17 }, (_, i) => silentFile('Путешествие ' + (i + 1), 20 + i)),
      silentFile('Рынок', 75), silentFile('Вечер в порту', 101), silentFile('Дорога в горы', 65)
    ]);
    await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(41);
    await box('Рынок.wav').uncheck();
    await done();
    await expect(tracks).toHaveCount(40);
    expect(await status(player)).toEqual([]);
    const library = await openGameLibrary(gm);
    await library.getByLabel('Разделы библиотеки').getByRole('button', { name: 'Сцены' }).click();
    await library.getByLabel('Параметры сцены').getByRole('button', { name: 'Музыка', exact: true }).click();
    await library.getByRole('button', { name: 'Выбрать трек', exact: true }).click();
    const chooser = gm.getByRole('dialog', { name: 'Выбор файла мира' });
    await expect(chooser.getByRole('checkbox')).toHaveCount(0);
    await gm.screenshot({ path: info.outputPath('Bard-Single.png') });
    await chooser.getByLabel('Найти трек').fill('Рынок');
    await chooser.getByRole('button', { name: 'Выбрать Рынок.wav' }).click();
    await library.getByRole('button', { name: 'Закрыть библиотеку' }).click();
    await expect(tracks).toHaveCount(41);
    await expect(tracks.first()).toHaveAccessibleName('Играть: Рынок.wav');
    await expect(button('Играть: Рынок.wav')).toHaveCount(1);
    await button('Играть: Вечер в порту.wav').click();
    await expect.poll(async () => (await status(player))[0]?.time, { timeout: 10000 }).toBeGreaterThan(0.2);
    expect(await status(player)).toMatchObject([{ paused: false, duration: 101 }]);
    const sent = uploads;
    const before = (await status(player))[0].time;
    await button('Настроить').click();
    await box('Рынок.wav').check();
    await box('Вечер в порту.wav').uncheck();
    await dialog.getByRole('button', { name: 'Прослушать Рынок.wav' }).click();
    await expect(dialog.getByText('01:15')).toBeVisible();
    await dialog.getByRole('button', { name: 'Прослушать Дорога в горы.wav' }).click();
    await expect(dialog.getByText('01:05')).toBeVisible();
    await dialog.getByLabel('Перемотка прослушивания').fill('42');
    await expect.poll(() => dialog.locator('audio').evaluate((node: HTMLAudioElement) => node.currentTime)).toBeGreaterThan(41);
    await expect(dialog.locator('audio')).toHaveCount(1);
    await gm.screenshot({ path: info.outputPath('Bard-Desktop.png') });
    await done();
    await expect(tracks).toHaveCount(40);
    await expect(tracks.first()).toHaveAccessibleName('Играть: Рынок.wav');
    await expect(button('Играть: Рынок.wav')).toHaveCount(1);
    await expect.poll(async () => (await status(player))[0].time).toBeGreaterThan(before + 0.7);
    const after = await status(player);
    expect(after).toMatchObject([{ paused: false, duration: 101 }]);
    expect(after[0].time).toBeLessThan(30);
    expect(uploads).toBe(sent);
    await gm.screenshot({ path: info.outputPath('Bard-Queue.png') });
    await button('Играть: Дорога в горы.wav').click();
    await expect.poll(async () => (await status(player))[0]?.duration, { timeout: 10000 }).toBe(65);
    await expect.poll(async () => {
      const [a, b] = await Promise.all([status(gm), status(player)]);
      return b[0].paused ? Infinity : Math.abs(a[0].time - b[0].time);
    }).toBeLessThan(0.15);
  } finally { await Promise.all(contexts.map(context => context.close())); }
});

test('Roomstep keeps GM, guest and standalone Compendium independent across same-origin reloads', async ({ browser }) => {
  test.skip(process.env.RUN_ROOMSTEP_E2E !== '1', 'Local relay only');
  test.setTimeout(85000);
  const profile = await browser.newContext({ viewport: { width: 1536, height: 930 } });
  const host = await browser.newContext({ viewport: { width: 1536, height: 930 } });
  try {
    const gm = await profile.newPage();
    const remote = await host.newPage();
    const [own, other] = await Promise.all([openBardRoom(gm), openBardRoom(remote)]);
    expect(own).not.toBe(other);
    const guest = await profile.newPage();
    const readWorld = () => gm.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('daggerheart-play-game');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        return await new Promise((resolve, reject) => {
          const req = db.transaction('documents').objectStore('documents').get('current-game');
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const data = JSON.stringify(req.result);
            resolve({ world: req.result.activeWorldId, count: req.result.order.length,
              mine: data.includes('GM-CROSS-4501'), foreign: data.includes('REMOTE-4502') });
          };
        });
      } finally { db.close(); }
    });
    const notes = async (page: Page, value: string) => {
      const library = await openGameLibrary(page);
      await library.getByLabel('Разделы библиотеки').getByRole('button', { name: 'Заметки' }).click();
      await library.getByLabel('Заметки кампании').fill(value);
    };
    const original = await readWorld() as { world: string; count: number };
    expect(original.count).toBe(1);
    const checkGm = async () => {
      await expect(gm.locator('.player-view--gm')).toBeVisible();
      const library = gm.getByRole('dialog', { name: 'Библиотека игры' });
      if (await library.isVisible()) await library.getByRole('button', { name: 'Закрыть библиотеку' }).click();
      await gm.getByRole('button', { name: /Сетевая игра:/ }).click();
      const network = gm.getByRole('dialog', { name: 'Сетевая игра' });
      await expect(network.getByRole('textbox', { name: 'Ссылка приглашения' })).toHaveValue(own);
      await network.getByRole('button', { name: 'Закрыть', exact: true }).click();
    };
    const saved = { ...original, mine: true, foreign: false };
    await notes(remote, 'REMOTE-4502');
    await notes(gm, 'GM-CROSS-4501');
    await join(guest, other);
    await expect(guest).toHaveURL(/#\/game$/);
    await expect(guest.getByRole('button', { name: /Соединение: Подключено/ })).toBeVisible();
    await guest.goto('/#/library/compendium/classes/druid');
    await expect(guest.locator('.player-library-detail')).toContainText('Друид');
    await guest.reload();
    await expect(guest.locator('.player-library-detail')).toContainText('Друид');
    const standalone = await profile.newPage();
    await standalone.goto('/#/library/compendium/adversaries/red-ooze');
    await standalone.reload();
    await expect(standalone.locator('.player-library-detail')).toContainText(/Алая слизь/i);
    await expect(standalone.locator('[data-vtt-root]')).toHaveCount(0);
    expect(await readWorld()).toEqual(saved);
    await gm.reload();
    const notesArea = gm.getByRole('dialog', { name: 'Библиотека игры' });
    await expect(notesArea.getByLabel('Заметки кампании')).toContainText('GM-CROSS-4501');
    await notesArea.getByRole('button', { name: 'Править', exact: true }).click();
    await expect(notesArea.getByRole('textbox', { name: 'Заметки кампании' })).toHaveValue('GM-CROSS-4501');
    await checkGm();
    await guest.reload();
    await expect(guest.locator('.player-view--player')).toBeVisible();
    await expect.poll(() => guest.evaluate(() => JSON.parse(sessionStorage.getItem('daggerheart-play')!).p2p.resumeRoomId))
      .toBe(other.split('/').pop());
    await guest.goto('/#/library/settings/connection');
    await guest.getByRole('button', { name: 'Отключиться', exact: true }).click();
    await expect(guest.getByLabel('Выбор роли')).toBeVisible();
    await gm.reload();
    await checkGm();
    await guest.getByRole('button', { name: 'Мастер', exact: true }).click();
    await guest.getByRole('button', { name: 'Открыть игру', exact: true }).click();
    await expect(guest.locator('.player-view--gm')).toBeVisible();
    expect(await readWorld()).toEqual(saved);
  } finally {
    await profile.close();
    await host.close();
  }
});

test('playing a still-preloading track uses the existing prefix without a second upload', async ({browser}) => {
  test.skip(!process.env.ROOMSTEP_QA_PORT, 'Disposable local Roomstep only');
  test.setTimeout(90000);
  const contexts = await Promise.all([0, 1].map(() => browser.newContext({viewport: {width: 1440, height: 900}})));
  let release!: () => void;
  const heldTail = new Promise<void>(resolve => { release = resolve; });
  let held = false, uploads = 0, downloads = 0;
  try {
    for (const context of contexts) await context.route('**/*', route =>
      new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    await probeRoomstep(contexts[0], async body => {
      if (body.action === 'upload') {
        uploads++;
        if (body.part === 1) { held = true; await heldTail; }
      }
    });
    await probeRoomstep(contexts[1], body => { if (body.action === 'download') downloads++; });
    const [gm, p] = await Promise.all(contexts.map(c => c.newPage()));
    await Promise.all([listen(gm), listen(p)]);
    const url = await openBardRoom(gm);
    await join(p, url);
    await expect.poll(() => p.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await gm.getByLabel('Контекст мастера').getByRole('button', {name:'Музыка'}).click();
    const panel = gm.getByRole('group', {name:'Бард'});
    await panel.getByRole('button', {name:'Настроить', exact:true}).click();
    const dialog = gm.getByRole('dialog', {name:'Фонотека Барда'});
    await dialog.getByLabel('Загрузить файлы мира').setInputFiles(silentFile('Preloaded', 196));
    await expect(dialog.getByRole('checkbox', {name:'Preloaded.wav'})).toBeChecked();
    await dialog.getByRole('button', {name:'Готово'}).click();
    await expect.poll(() => held, {timeout:15000}).toBe(true);
    await expect.poll(() => downloads,{timeout:15000}).toBe(1);
    expect(await status(p)).toEqual([]);
    await panel.getByRole('button', {name:'Играть: Preloaded.wav'}).click();
    await expect.poll(async () => (await status(p))[0]?.time, {timeout:10000}).toBeGreaterThan(0.2);
    expect((await status(p))[0]).toMatchObject({prefix:true,paused:false,duration:196});
    expect(uploads).toBe(2); // first committed part + one blocked tail, no duplicate part zero
    expect(downloads).toBe(1);
    release();
    await expect.poll(() => downloads,{timeout:15000}).toBe(4);
    await expect.poll(async () => (await status(p))[0]?.time).toBeGreaterThan(.5);
  } finally {release();await Promise.all(contexts.map(c=>c.close()));}
});
