import { expect, test } from '@playwright/test';

// Run only against a separate local build with the fake Supabase URL below and
// a nonempty fixture-only publishable key. The normal offline artifact has no
// auth configuration and cannot exercise this dialog.
test.skip(process.env.DAGGERHEART_AUTH_FIXTURE !== '1', 'Requires the isolated auth fixture build, not the production-free preview.');
test.use({ serviceWorkers: 'block' });

test('email login failure remains visible after toast expiry and clears on a successful retry', async ({ page, baseURL }) => {
  const localOrigin = new URL(baseURL!).origin;
  // No external request is allowed to escape this synthetic test, even if the
  // wrong build was accidentally served.
  await page.route('**/*', async (route) => {
    if (new URL(route.request().url()).origin === localOrigin) await route.continue();
    else await route.abort();
  });
  let attempts = 0;
  await page.route('https://auth-fixture.invalid/**', async (route) => {
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'apikey,authorization,content-type,x-client-info,x-supabase-api-version',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      // The installed SDK reads `code` only for versioned Auth responses.
      'x-supabase-api-version': '2024-01-01',
      'access-control-expose-headers': 'x-supabase-api-version'
    };
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers });
      return;
    }
    if (!new URL(route.request().url()).pathname.endsWith('/otp')) {
      await route.fulfill({ status: 401, contentType: 'application/json', headers, body: JSON.stringify({ message: 'Fixture signed out' }) });
      return;
    }
    attempts += 1;
    await route.fulfill({
      status: attempts === 1 ? 400 : 200,
      contentType: 'application/json',
      headers,
      body: JSON.stringify(attempts === 1 ? { code: 'over_email_send_rate_limit', msg: 'Fixture OTP rejection' } : {})
    });
  });

  await page.goto('/');
  const signIn = page.getByRole('button', { name: 'Войти', exact: true });
  await page.getByRole('button', { name: 'Мастер', exact: true }).click();
  await expect(signIn).toHaveCount(0);
  await page.getByRole('button', { name: 'Мои миры' }).click();
  await expect(signIn).toHaveCount(0);
  await page.getByRole('button', { name: 'Резервные копии', exact: true }).click();
  await signIn.click();
  const dialog = page.getByRole('dialog', { name: 'Аккаунт мастера', exact: true });
  await dialog.getByLabel('Почта мастера', { exact: true }).fill('qa@example.test');
  await dialog.getByRole('button', { name: 'Отправить ссылку', exact: true }).click();
  const error = dialog.getByRole('alert');
  await expect(error).toContainText('Не удалось отправить ссылку для входа.');
  await expect(error).toContainText('Слишком много запросов на письмо.');
  await expect(error).toContainText('over_email_send_rate_limit');
  await expect(error).toContainText('HTTP 400');
  await expect(dialog).not.toContainText('Fixture OTP rejection');
  await page.clock.install();
  await page.clock.fastForward(4_000);
  await expect(error).toBeVisible();
  await dialog.getByLabel('Почта мастера', { exact: true }).fill('qa-retry@example.test');
  await expect(error).toBeVisible();
  await dialog.getByRole('button', { name: 'Отправить ссылку', exact: true }).click();
  await expect(dialog.getByText('Запрос принят сервисом входа. Проверьте почту и спам; доставка письма может занять несколько минут.', { exact: true })).toBeVisible();
  await expect(error).toHaveCount(0);
  expect(attempts).toBe(2);
});

test('cloud account is scoped to backups, including PKCE return and logout', async ({ page, baseURL }, info) => {
  const user = { id: 'demo-owner', email: 'master@example.test', is_anonymous: false, aud: 'authenticated' };
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const calls: string[] = [];
  let uploaded: Buffer | undefined;
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === new URL(baseURL!).origin) return route.continue();
    if (url.hostname !== 'auth-fixture.invalid') return route.abort();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': req.headers()['access-control-request-headers'] || '*' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    calls.push(url.pathname);
    const reply = (json: unknown) => route.fulfill({ headers, json });
    if (url.pathname.endsWith('/otp')) return reply({});
    if (url.pathname.endsWith('/token')) return reply({ user, token_type: 'bearer', expires_in: 3600,
      access_token: 'test-session', refresh_token: 'test-refresh' });
    if (url.pathname.endsWith('/user')) return reply(user);
    if (url.pathname.endsWith('/logout')) return route.fulfill({ status: 204, headers });
    if (url.pathname.endsWith('/list/world-backups')) return reply([{ name: 'demo.dhworld' }]);
    if (req.method() === 'POST' && url.pathname.endsWith('.dhworld')) {
      const data = req.postDataBuffer()!;
      const form = await new Response(Uint8Array.from(data), { headers: { 'Content-Type': req.headers()['content-type'] } }).formData();
      const archive = [...form.values()].find(value => typeof value !== 'string');
      if (!(archive instanceof Blob)) throw new Error('Missing .dhworld upload');
      uploaded = Buffer.from(await archive.arrayBuffer());
      return reply({ Key: 'demo-owner/demo.dhworld' });
    }
    if (uploaded && url.pathname.endsWith('/demo-owner/demo.dhworld') && !url.pathname.includes('/info/')) {
      return route.fulfill({ headers, contentType: 'application/zip', body: uploaded });
    }
    if (url.pathname.endsWith('/demo-owner/demo.dhworld')) return reply({ metadata: { worldName: 'Долина туманов', gameCount: 2 } });
    return route.abort();
  });
  await page.goto('/');
  await button('Мои миры').click();
  await expect(button('Войти')).toHaveCount(0);
  await button('Новый мир').click();
  await expect(page.getByText('Новый мир создан.')).toBeVisible();
  expect(calls).toEqual([]);
  await button('Резервные копии').click();
  await button('Войти').click();
  await page.getByLabel('Почта мастера').fill(user.email);
  await button('Отправить ссылку').click();
  await expect(page.getByText(/Запрос принят сервисом/)).toBeVisible();
  await page.goto('/?code=test-return');
  await expect(button(user.email)).toBeVisible();
  await expect(page.getByText('Долина туманов')).toBeVisible();
  await page.screenshot({ path: info.outputPath('account.png') });
  await button('В облако').click();
  await expect(page.getByText(/сохранён на сервере/)).toBeVisible();
  expect(uploaded?.subarray(0, 2).toString()).toBe('PK');
  await button('Восстановить').click();
  await expect(page.getByText(/скачан на устройство/)).toBeVisible();
  await expect(page.getByLabel('Мир для копирования').locator('option')).toHaveCount(2);
  await button('Миры').click();
  await expect(button(user.email)).toHaveCount(0);
  await expect(page.getByText('Долина туманов')).toHaveCount(0);
  await button('Закрыть миры').click();
  await expect(button(user.email)).toHaveCount(0);
  await button('Мои миры').click();
  await button('Резервные копии').click();
  await button(user.email).click();
  await button('Выйти').click();
  await expect(button('Войти')).toBeVisible();
  await expect(page.getByText('Долина туманов')).toHaveCount(0);
  expect(calls).toContain('/auth/v1/logout');
});
