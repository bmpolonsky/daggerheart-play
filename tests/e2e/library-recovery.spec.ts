import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('unreadable world library displays a safe recovery screen and downloads original JSON', async ({ page }) => {
  const raw = { kind: 'daggerheart-play:world-library', version: 99, order: ['old-world'],
    activeWorldId: 'old-world', worlds: { 'old-world': { id: 'old-world', name: 'Original data' } } };
  await page.goto('/');
  await page.evaluate(async (record) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('daggerheart-play-game');
      r.onupgradeneeded = () => r.result.createObjectStore('documents');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const tx = db.transaction('documents', 'readwrite');
    tx.objectStore('documents').put(record, 'current-game');
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); });
    db.close();
  }, raw);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Не удалось открыть библиотеку миров' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Открыть игру' })).toHaveCount(0);

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Скачать исходную библиотеку' }).click();
  const download = await downloadPromise;
  expect(JSON.parse(await readFile((await download.path())!, 'utf-8'))).toEqual(raw);
  await page.getByRole('button', { name: 'Перезагрузить' }).click();
  await expect(page.getByRole('heading', { name: 'Не удалось открыть библиотеку миров' })).toBeVisible();

  const stored = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('daggerheart-play-game'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
    });
    const record = await new Promise((resolve, reject) => {
      const r = db.transaction('documents').objectStore('documents').get('current-game');
      r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
    });
    db.close(); return record;
  });
  expect(stored).toEqual(raw);
});
