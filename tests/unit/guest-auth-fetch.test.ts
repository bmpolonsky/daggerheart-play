import { createServer } from 'node:http';
import { once } from 'node:events';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { clearTechnicalJournal, getTechnicalJournal } from '../../src/core/observability/technicalJournal';
import { guestAuthFetch } from '../../src/services/guestAuthFetch';

beforeEach(() => clearTechnicalJournal());
afterEach(() => vi.unstubAllGlobals());

it('records an actual dropped connection without its URL, headers, or message', async () => {
  const server = createServer(req => req.socket.destroy());
  server.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing test port');
    await expect(guestAuthFetch(`http://127.0.0.1:${address.port}/auth/v1/user?private`, {
      method: 'GET', headers: { Authorization: 'Bearer private' }
    })).rejects.toThrow();
    expect(getTechnicalJournal()).toMatchObject([
      { operation: 'auth-get-user', phase: 'running' },
      { operation: 'auth-get-user', phase: 'failed', errorCode: 'network_error', durationMs: expect.any(Number) }
    ]);
    expect(JSON.stringify(getTechnicalJournal())).not.toMatch(/private|Bearer|127\.0\.0\.1|fetch failed/);
  } finally {
    server.close();
  }
});

it('preserves cancellation and returns HTTP responses without reading their body', async () => {
  const answer = new Response('private gateway message', { status: 503 });
  const controller = new AbortController();
  const mock = vi.fn<typeof fetch>(async (_, init) => {
    init?.signal?.throwIfAborted();
    return answer;
  });
  vi.stubGlobal('fetch', mock);
  const call = () => guestAuthFetch('https://example.invalid/auth/v1/token?grant_type=refresh_token', {
    method: 'POST', body: 'private refresh_token', signal: controller.signal
  });
  expect(await call()).toBe(answer);
  expect(answer.bodyUsed).toBe(false);
  expect(getTechnicalJournal().at(-1)).toMatchObject({ operation: 'auth-post-refresh', phase: 'failed', httpStatus: 503 });
  controller.abort();
  await expect(call()).rejects.toBe(controller.signal.reason);
  expect(getTechnicalJournal().at(-1)).toMatchObject({ operation: 'auth-post-refresh', phase: 'cancelled' });
  expect(JSON.stringify(getTechnicalJournal())).not.toMatch(/private|example|refresh_token/);
});

it('reports success only after the SDK reads the body once', async () => {
  const answer = Response.json({ id: 'private-user' });
  vi.stubGlobal('fetch', async () => answer);
  const received = await guestAuthFetch('https://example.invalid/auth/v1/user', { method: 'GET' });
  expect(received.bodyUsed).toBe(false);
  expect(getTechnicalJournal().at(-1)).toMatchObject({ operation: 'auth-get-user', phase: 'running', httpStatus: 200 });
  expect(await received.json()).toEqual({ id: 'private-user' });
  expect(received.bodyUsed).toBe(true);
  expect(getTechnicalJournal().at(-1)).toMatchObject({ operation: 'auth-get-user', phase: 'succeeded', httpStatus: 200 });
  expect(JSON.stringify(getTechnicalJournal())).not.toContain('private-user');
});

it('preserves an invalid JSON exception and records only the safe code', async () => {
  vi.stubGlobal('fetch', async () => new Response('PRIVATE gateway'));
  const received = await guestAuthFetch('https://example.invalid/auth/v1/signup', { method: 'POST' });
  await expect(received.json()).rejects.toBeInstanceOf(SyntaxError);
  expect(getTechnicalJournal().at(-1)).toMatchObject({
    operation: 'auth-post-signup', phase: 'failed', httpStatus: 200, errorCode: 'invalid_data'
  });
  expect(JSON.stringify(getTechnicalJournal())).not.toContain('PRIVATE');
});
