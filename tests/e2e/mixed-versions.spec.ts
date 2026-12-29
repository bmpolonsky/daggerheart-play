import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { openGameLibrary, selectWorkspaceOption, waitForStoredMarker } from './tools-helpers';
import { installDeterministicP2PTransport } from './game-route-helpers';

const legacyPath = process.env.PLAY_LEGACY_DIST;
test.skip(!legacyPath, 'Set PLAY_LEGACY_DIST to a local build of 7fbe0f9, 1874fb2 or 0d70278');
const errorsByContext = new WeakMap<BrowserContext, string[]>();
test.beforeEach(async ({ context, page }) => {
  const errors: string[] = [];
  const observe = (p: Page) => p.on('pageerror', error => errors.push(error.message));
  observe(page);
  context.on('page', observe);
  errorsByContext.set(context, errors);
});
test.afterEach(async ({ context }) => {
  expect(errorsByContext.get(context)).toEqual([]);
});
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function setup(page: Page, old: boolean) {
  await installDeterministicP2PTransport(page);
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.protocol === 'blob:' || url.protocol === 'data:') return route.continue();
    if (url.hostname !== '127.0.0.1') return route.abort();
    if (!old) return route.continue();
    const path = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    await route.fulfill({ path: resolve(legacyPath!, path) }).catch(() => route.abort());
  });
  await page.goto('/');
  console.log(old ? 'legacy' : 'next', await page.locator('script[type=module]').first().getAttribute('src'));
}

async function filePanel(page: Page) {
  const lib = await openGameLibrary(page);
  await selectWorkspaceOption(lib, 'Разделы библиотеки', 'Настройки');
  await selectWorkspaceOption(lib, 'Разделы настроек', 'Файлы');
  return lib;
}

async function source(page: Page) {
  await setup(page, true);
  await button(page, 'Мои миры').click();
  await button(page, 'Новый мир').click();
  await expect(page.getByText('Новый мир создан.')).toBeVisible();
  await button(page, 'Закрыть миры').click();
  await button(page, 'Открыть игру').click();
  const lib = await filePanel(page);
  const buffer = await sharp({ create: { width: 97, height: 61, channels: 3, background: '#731946' } }).webp().toBuffer();
  await lib.getByLabel('Загрузить файлы мира').setInputFiles({ name: 'Pier.webp', mimeType: 'image/webp', buffer });
  await waitForStoredMarker(page, 'Pier.webp');
  await selectWorkspaceOption(lib, 'Разделы настроек', 'Резервные копии');
  const wait = page.waitForEvent('download');
  await button(page, 'Скачать архив').click();
  const zip = unzipSync(await readFile(await (await wait).path()));
  const w = JSON.parse(strFromU8(zip['data/world.json']));
  const id = Object.keys(w.shared.assets)[0];
  const bytes = zip[w.shared.assets[id].resourcePath];
  w.name = 'Branch B';
  zip['data/world.json'] = strToU8(JSON.stringify(w));
  zip['manifest.json'] = strToU8(JSON.stringify({ ...JSON.parse(strFromU8(zip['manifest.json'])), name: w.name }));
  await selectWorkspaceOption(lib, 'Разделы настроек', 'Файлы');
  await expect(button(page, 'Удалить Pier.webp')).toBeEnabled();
  return { id, bytes, file: { name: 'B.dhworld', mimeType: 'application/zip', buffer: Buffer.from(zipSync(zip, { level: 0 })) } };
}

type Sample = Awaited<ReturnType<typeof source>>;
async function prepare(page: Page, data: Sample) {
  await setup(page, false);
  await button(page, 'Мои миры').click();
  await button(page, 'Резервные копии').click();
  const chooser = page.waitForEvent('filechooser');
  await button(page, 'Из файла').click();
  await (await chooser).setFiles(data.file);
  await expect(button(page, 'Открыть отдельным миром')).toBeVisible();
}

async function read(page: Page, id: string) {
  return page.evaluate(async id => {
    const get = (name: string, table: string, key: string) => new Promise<any>((resolve,reject) => {
      const db = indexedDB.open(name);
      db.onerror = () => reject(db.error);
      db.onsuccess = () => {
        const r = db.result.transaction(table).objectStore(table).get(key);
        r.onsuccess = () => { db.result.close(); resolve(r.result); };
        r.onerror = () => reject(r.error);
      };
    });
    const lib = await get('daggerheart-play-game', 'documents', 'current-game');
    const blob = await get('daggerheart-play-assets', 'assets', id);
    return { worlds: lib.order.map((k: string) => [lib.worlds[k].name, Object.keys(lib.worlds[k].shared.assets)]),
      exists: !!blob, active: lib.worlds[lib.activeWorldId]?.name, locks: (await navigator.locks?.query?.())?.held?.map(l => l.name) };
  }, id);
}
async function verifyB(p: Page, data: Sample) {
  await p.goto('/');
  await p.waitForLoadState('networkidle');
  await p.reload();
  console.log('after reload', JSON.stringify(await read(p, data.id)));
  await button(p, 'Мои миры').click();
  await button(p, 'Резервные копии').click();
  const select = p.getByRole('combobox', { name: 'Мир для копирования' });
  const id = await select.locator('option').filter({ hasText: 'Branch B' }).first().getAttribute('value');
  await select.selectOption(id!);
  const wait = p.waitForEvent('download', { timeout: 6500 }).catch(() => null);
  await button(p, 'Скачать архив').click();
  const download = await wait;
  expect(download, await p.getByRole('dialog').first().innerText()).toBeTruthy();
  const zip = unzipSync(await readFile(await download!.path()));
  const w = JSON.parse(strFromU8(zip['data/world.json']));
  expect(w.name).toBe('Branch B');
  const file = Object.values(w.shared.assets)[0] as { resourcePath: string };
  expect(zip[file.resourcePath]).toEqual(data.bytes);
  await button(p, 'Миры').click();
  if ((await read(p, data.id)).active !== 'Branch B') {
    await p.locator('.dh-list-item').filter({ hasText: 'Branch B' }).getByRole('button', { name: 'Открыть', exact: true }).click();
  } else {
    await button(p, 'Закрыть миры').click();
  }
  await button(p, 'Открыть игру').click();
  await expect(p.locator('[data-vtt-root]')).toBeVisible();
  await p.waitForLoadState('networkidle');
  await p.reload();
  const lib = await filePanel(p);
  const image = lib.locator('.dh-card').filter({ hasText: 'Pier.webp' }).locator('img');
  await image.scrollIntoViewIfNeeded();
  await image.evaluate((el: HTMLImageElement) => el.decode());
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight])).toEqual([97,61]);
}

test('legacy confirmation after import', async ({ page, context }) => {
  const data = await source(page);
  await button(page, 'Удалить Pier.webp').click();
  const next = await context.newPage();
  await prepare(next, data);
  await button(next, 'Открыть отдельным миром').click();
  await expect(next.getByText('Мир импортирован: B.dhworld')).toBeVisible();
  await button(next, 'Миры').click();
  await next.locator('.dh-list-item').filter({ hasText: 'Новый мир' }).getByRole('button', { name: 'Открыть', exact: true }).click();
  await expect.poll(async () => (await read(next, data.id)).active).toBe('Новый мир');
  const before = await read(next, data.id);
  expect(before.locks?.some(n => n?.startsWith('daggerheart-play:recovery-owner:'))).toBe(true);
  expect(before.worlds[0][1][0]).not.toBe(data.id);
  console.log('before confirm', JSON.stringify(before));
  await button(page, 'Удалить').click();
  await expect(page.getByText('Файл удалён.', { exact: true })).toBeVisible();
  expect((await read(next, data.id)).exists).toBe(false);
  await verifyB(next, data);
});

test('legacy deletion while import waits for the library lock', async ({ page, context }) => {
  const data = await source(page);
  await button(page, 'Удалить Pier.webp').click();
  const next = await context.newPage();
  await prepare(next, data);
  await pauseBeforeCommit(next);
  await button(page, 'Удалить').click();
  await expect.poll(async () => (await read(next, data.id)).exists).toBe(false);
  console.log('before commit', JSON.stringify(await read(next, data.id)));
  await next.evaluate(() => (window as any).releaseLibrary());
  await expect(next.getByText('Мир импортирован: B.dhworld')).toBeVisible();
  await verifyB(next, data);
});

async function pauseBeforeCommit(next: Page) {
  await next.evaluate(() => new Promise<void>(resolve => {
    void navigator.locks.request('daggerheart-play:world-library', () => new Promise<void>(release => {
      (window as any).releaseLibrary = release;
      resolve();
    }));
  }));
  await button(next, 'Открыть отдельным миром').click();
  await expect.poll(() => next.evaluate(async () => (await navigator.locks.query()).pending?.some(l => l.name === 'daggerheart-play:world-library'))).toBe(true);
}

test('a legacy tab appearing during import prevents a shared commit', async ({ page, context }) => {
  const data = await source(page);
  const next = await context.newPage();
  await page.close();
  await prepare(next, data);
  await pauseBeforeCommit(next);
  const returning = await context.newPage();
  await setup(returning, true);
  await expect.poll(async () => (await read(next, data.id)).locks?.some(n => n?.includes('recovery-owner'))).toBe(true);
  await next.evaluate(() => (window as any).releaseLibrary());
  await expect(next.getByText(/Открылась вкладка предыдущей версии/).first()).toBeVisible();
  const result = await read(next, data.id);
  expect(result.worlds).toHaveLength(1);
  expect(result.exists).toBe(true);
  await returning.waitForLoadState('networkidle');
  await returning.close();
  await button(next, 'Обновить сравнение').click();
  await button(next, 'Открыть отдельным миром').click();
  await expect(next.getByText('Мир импортирован: B.dhworld')).toBeVisible();
  await verifyB(next, data);
});

test('two current tabs share on concurrent import and a rollback respects shared IDs', async ({ page, context }) => {
  const data = await source(page);
  const clients = [await context.newPage(), await context.newPage()];
  await page.close();
  await Promise.all(clients.map(async p => prepare(p, data)));
  await Promise.all(clients.map(async p => button(p, 'Открыть отдельным миром').click()));
  for (const p of clients) await expect(p.getByText('Мир импортирован: B.dhworld')).toBeVisible();
  const result = await read(clients[0], data.id);
  expect(result.worlds).toHaveLength(3);
  for (const [, ids] of result.worlds) expect(ids).toEqual([data.id]);
  const rollback = await context.newPage();
  await Promise.all(clients.map(p => p.close()));
  await setup(rollback, true);
  await button(rollback, 'Открыть игру').click();
  const library = await filePanel(rollback);
  await expect(button(rollback, 'Удалить Pier.webp')).toBeDisabled();
  await selectWorkspaceOption(library, 'Разделы настроек', 'Миры');
  await button(rollback, 'Действия с миром Новый мир').click();
  await rollback.getByRole('menuitem', { name: 'Удалить с устройства' }).click();
  await button(rollback, 'Удалить').click();
  await expect(rollback.getByText('Мир удалён.')).toBeVisible();
  expect((await read(rollback, data.id)).exists).toBe(true);
  await verifyB(rollback, data);
});

test('an IndexedDB read abort while committing shared bytes never publishes a broken world', async ({ page, context }) => {
  const data = await source(page);
  const next = await context.newPage();
  await page.close();
  await prepare(next, data);
  await pauseBeforeCommit(next);
  await next.evaluate(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function(key) {
      const r = get.call(this, key);
      if (this.transaction.db.name === 'daggerheart-play-assets') {
        IDBObjectStore.prototype.get = get;
        this.transaction.abort();
      }
      return r;
    };
    (window as any).releaseLibrary();
  });
  await expect(button(next, 'Обновить сравнение')).toBeVisible();
  expect((await read(next, data.id)).worlds).toHaveLength(1);
  expect((await read(next, data.id)).exists).toBe(true);
  await button(next, 'Обновить сравнение').click();
  await button(next, 'Открыть отдельным миром').click();
  await expect(next.getByText('Мир импортирован: B.dhworld')).toBeVisible();
  await verifyB(next, data);
});

test('unknown lock state falls back to independent storage', async ({ page, context }) => {
  const data = await source(page);
  const next = await context.newPage();
  await page.close();
  await prepare(next, data);
  await next.evaluate(() => {
    navigator.locks.query = async () => { throw new DOMException('Blocked', 'SecurityError'); };
  });
  await button(next, 'Открыть отдельным миром').click();
  await expect(next.getByText('Мир импортирован: B.dhworld')).toBeVisible();
  await next.reload();
  const result = await read(next, data.id);
  expect(result.worlds[0][1][0]).not.toBe(data.id);
  expect(result.exists).toBe(true);
  await verifyB(next, data);
});

test.describe('without Web Locks', () => {
  test.beforeEach(async ({ context }) => {
    await context.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true }));
  });
  test('legacy deletion cannot break a new independent import', async ({ page, context }) => {
    const data = await source(page);
    await button(page, 'Удалить Pier.webp').click();
    const next = await context.newPage();
    await prepare(next, data);
    await button(next, 'Открыть отдельным миром').click();
    await expect(next.getByText('Мир импортирован: B.dhworld')).toBeVisible();
    const state = await read(next, data.id);
    expect(state.locks).toBeUndefined();
    expect(state.worlds[0][1][0]).not.toBe(data.id);
    await button(next, 'Миры').click();
    await next.locator('.dh-list-item').filter({ hasText: 'Новый мир' }).getByRole('button', { name: 'Открыть', exact: true }).click();
    await expect.poll(async () => (await read(next, data.id)).active).toBe('Новый мир');
    await button(page, 'Удалить').click();
    await expect.poll(async () => (await read(next, data.id)).exists).toBe(false);
    await verifyB(next, data);
  });
  test('an aborted library write is visible and a retry is safe', async ({ page, context }) => {
    const data = await source(page);
    const next = await context.newPage();
    await page.close();
    await prepare(next, data);
    await next.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, key) {
        const request = put.call(this, value, key);
        if (this.transaction.db.name === 'daggerheart-play-game' && value.order?.length === 2) {
          IDBObjectStore.prototype.put = put;
          this.transaction.abort();
        }
        return request;
      };
    });
    await button(next, 'Открыть отдельным миром').click();
    await expect(button(next, 'Обновить сравнение')).toBeVisible();
    await expect(next.getByText('Мир импортирован: B.dhworld')).toHaveCount(0);
    const state = await read(next, data.id);
    expect(state.worlds).toHaveLength(1);
    expect(state.exists).toBe(true);
    await button(next, 'Обновить сравнение').click();
    await button(next, 'Открыть отдельным миром').click();
    await expect(next.getByText('Мир импортирован: B.dhworld')).toBeVisible();
    await verifyB(next, data);
  });

  test('concurrent successful imports both persist', async ({ page, context }) => {
    const data = await source(page);
    const clients = [await context.newPage(), await context.newPage()];
    await page.close();
    await Promise.all(clients.map(p => prepare(p, data)));
    // Hold a real writer transaction open briefly, without touching the record.
    // Both tabs can enqueue their reads while the library is busy.
    await clients[0].evaluate(() => new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('daggerheart-play-game');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('documents','readwrite');
        const table = tx.objectStore('documents');
        tx.oncomplete = () => db.close();
        const until = performance.now() + 550;
        function hold() {
          const r = table.getKey('current-game');
          r.onsuccess = () => { if (performance.now() < until) hold(); };
        }
        hold();
        resolve();
      };
    }));
    await Promise.all(clients.map(p => button(p, 'Открыть отдельным миром').click()));
    for (const p of clients) await expect(p.getByText('Мир импортирован: B.dhworld')).toBeVisible();
    const result = await read(clients[0], data.id);
    console.log('both imports reported success', JSON.stringify(result));
    expect(result.worlds).toHaveLength(3);
    expect(new Set(result.worlds.map(([, ids]: [string, string[]]) => ids[0])).size).toBe(3);
    for (const [, ids] of result.worlds) expect((await read(clients[0], ids[0])).exists).toBe(true);
    await verifyB(clients[0], data);
  });
});
