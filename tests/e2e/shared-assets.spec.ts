import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';
import sharp from 'sharp';
import { installDeterministicP2PTransport } from './game-route-helpers';
import { openGameLibrary, selectWorkspaceOption } from './tools-helpers';

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
async function lobby(p: Page) {
  await installDeterministicP2PTransport(p);
  await p.goto('/');
  await button(p, 'Мои миры').click();
}
async function download(p: Page) {
  const pending = p.waitForEvent('download');
  await button(p, 'Скачать архив').click();
  return unzipSync(await readFile(await (await pending).path()));
}
async function fixture(p: Page) {
  await lobby(p);
  await button(p, 'Новый мир').click();
  await expect(p.getByText('Новый мир создан.')).toBeVisible();
  await button(p, 'Резервные копии').click();
  const zip = await download(p);
  const w = JSON.parse(strFromU8(zip['data/world.json']));
  const png = async (background: string) => await sharp({ create: { width: 64, height: 56, channels: 3, background } }).png().toBuffer();
  const first = await png('#325173'), other = await png('#813647');
  const make = (name: string, bytes = first) => {
    w.name = name;
    for (const [id, data] of [['picture', bytes], ['extra', other]] as const) {
      const path = 'resources/images/' + id + '.png';
      zip[path] = new Uint8Array(data);
      w.shared.assets[id] = { storage: 'indexeddb', mimeType: 'image/png', id, byteSize: data.length, createdAt: w.createdAt,
        name: name + '-' + id + '.png', resourcePath: path };
    }
    zip['data/world.json'] = strToU8(JSON.stringify(w));
    const manifest = JSON.parse(strFromU8(zip['manifest.json']));
    zip['manifest.json'] = strToU8(JSON.stringify({ ...manifest, name }));
    return { name: name + '.dhworld', mimeType: 'application/zip', buffer: Buffer.from(zipSync(zip, { level: 0 })) };
  };
  return { make, first, other };
}
async function restore(p: Page, file: ReturnType<Awaited<ReturnType<typeof fixture>>['make']>, identical = false) {
  const chooser = p.waitForEvent('filechooser');
  await button(p, 'Из файла').click();
  await (await chooser).setFiles(file);
  if (identical) {
    await p.getByRole('combobox', { name: 'Сравнить с миром' }).selectOption({ index: 0 });
    await expect(p.getByText('Содержимое совпадает')).toBeVisible();
  }
  await button(p, 'Открыть отдельным миром').click();
  await expect(p.getByText('Мир импортирован: ' + file.name)).toBeVisible();
}
async function state(p: Page) {
  return await p.evaluate(async () => {
    async function read(name: string, store: string, key?: string) {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open(name); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
      });
      const table = db.transaction(store).objectStore(store);
      const value = await new Promise<any>((resolve, reject) => {
        const r = key ? table.get(key) : table.getAllKeys(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
      });
      db.close();
      return value;
    }
    const doc = await read('daggerheart-play-game', 'documents', 'current-game');
    return { files: await read('daggerheart-play-assets', 'assets'),
      worlds: doc.order.map((id: string) => doc.worlds[id].shared.assets) };
  });
}
async function removeWorld(p: Page, name: string) {
  await button(p, 'Действия с миром ' + name).first().click();
  await p.getByRole('menuitem', { name: 'Удалить с устройства' }).click();
  await button(p, 'Удалить').click();
  await expect(p.getByText('Мир удалён.')).toBeVisible();
}

test('one physical file per ID, independent metadata, selective remap and a portable re-export', async ({ page }) => {
  const { make, first, other } = await fixture(page);
  await restore(page, make('Маяк'));
  await restore(page, make('Море'));
  const saved = await state(page);
  expect(saved.files).toEqual(['extra', 'picture']);
  expect(saved.worlds[0].picture.name).toBe('Море-picture.png');
  expect(saved.worlds[1].picture.name).toBe('Маяк-picture.png');
  const file = make('Утёс', other);
  await restore(page, file);
  const conflict = await state(page);
  const changed = Object.keys(conflict.worlds[0]).find(key => key !== 'extra')!;
  expect(changed).not.toBe('picture');
  expect(conflict.files).toHaveLength(3);
  const zip = await download(page);
  expect(Buffer.from(zip['resources/images/' + changed + '.png'])).toEqual(other);
  await restore(page, file, true);
  expect((await state(page)).files).toHaveLength(3);
  await button(page, 'Миры').click();
  await removeWorld(page, 'Море');
  await expect.poll(async () => (await state(page)).files.length).toBe(3);
  await removeWorld(page, 'Утёс');
  await expect.poll(async () => (await state(page)).worlds.length).toBe(3);
  await removeWorld(page, 'Утёс');
  await expect.poll(async () => (await state(page)).files).toEqual(['extra', 'picture']);
  await button(page, 'Резервные копии').click();
  await page.getByRole('combobox', { name: 'Мир для копирования' }).selectOption({ index: 0 });
  expect(Buffer.from((await download(page))['resources/images/picture.png'])).toEqual(first);
});

test('unlink in Files is scoped to this world, old drafts protect unlisted blobs', async ({ page }) => {
  const { make } = await fixture(page);
  await restore(page, make('Порт'));
  await restore(page, make('Риф'));
  await button(page, 'Закрыть миры').click();
  await button(page, 'Открыть игру').click();
  const library = await openGameLibrary(page);
  await selectWorkspaceOption(library, 'Разделы библиотеки', 'Настройки');
  await selectWorkspaceOption(library, 'Разделы настроек', 'Файлы');
  await button(page, 'Удалить Риф-picture.png').click();
  await button(page, 'Удалить').click();
  await expect(page.getByText('Файл удалён из мира.')).toBeVisible();
  const saved = await state(page);
  expect(saved.worlds[0].picture).toBeUndefined();
  expect(saved.worlds[1].picture).toBeDefined();
  expect(saved.files).toEqual(['extra', 'picture']);
  await page.evaluate(() => localStorage.setItem('daggerheart-play:recovery:v1:previous', JSON.stringify({ portraitUrl: 'asset:picture' })));
  await selectWorkspaceOption(library, 'Разделы настроек', 'Миры');
  await removeWorld(page, 'Порт');
  await removeWorld(page, 'Риф');
  await expect.poll(async () => (await state(page)).files).toEqual(['picture']);
});

test('a failed world import cannot roll back shared files or the current catalog', async ({ page }) => {
  const { make, other } = await fixture(page);
  await restore(page, make('Дом'));
  const before = await state(page);
  const chooser = page.waitForEvent('filechooser');
  await button(page, 'Из файла').click();
  await (await chooser).setFiles(make('Чужой', other));
  await expect(button(page, 'Открыть отдельным миром')).toBeVisible();
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value, key) {
      const result = put.call(this, value, key);
      if (this.transaction.db.name === 'daggerheart-play-game' && key === 'current-game') this.transaction.abort();
      return result;
    };
  });
  await button(page, 'Открыть отдельным миром').click();
  await expect(button(page, 'Обновить сравнение')).toBeVisible();
  expect(await state(page)).toEqual(before);
});

test('parallel tabs preserve pending files and a durable local hero protects its portrait', async ({ page, context }) => {
  const { make } = await fixture(page);
  await restore(page, make('Лес'));
  const peer = await context.newPage();
  await lobby(peer);
  await button(page, 'Миры').click();
  await removeWorld(page, 'Лес');
  await expect.poll(async () => (await state(page)).worlds.length).toBe(1);
  expect((await state(page)).files).toEqual(['extra', 'picture']);
  await peer.close();
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('daggerheart-local-player', 10);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('heroes', { keyPath: 'character.id' });
        r.result.createObjectStore('journals', { keyPath: 'hero' });
      };
      r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('heroes', 'readwrite');
      tx.objectStore('heroes').put({ character: { id: 'local', portraitUrl: 'asset:extra' }, revision: 1 });
      tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error);
    });
    db.close();
  });
  await button(page, 'Резервные копии').click();
  await restore(page, make('Лес'));
  await button(page, 'Миры').click();
  await removeWorld(page, 'Лес');
  await expect.poll(async () => (await state(page)).files).toEqual(['extra']);
});
