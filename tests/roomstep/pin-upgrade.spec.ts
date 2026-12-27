import { test, expect, type Page } from '@playwright/test';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import sharp from 'sharp';
import { importPopulatedGame, filledCharacterName } from '../e2e/filled-game-helpers';
import { openGameLibrary } from '../e2e/tools-helpers';

const base = '/daggerheart-play/';
const url = 'http://127.0.0.1:54589' + base;
const oldRoot = resolve(process.env.PIN_BASELINE ?? '../play-pin-baseline', 'dist');
const newRoot = resolve(process.env.PIN_CANDIDATE_DIST ?? 'dist');
const rc = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
const mime: Record<string,string> = {
  '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.json':'application/json',
  '.woff2':'font/woff2', '.webp':'image/webp', '.svg':'image/svg+xml', '.png':'image/png',
  '.mp3':'audio/mpeg', '.ogg':'audio/ogg', '.wav':'audio/wav'
};

async function settings(page: Page, name: string) {
  const dialog = await openGameLibrary(page);
  await dialog.getByLabel('Разделы библиотеки').getByRole('button', {name:'Настройки', exact:true}).click();
  await dialog.getByLabel('Разделы настроек').getByRole('button', {name, exact:true}).click();
  return dialog;
}

async function release(page: Page, expected: string) {
  const dialog = await settings(page, 'Диагностика');
  const report = dialog.locator('pre.player-tools-technical-report');
  await expect(report).toContainText('daggerheart-play@' + expected);
  console.log('Runtime diagnostics', JSON.parse((await report.textContent())!).release);
  await dialog.getByRole('button', {name:'Закрыть библиотеку'}).click();
}

// Wait for baseline autosave before exercising a reload. Never write to its database.
function saved(page: Page) {
  return page.evaluate(() => new Promise<{world:string; game:string; scene:string; asset:string}>((ok, reject) => {
    const db = indexedDB.open('daggerheart-play-game');
    db.onerror = () => reject(db.error);
    db.onsuccess = () => {
      const tx = db.result.transaction('documents', 'readonly');
      const read = tx.objectStore('documents').get('current-game');
      tx.oncomplete = () => db.result.close();
      read.onerror = () => reject(read.error);
      read.onsuccess = () => {
        const doc = read.result;
        const world = doc?.worlds?.[doc.activeWorldId];
        const table = world?.games[world.activeGameId]?.state.sceneTable;
        ok({world:doc?.activeWorldId, game:world?.activeGameId, scene:table?.liveSceneId,
          asset:table?.scenes[table.liveSceneId]?.backgroundAssetId});
      };
    };
  }));
}

// Hash the actual rendered image, after any PNG to WebP conversion on import.
async function image(page: Page) {
  const board = page.locator('.player-scene-stage__background');
  await expect(board).toHaveCSS('background-image', /blob:/);
  return board.evaluate(async element => {
    const src = getComputedStyle(element).backgroundImage.split('"')[1];
    const blob = await (await fetch(src)).blob();
    const bitmap = await createImageBitmap(blob);
    const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return { width: bitmap.width, height: bitmap.height,
      hash: Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,'0')).join('') };
  });
}

// The module owns one SQL relay per worker. Browser storage remains isolated per test.
let closeRelay: (() => Promise<void>) | undefined;
test.beforeAll(async () => {
  const relayPath = './local.mjs';
  const relay = await import(relayPath);
  closeRelay = relay.closeRelay;
  expect(relay.relayPort).toBe(54583);
});
test.afterAll(async () => { await closeRelay?.(); });

for (const updateWorker of [false, true]) {
  test('4e9ca70 to RC with Roomstep and original map, ' + (updateWorker ? 'explicit worker update' : 'ordinary reload'), upgrade(updateWorker));
}

function upgrade(updateWorker: boolean) {
  return async ({ page: gm, browser }: {page: Page; browser: import('@playwright/test').Browser}) => {
    let root = oldRoot;
    const server = createServer(async (req, res) => {
      try {
        const path = decodeURIComponent(new URL(req.url!, url).pathname);
        const file = resolve(root, path.slice(base.length) || 'index.html');
        if (!path.startsWith(base) || !file.startsWith(root + sep)) return res.writeHead(404).end();
        const body = await readFile(file);
        res.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream', 'Cache-Control':'no-cache' });
        res.end(body);
      } catch { res.writeHead(404).end(); }
    });
    const guest = await browser.newContext();
    try {
      await new Promise<void>((ok, reject) => {
        server.once('error', reject);
        server.listen(54589, '127.0.0.1', ok);
      });
      await gm.goto(url);
      await gm.getByRole('button',{name:'Мастер',exact:true}).click();
      await gm.getByRole('button',{name:'Открыть игру',exact:true}).click();
      await expect(gm.locator('[data-vtt-root]')).toBeVisible();
      await importPopulatedGame(gm);
      await release(gm, '4e9ca70');

      const png = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="317" height="193"><rect width="317" height="193" fill="#144754"/><path fill="#ef8831" d="M21 31 L296 39 L142 177 Z"/></svg>')).png().toBuffer();
      const library = await settings(gm, 'Файлы');
      await library.locator('input[type=file][accept="image/*,audio/*"]').setInputFiles({
        name:'pin-amber-317.png', mimeType:'image/png', buffer:png
      });
      const title = library.getByRole('heading', {name:/^pin-amber-317\.(webp|png)$/});
      await expect(title).toBeVisible();
      const label = (await title.innerText()).trim();
      await library.getByLabel('Разделы библиотеки').getByRole('button', {name:'Сцены', exact:true}).click();
      await library.getByLabel('Из хранилища').first().selectOption({label});
      await library.getByRole('button', {name:'Закрыть библиотеку'}).click();
      const original = await image(gm);
      expect(original).toMatchObject({width:317, height:193});
      console.log('Stored map', label, original);
      await expect.poll(async () => (await saved(gm)).asset).toBeTruthy();
      const identifiers = await saved(gm);
      console.log('Baseline committed scene and asset');
      const world = await settings(gm, 'Миры');
      const current = world.getByLabel(/^Игры мира /).filter({hasText:'E2E заполненная кампания'});
      await expect(current).toHaveCount(1);
      const worldLabel = await current.getAttribute('aria-label');
      await settings(gm, 'Игра');
      await world.getByRole('button', {name:'Подготовить офлайн', exact:true}).click();
      await expect(world.getByRole('region', {name:'Офлайн', exact:true}).getByRole('status'))
        .toHaveText('Офлайн включён', {timeout:60000});
      await world.getByRole('button', {name:'Закрыть библиотеку'}).click();
      const indicator = gm.getByRole('button', {name:'Офлайн-копия',exact:true});
      await expect(indicator).toBeVisible();
      await gm.context().setOffline(true);
      expect((await gm.reload())?.fromServiceWorker()).toBe(true);
      expect(await image(gm)).toEqual(original);
      console.log('Offline reload preserved background');

      root = newRoot;
      await gm.context().setOffline(false);
      const index = await (await fetch(url)).text();
      const entry = index.match(/src="([^"]*\/index-[^"]+\.js)"/)![1];
      expect(await (await fetch(new URL(entry,url))).text()).toContain('daggerheart-play@' + rc);
      console.log('Server now serves', rc, entry);
      // The ordinary case uses only Play's controls. The second forces the
      // browser's update check to cover a new worker taking over a pinned app.
      if (updateWorker) await gm.evaluate(async () => {
        const registration = await navigator.serviceWorker.ready;
        const changed = new Promise<void>((done, reject) => {
          const timer = setTimeout(() => reject(Error('New worker did not activate')), 15000);
          navigator.serviceWorker.addEventListener('controllerchange', () => {clearTimeout(timer); done();}, {once:true});
        });
        await registration.update();
        await changed;
      });
      expect((await gm.reload())?.fromServiceWorker()).toBe(true);
      await expect(indicator).toBeVisible();
      await release(gm,'4e9ca70');
      expect(await image(gm)).toEqual(original);
      await indicator.click();
      const dialog = gm.getByRole('dialog',{name:'Офлайн-копия',exact:true});
      await dialog.getByRole('button',{name:'Отключить офлайн',exact:true}).click();
      await expect(dialog.getByRole('status')).toContainText('Офлайн отключён');
      await Promise.all([gm.waitForEvent('domcontentloaded'), dialog.getByRole('button',{name:'Перезагрузить страницу',exact:true}).click()]);
      await expect(gm.locator('[data-vtt-root]')).toBeVisible();
      await expect(indicator).toHaveCount(0);
      await release(gm, rc);
      expect(await saved(gm)).toEqual(identifiers);
      expect(await image(gm)).toEqual(original);
      await settings(gm,'Миры');
      await expect(current).toHaveAttribute('aria-label', worldLabel!);
      await settings(gm,'Файлы');
      await expect(library.getByRole('heading',{name:label,exact:true})).toHaveCount(1);
      await library.getByRole('button',{name:'Закрыть библиотеку'}).click();
      await expect(gm.getByRole('button',{name:filledCharacterName,exact:true}).first()).toBeVisible();

      await gm.getByRole('button',{name:/Сетевая игра:/}).click();
      const net = gm.getByRole('dialog',{name:'Сетевая игра'});
      const start = net.getByRole('button',{name:'Запустить сетевую игру'});
      if (await start.isVisible()) await start.click();
      const invite = net.getByRole('textbox',{name:'Ссылка приглашения'});
      await expect(invite).toHaveValue(/^http:\/\/127\.0\.0\.1:54589\/daggerheart-play\/#\/join\//);
      const link = await invite.inputValue();
      await net.getByRole('button',{name:'Закрыть',exact:true}).click();
      const player = await guest.newPage();
      await player.goto(link);
      await player.getByLabel('Лобби игрока').getByRole('button',{name:new RegExp(filledCharacterName)}).first().click();
      await player.getByRole('button',{name:'Войти в игру'}).click();
      expect(await image(player)).toEqual(original);
      await release(player, rc);
      await player.getByLabel('Сообщение в чат').fill('PIN-317 готов');
      await player.getByRole('button',{name:'Отправить сообщение'}).click();
      await expect(gm.getByText('PIN-317 готов')).toBeVisible();
      await player.reload();
      expect(await image(player)).toEqual(original);
      await expect(player.getByText('PIN-317 готов')).toBeVisible();
      console.log('Original world, scene, asset, Roomstep map, chat and guest reload verified');
    } finally {
      await guest.close();
      server.closeAllConnections();
      server.close();
    }
  };
}
