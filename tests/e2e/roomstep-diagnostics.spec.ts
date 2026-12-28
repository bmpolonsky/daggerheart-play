import { expect, test, type Page } from '@playwright/test';
import { probeRoomstep } from './roomstep-probe';
import { TECHNICAL_JOURNAL_STORAGE_KEY } from '../../src/core/observability/technicalJournal';

test.use({ trace: 'off', video: 'off', screenshot: 'off', serviceWorkers: 'block' });
test.beforeEach(async ({ context }) => {
  test.skip(!process.env.ROOMSTEP_QA_PORT, 'Only via local Roomstep runner');
  await context.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
});

async function openDiagnostics(page: Page) {
  await page.getByRole('button', { name: /Открыть диагностику соединения/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Диагностика соединения' });
  await dialog.getByText('Технические данные', { exact: true }).click();
  await dialog.getByText('Исходный JSON отчёта', { exact: true }).click();
  return dialog;
}

test('mobile invite shows stalled signup before handshake and preserves timeout after reload', async ({ page, context }) => {
  test.setTimeout(45000);
  await page.setViewportSize({ width: 390, height: 844 });
  let attempts = 0;
  await context.route('**/auth/v1/signup*', () => { attempts++; });
  await page.goto('/#/join/ABC123');
  const dialog = await openDiagnostics(page);
  const hint = dialog.getByLabel('Состояние подключения').getByRole('status');
  await expect(hint).toContainText('Сейчас: Гостевой вход в Supabase');
  await expect(hint).toContainText('Нет ответа', { timeout: 19000 });
  const report = JSON.parse(await dialog.locator('.player-tools-technical-report').innerText());
  expect(report.session.status).toBe('error');
  expect(report.session.transportMode).toBe('roomstep');
  const signup = report.session.connectionDiagnostics.find((stage: { id: string }) => stage.id === 'auth-sign-in');
  expect(signup).toMatchObject({ status: 'timed-out', errorCode: 'timeout', timeoutMs: 15000 });
  expect(report.session.connectionDiagnostics).toContainEqual(expect.objectContaining({
    id: 'handshake', attempt: signup.attempt, status: 'pending', elapsedMs: null
  }));
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Повторить подключение' })).toBeVisible();
  expect(attempts).toBe(1);
  expect(JSON.stringify(report)).not.toMatch(/ABC123|127\.0\.0\.1|local-test-only/);
  await page.reload();
  const journal = await page.evaluate(key => JSON.parse(sessionStorage.getItem(key) ?? '[]'), TECHNICAL_JOURNAL_STORAGE_KEY);
  expect(journal).toContainEqual(expect.objectContaining({ operation: 'auth-sign-in', phase: 'timed-out', errorCode: 'timeout' }));
});

test('real invite reports an exchange outage and recovery without a new guest login', async ({ page: gm, browser }) => {
  test.setTimeout(45000);
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  try {
    await phone.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    let offline = false;
    let opens = 0;
    await probeRoomstep(phone, ({ action }) => {
      if (action === 'open') opens++;
      if (offline && action === 'exchange') return false;
    });
    await gm.goto('/');
    await gm.getByRole('button', { name: 'Мастер', exact: true }).click();
    await gm.getByRole('button', { name: 'Открыть игру', exact: true }).click();
    await gm.getByRole('button', { name: /Сетевая игра:/ }).click();
    const net = gm.getByRole('dialog', { name: 'Сетевая игра' });
    const start = net.getByRole('button', { name: 'Запустить сетевую игру' });
    if (await start.isVisible()) await start.click();
    const link = net.getByRole('textbox', { name: 'Ссылка приглашения' });
    await expect(link).toHaveValue(/^http:\/\/127.0.0.1:\d+\/#\/join\//, { timeout: 15000 });
    const player = await phone.newPage();
    await player.goto(await link.inputValue());
    const dialog = await openDiagnostics(player);
    const report = dialog.locator('.player-tools-technical-report');
    const session = async () => JSON.parse(await report.innerText()).session;
    await expect.poll(session, { timeout: 15000 }).toMatchObject({ connected: true, snapshotReceived: true, peers: 1, directPeers: 0 });
    offline = true;
    const hint = dialog.getByLabel('Состояние подключения').getByRole('status');
    await expect(hint).toContainText('Обмен данными Roomstep');
    await expect(hint).toContainText('Сетевая ошибка');
    const outage = await session();
    expect(outage.connectionDiagnostics).toContainEqual(expect.objectContaining({
      id: 'roomstep-exchange', status: 'failed', errorCode: 'network_error'
    }));
    offline = false;
    await expect.poll(session, { timeout: 10000 }).toMatchObject({ status: 'connected', connected: true });
    await expect(hint).not.toContainText('Сетевая ошибка');
    const { journal } = JSON.parse(await report.innerText());
    expect(journal.filter((e: { operation: string }) => e.operation === 'roomstep-exchange')
      .map((e: { phase: string }) => e.phase)).toEqual(['running', 'succeeded', 'failed', 'succeeded']);
    expect(opens).toBe(1);
  } finally {
    await phone.close();
  }
});

test('a failed guest login stays visible until the user retries', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  let attempts = 0;
  await context.route('**/auth/v1/signup*', route => {
    attempts++;
    return route.fulfill({ status: attempts === 1 ? 400 : 429, json: { message: 'PRIVATE' } });
  });
  await page.goto('/#/join/ABC123');
  const lobby = page.getByLabel('Лобби игрока');
  const retry = lobby.getByRole('button', { name: 'Повторить подключение' });
  await expect(retry).toBeVisible();
  await expect(lobby).toContainText('HTTP 400');
  await expect(lobby).not.toContainText('PRIVATE');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(attempts).toBe(1);
  await retry.click();
  await expect(lobby).toContainText('HTTP 429');
  expect(attempts).toBe(2);
});

test('reopening the invitation offline reports the saved guest check before room open', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let logins = 0;
  let opens = 0;
  let checks = 0;
  await context.route('**/auth/v1/signup*', route => { logins++; return route.continue(); });
  await context.route('**/functions/v1/roomstep', route => {
    opens++;
    return route.fulfill({ status: 503, contentType: 'text/html', body: '<html>PRIVATE</html>' });
  });
  await page.goto('/#/join/ABC123');
  const lobby = page.getByLabel('Лобби игрока');
  await expect(lobby).toContainText('Вход в комнату Roomstep. HTTP 503');
  // Hold the legacy Supabase Web Lock across reload. The pinned guest SDK
  // uses no custom lock and should reach the real fetch boundary anyway.
  const holder = await context.newPage();
  await holder.goto('/');
  await holder.evaluate(() => new Promise<void>(resolve => {
    void navigator.locks.request('lock:daggerheart-supabase-player', () => {
      resolve();
      return new Promise<void>(() => {});
    });
  }));
  await context.route('**/auth/v1/user*', route => { checks++; return route.abort(); });
  await page.reload();
  await expect(lobby).toContainText('Проверка входа в Supabase. Сетевая ошибка');
  const dialog = await openDiagnostics(page);
  const report = JSON.parse(await dialog.locator('.player-tools-technical-report').innerText());
  expect(report.session.connectionDiagnostics).toContainEqual(expect.objectContaining({
    id: 'auth-session', status: 'failed', errorCode: 'network_error'
  }));
  expect(report.journal).toContainEqual(expect.objectContaining({ operation: 'roomstep-open', httpStatus: 503 }));
  expect(report.journal).toContainEqual(expect.objectContaining({
    operation: 'auth-get-user', phase: 'failed', errorCode: 'network_error'
  }));
  expect(report.journal).toContainEqual(expect.objectContaining({
    operation: 'auth-post-signup', phase: 'succeeded', httpStatus: 200
  }));
  expect(JSON.stringify(report)).not.toMatch(/PRIVATE|ABC123|127\.0\.0\.1/);
  expect({ logins, opens, checks }).toEqual({ logins: 1, opens: 1, checks: 1 });
});

for (const expired of [false, true]) {
  test(`returning guest retries after a stalled ${expired ? 'refresh POST' : 'user GET'} without reloading`, async ({ page, context }) => {
    test.setTimeout(45000);
    await page.setViewportSize({ width: 390, height: 844 });
    const user = { id: 'private-fixture', is_anonymous: true };
    const session = { access_token: 'private-access', refresh_token: 'private-refresh', user, expires_in: 3600, token_type: 'bearer' };
    await page.addInitScript(({ session, expired }) => {
      localStorage.setItem('daggerheart-supabase-player', JSON.stringify({
        ...session, expires_at: Math.floor(Date.now() / 1000) + (expired ? -60 : 3600)
      }));
    }, { session, expired });
    let signups = 0, refreshes = 0, users = 0, opens = 0;
    await context.route('**/auth/v1/signup*', route => { signups++; return route.abort(); });
    await context.route('**/auth/v1/token*', route => {
      refreshes++;
      if (expired && refreshes === 1) return;
      return route.fulfill({ json: session });
    });
    await context.route('**/auth/v1/user*', route => {
      users++;
      if (!expired && users === 1) return;
      return route.fulfill({ json: user });
    });
    await context.route('**/functions/v1/roomstep', route => {
      opens++;
      return route.fulfill({ status: 503, json: { error: 'server_error' } });
    });
    await page.goto('/#/join/ABC123');
    const dialog = await openDiagnostics(page);
    const hint = dialog.getByLabel('Состояние подключения').getByRole('status');
    await expect(hint).toContainText('Нет ответа', { timeout: 19000 });
    const report = JSON.parse(await dialog.locator('.player-tools-technical-report').innerText());
    expect(report.session.connectionDiagnostics).toContainEqual(expect.objectContaining({
      id: 'auth-session', status: 'timed-out', errorCode: 'timeout'
    }));
    expect(opens).toBe(0);
    const operation = expired ? 'auth-post-refresh' : 'auth-get-user';
    await expect.poll(async () => {
      const data = JSON.parse(await dialog.locator('.player-tools-technical-report').innerText());
      return data.journal;
    }).toContainEqual(expect.objectContaining({ operation, phase: 'timed-out', errorCode: 'timeout' }));
    expect(JSON.stringify(report)).not.toMatch(/private-|ABC123|127\.0\.0\.1|refresh_token|local-test-only/);
    await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
    await page.getByRole('button', { name: 'Повторить подключение' }).click();
    await expect.poll(() => opens, { timeout: 9000 }).toBe(1);
    expect({ signups, refreshes, users }).toEqual({ signups: 0, refreshes: expired ? 2 : 0, users: expired ? 1 : 2 });
  });
}
