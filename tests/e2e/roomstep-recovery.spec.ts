import { expect, test, type Browser, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { openSharedGmGame } from './game-route-helpers';
import { createPopulatedGameDocument, filledCharacterName, importGameDocument } from './filled-game-helpers';
import { TECHNICAL_JOURNAL_STORAGE_KEY } from '../../src/core/observability/technicalJournal';

test.use({ trace: 'off', screenshot: 'off', video: 'off', serviceWorkers: 'block' });
test.beforeEach(() => { test.skip(!process.env.ROOMSTEP_QA_PORT, 'Only via local Roomstep runner'); });

async function withSyntheticTable(browser: Browser, check: (gm: Page, player: Page) => Promise<void>) {
  const contexts = await Promise.all([0, 1].map(() => browser.newContext({ serviceWorkers: 'block' })));
  try {
    for (const context of contexts) {
      await context.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    }
    const [gm, player] = await Promise.all(contexts.map(context => context.newPage()));
    const room = randomBytes(3).toString('hex').toUpperCase();
    await openSharedGmGame(gm, room);
    await importGameDocument(gm, createPopulatedGameDocument(), 'synthetic-recovery.dhgame');
    await player.goto('/#/join/' + room);
    await player.getByRole('button', { name: new RegExp(filledCharacterName) }).first().click({ timeout: 20000 });
    await player.getByRole('button', { name: 'Войти в игру' }).click();
    await expect(player.getByLabel('Персонаж игрока')).toContainText(filledCharacterName, { timeout: 20000 });
    await check(gm, player);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
}

async function changeFear(gm: Page, player: Page, value: number) {
  const label = 'Страх ' + value + ' из 12';
  await gm.getByRole('button', { name: label, exact: true }).first().click();
  await expect(player.locator('.player-fear-track')).toHaveAttribute('aria-label', label, { timeout: 12000 });
}

test('failed GM save is classified without disconnecting a live synthetic table', async ({ browser }) => {
  test.setTimeout(60000);
  await withSyntheticTable(browser, async (gm, player) => {
    await changeFear(gm, player, 4);
    await gm.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function(value, key) {
        if (this.name === 'documents' && key === 'current-game') throw new DOMException('PRIVATE', 'QuotaExceededError');
        return put.call(this, value, key);
      };
    });
    await changeFear(gm, player, 5);
    const journal = () => gm.evaluate(key => JSON.parse(sessionStorage.getItem(key) ?? '[]'), TECHNICAL_JOURNAL_STORAGE_KEY);
    await expect.poll(journal).toContainEqual(expect.objectContaining({
      area: 'persistence', operation: 'write', phase: 'failed', errorCode: 'quota_exceeded'
    }));
    expect(JSON.stringify(await journal())).not.toContain('PRIVATE');
    await changeFear(gm, player, 6);
    await expect(gm.getByRole('button', { name: /Сетевая игра: Подключено/ })).toBeVisible();
  });
});

test('a recovered GM exchange clears the stale error without rejoining', async ({ browser }) => {
  test.setTimeout(60000);
  await withSyntheticTable(browser, async (gm, player) => {
    await changeFear(gm, player, 4);
    let offline = true;
    let reopens = 0;
    await gm.context().route('**/functions/v1/roomstep', route => {
      const action = route.request().postDataJSON().action;
      if (action === 'open') reopens++;
      return offline && action === 'exchange' ? route.abort() : route.fallback();
    });
    await expect(gm.getByRole('button', { name: /Сетевая игра: Ошибка соединения/ })).toBeVisible();
    offline = false;
    await changeFear(gm, player, 5);
    await expect(gm.getByRole('button', { name: /Сетевая игра: Подключено/ })).toBeVisible();
    expect(reopens).toBe(0);
  });
});

test('a terminal player exchange error exposes diagnostics and retries the same seat', async ({ browser }, testInfo) => {
  test.setTimeout(60000);
  await withSyntheticTable(browser, async (gm, player) => {
    await changeFear(gm, player, 4);
    await gm.getByLabel('Контекст мастера').getByRole('button',{name:'Подготовлено'}).click();
    const prepared = gm.getByRole('region',{name:'Подготовлено'});
    await expect(prepared.locator('.player-prepared__hero').filter({hasText:filledCharacterName})).toContainText('Игрок 1');
    await prepared.getByLabel('Поиск подготовленных ресурсов').fill('Игрок 2');
    await expect(prepared.locator('.player-prepared__hero')).toHaveCount(1);
    await expect(prepared.locator('.player-prepared__hero')).toContainText('Ран');
    await player.setViewportSize({width:390,height:844});
    let blocked = true, opens = 0;
    await player.context().route('**/functions/v1/roomstep', route => {
      const action = route.request().postDataJSON().action;
      if (action === 'open') opens++;
      return blocked && action === 'exchange'
        ? route.fulfill({status:403, contentType:'application/json', body:JSON.stringify({error:'temporary-network-policy'})})
        : route.fallback();
    });
    const overlay = player.locator('.player-connection-overlay');
    await expect(overlay.getByText('Не удалось восстановить связь')).toBeVisible({timeout:15000});
    await expect(overlay.getByRole('button',{name:'Обновить страницу'})).toBeInViewport();
    await expect(overlay.getByRole('button',{name:'Переподключиться'})).toBeInViewport();
    await player.screenshot({path:testInfo.outputPath('player-recovery-mobile.png')});
    await overlay.getByRole('button',{name:'Диагностика'}).click();
    const dialog = player.getByRole('dialog',{name:'Диагностика соединения'});
    await expect(dialog.getByText(/HTTP 403/).first()).toBeVisible();
    await expect(dialog.getByRole('button',{name:'Скопировать отчёт'})).toBeInViewport();
    await player.screenshot({path:testInfo.outputPath('player-recovery-diagnostics-mobile.png')});
    await dialog.getByRole('button',{name:'Закрыть'}).click();
    blocked = false;
    await overlay.getByRole('button',{name:'Переподключиться'}).click();
    await expect(player.getByLabel('Персонаж игрока')).toContainText(filledCharacterName,{timeout:20000});
    await expect(overlay).toHaveCount(0,{timeout:20000});
    await changeFear(gm,player,5);
    expect(opens).toBe(1);
  });
});

test('returning player skips unreachable Supabase user endpoint and can retry initial open after online event', async ({browser}) => {
  test.setTimeout(60000);
  await withSyntheticTable(browser, async(gm,player) => {
    await changeFear(gm,player,4);
    let blocked = true, userCalls = 0, opens = 0;
    await player.context().route('**/auth/v1/user',route=>{userCalls++;return route.abort('connectionclosed');});
    await player.context().route('**/functions/v1/roomstep',route=>{
      const action=route.request().postDataJSON().action;
      if(action==='open') {
        opens++;
        if(blocked) return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'server_error'})});
      }
      return route.fallback();
    });
    await player.reload();
    const overlay=player.locator('.player-connection-overlay');
    await expect(overlay.getByText('Не удалось восстановить связь')).toBeVisible({timeout:20000});
    await expect(overlay.getByRole('button',{name:'Диагностика'})).toBeVisible();
    expect(userCalls).toBe(0);
    blocked=false;
    await player.evaluate(()=>window.dispatchEvent(new Event('online')));
    await expect(player.getByLabel('Персонаж игрока')).toContainText(filledCharacterName,{timeout:20000});
    await expect(overlay).toHaveCount(0,{timeout:20000});
    expect(opens).toBe(2);
    expect(userCalls).toBe(0);
    await changeFear(gm,player,5);
  });
});
