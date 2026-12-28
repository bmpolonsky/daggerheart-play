import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { clearTechnicalJournal, getTechnicalJournal } from '../../src/core/observability/technicalJournal';
import { RoomstepTransport } from '../../src/services/roomstep/RoomstepTransport';
import { roomApi } from '../../src/services/roomstep/api';
import { ConnectionDiagnostics } from '../../src/services/p2p/ConnectionDiagnostics';
import { createTestP2PSession, installTimerWindow, ScriptedP2PNetwork } from './helpers';

const auth = vi.hoisted(() => ({
  initialize: async () => ({ error: null }), getUser: vi.fn(), getSession: vi.fn(), signInAnonymously: vi.fn(),
  onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } })
}));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth }) }));

const call = roomApi({ url: 'https://example.invalid', publishableKey: 'SECRET' });
const adapter = () => new RoomstepTransport({ role: 'player', participantId: 'SECRET', worldId: 'SECRET', displayName: 'SECRET' }, call);
const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  clearTechnicalJournal();
  vi.stubGlobal('fetch', fetchMock);
  auth.getUser.mockResolvedValue({ data: { user: { is_anonymous: true } } });
  auth.getSession.mockResolvedValue({ data: { session: { access_token: 'SECRET' } } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('bounds a stalled returning guest check and ignores its late success', async () => {
  vi.useFakeTimers();
  const transport = adapter();
  let finish!: (value: unknown) => void;
  auth.getUser.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const pending = transport.connect('SECRET', 27).catch(error => error);
  await vi.advanceTimersByTimeAsync(100);
  expect(transport.getConnectionDiagnostics()[0]).toMatchObject({ id: 'auth-session', attempt: 27, status: 'running' });
  await vi.advanceTimersByTimeAsync(14900);
  expect(await pending).toMatchObject({ code: 'timeout', stage: 'auth-session' });
  finish({ data: { user: { is_anonymous: true } } });
  await transport.disconnect();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(auth.signInAnonymously).not.toHaveBeenCalled();
  expect(transport.getConnectionDiagnostics()[0]).toMatchObject({ status: 'timed-out', errorCode: 'timeout' });
});

it.each([['open', 'roomstep-open'], ['exchange', 'roomstep-exchange']] as const)(
  'aborts a stalled %s POST and records the stage', async (action, stage) => {
    vi.useFakeTimers();
    const transport = adapter();
    if (action === 'exchange') fetchMock.mockResolvedValueOnce(Response.json({ room: 'test', seat: 'test', peer: 'test' }));
    fetchMock.mockImplementationOnce(() => new Promise(() => {}));
    const pending = transport.connect('SECRET', 18).catch(error => error);
    await vi.advanceTimersByTimeAsync(15000);
    expect(await pending).toMatchObject({ code: 'timeout', stage });
    expect(fetchMock.mock.calls.at(-1)?.[1]?.signal?.aborted).toBe(true);
    expect(getTechnicalJournal().at(-1)).toMatchObject({ operation: stage, phase: 'timed-out', attempt: 18, durationMs: 15000 });
    await transport.disconnect();
  });

it('does not convert a retryable SDK refresh failure into a terminal 401', async () => {
  const diagnostics = new ConnectionDiagnostics(() => {});
  const failure = { name: 'AuthRetryableFetchError', status: 0, message: 'SECRET' };
  auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: failure });
  const exchange = () => call({ action: 'exchange' }, undefined, diagnostics);
  await expect(exchange()).rejects.toBe(failure);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(diagnostics.snapshot()[0]).toMatchObject({ id: 'auth-token', status: 'failed', errorCode: 'network_error' });
  expect(diagnostics.snapshot()[0].httpStatus).toBeUndefined();
  fetchMock.mockResolvedValueOnce(Response.json({}));
  await exchange();
  expect(diagnostics.snapshot()[0].status).toBe('succeeded');
  expect(JSON.stringify(getTechnicalJournal())).not.toContain('SECRET');
});

it('retains the HTTP status from a non-JSON gateway error and lets the GM try again', async () => {
  const restore = installTimerWindow();
  const session = createTestP2PSession(new ScriptedP2PNetwork({ dropSnapshots: 0, dropSnapshotRequests: 0 }), {
    transportFactory: (_, context) => new RoomstepTransport(context!, call)
  });
  try {
    fetchMock.mockImplementation(async () => new Response('<html>SECRET</html>', { status: 503 }));
    for (let i = 1; i <= 2; i++) {
      await expect(session.startGmRoom({ roomId: 'ABC123' })).rejects.toMatchObject({ status: 503 });
      expect(session.session$.get().status).toBe('error');
      expect(session.session$.get().connectionDiagnostics).toContainEqual(expect.objectContaining({
        id: 'roomstep-open', status: 'failed', httpStatus: 503, errorCode: 'server_error'
      }));
      expect(fetchMock).toHaveBeenCalledTimes(i);
    }
    expect(JSON.stringify(getTechnicalJournal())).not.toMatch(/SECRET|ABC123|example.invalid/);
  } finally {
    await session.stop({ forgetSession: false });
    restore();
  }
});

it('reports a non-JSON 200 reply without persisting the interception page', async () => {
  const transport = adapter();
  fetchMock.mockResolvedValueOnce(new Response('<html>SECRET</html>'));
  await expect(transport.connect('SECRET')).rejects.toThrow('invalid_response');
  expect(getTechnicalJournal().at(-1)).toMatchObject({
    operation: 'roomstep-open', phase: 'failed', httpStatus: 200, errorCode: 'server_error'
  });
  expect(JSON.stringify(getTechnicalJournal())).not.toContain('SECRET');
  await transport.disconnect();
});

it('samples the slowest successful exchange without publishing each poll or carrying over an old room', async () => {
  vi.useFakeTimers();
  const diagnostics = new ConnectionDiagnostics(() => {});
  const poll = async (ms: number) => {
    const result = diagnostics.run('roomstep-exchange', async () => {
      await new Promise(resolve => setTimeout(resolve, ms));
    }, 15000, 'changes');
    await vi.advanceTimersByTimeAsync(ms);
    await result;
  };
  const peaks = () => getTechnicalJournal().filter(e => e.operation === 'roomstep-exchange-peak');
  diagnostics.reset(['roomstep-exchange'], 9);
  await poll(2000);
  diagnostics.reset(['roomstep-exchange'], 10);
  await poll(175);
  await poll(850);
  await vi.advanceTimersByTimeAsync(29000);
  expect(peaks()).toHaveLength(0);
  await poll(5);
  expect(peaks()).toMatchObject([{ attempt: 10, phase: 'succeeded', durationMs: 850 }]);
  await vi.advanceTimersByTimeAsync(30000);
  await poll(30);
  expect(peaks().map(entry => entry.durationMs)).toEqual([850, 30]);
});
