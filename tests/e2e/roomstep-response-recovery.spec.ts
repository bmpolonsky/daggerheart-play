import { expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { TECHNICAL_JOURNAL_STORAGE_KEY } from '../../src/core/observability/technicalJournal';

test.use({ trace: 'off', screenshot: 'off', video: 'off', serviceWorkers: 'block' });

test('guest check distinguishes 200 headers from an unfinished response, then retries', async ({ page, context }) => {
  test.skip(!process.env.ROOMSTEP_QA_PORT, 'Only via local Roomstep runner');
  test.setTimeout(42000);
  await context.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  let gets = 0, signups = 0, opens = 0;
  // A fulfilled Playwright route cannot reproduce a partially delivered response.
  const server = createServer(async (_req, res) => {
    const first = ++gets === 1;
    if (first) await delay(9500);
    res.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'application/json' });
    res.write('{"id":"private-fixture",');
    if (!first) res.end('"is_anonymous":true}');
  });
  server.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('Cannot start fixture');
    await page.addInitScript(port => {
      localStorage.setItem('daggerheart-supabase-player', JSON.stringify({
        access_token: 'private-access', refresh_token: 'private-refresh',
        expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'private-fixture', is_anonymous: true }
      }));
      const native = window.fetch.bind(window);
      window.fetch = (input, init) => String(input).endsWith('/auth/v1/user')
        ? native('http://127.0.0.1:' + port + '/', { signal: init?.signal })
        : native(input, init);
    }, address.port);
    await context.route('**/auth/v1/signup*', route => { signups++; return route.abort(); });
    await context.route('**/functions/v1/roomstep', route => {
      opens++;
      return route.fulfill({ status: 503, json: { error: 'server_error' } });
    });
    await page.goto('/#/join/QA001X');
    const retry = page.getByRole('button', { name: 'Повторить подключение' });
    await retry.waitFor({ timeout: 22000 });
    const journal = () => page.evaluate(key => JSON.parse(sessionStorage.getItem(key) ?? '[]'), TECHNICAL_JOURNAL_STORAGE_KEY);
    await expect.poll(journal).toContainEqual(expect.objectContaining({
      operation: 'auth-get-user', phase: 'timed-out', httpStatus: 200, errorCode: 'timeout'
    }));
    const entries = await journal();
    expect(entries).toContainEqual(expect.objectContaining({ operation: 'auth-get-user', phase: 'running', httpStatus: 200 }));
    expect(entries).not.toContainEqual(expect.objectContaining({ operation: 'auth-get-user', phase: 'succeeded' }));
    expect(JSON.stringify(entries)).not.toMatch(/private|127\.0\.0\.1|refresh_token|access_token/);
    expect(opens).toBe(0);
    await retry.click();
    await expect.poll(() => opens).toBe(1);
    expect(await journal()).toContainEqual(expect.objectContaining({ operation: 'auth-get-user', phase: 'succeeded', httpStatus: 200 }));
    expect({ gets, signups }).toEqual({ gets: 2, signups: 0 });
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
