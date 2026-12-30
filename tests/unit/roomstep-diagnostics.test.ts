import { randomBytes } from 'node:crypto';
import { emptyBoard } from '../../src/domain/roomstep/board';
import { resetAllStores } from '../../src/stores/gameStores';
import { snapshotPersistedState } from '../../src/stores/persistedState';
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
  auth.getSession.mockResolvedValue({ data: { session: { access_token: 'SECRET', user: { is_anonymous: true } } } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('bounds a stalled returning guest session check and ignores its late success', async () => {
  vi.useFakeTimers();
  const transport = adapter();
  let finish!: (value: unknown) => void;
  auth.getSession.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const pending = transport.connect('SECRET', 27).catch(error => error);
  await vi.advanceTimersByTimeAsync(100);
  expect(transport.getConnectionDiagnostics()[0]).toMatchObject({ id: 'auth-session', attempt: 27, status: 'running' });
  await vi.advanceTimersByTimeAsync(14900);
  expect(await pending).toMatchObject({ code: 'timeout', stage: 'auth-session' });
  finish({ data: { session: { access_token: 'SECRET', user: { is_anonymous: true } } } });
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

it('opens a Roomstep connection with a cached guest without calling the user endpoint', async () => {
  const diagnostics = new ConnectionDiagnostics(() => {});
  auth.getUser.mockRejectedValueOnce(new TypeError('network closed'));
  fetchMock.mockResolvedValueOnce(Response.json({ room: 'test' }));
  await expect(call({ action: 'open' }, undefined, diagnostics)).resolves.toEqual({ room: 'test' });
  expect(auth.getUser).not.toHaveBeenCalled();
  expect(auth.signInAnonymously).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(diagnostics.snapshot().map(stage => stage.status)).toEqual(['succeeded', 'succeeded', 'succeeded']);
});

it('a real HTTP 401 on open performs one verified guest check and repeats open', async () => {
  const diagnostics = new ConnectionDiagnostics(() => {});
  fetchMock.mockResolvedValueOnce(Response.json({ error: 'unauthorized' }, { status: 401 }));
  fetchMock.mockResolvedValueOnce(Response.json({ room: 'test' }));
  await expect(call({ action: 'open' }, undefined, diagnostics)).resolves.toEqual({ room: 'test' });
  expect(auth.getUser).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledTimes(2);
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

it('retains an oversized queued board, reports its exact size, and recovers on a smaller snapshot', async () => {
  resetAllStores();
  const transport = new RoomstepTransport({ role: 'gm', participantId: 'SECRET', displayName: 'SECRET', worldId: 'SECRET' }, call);
  const failed = vi.fn();
  transport.onError(failed);
  const client = { state: emptyBoard(), status: { caughtUp: true, pending: 0, seq: 0 },
    pending: [], send: vi.fn() };
  const internal = transport as unknown as {
    session: typeof client; member: { room: string; peer: string; gm: string; seat: string };
    queued?: { state: ReturnType<typeof snapshotPersistedState> }; update(): void;
  };
  internal.session = client;
  internal.member = { room: 'SECRET', peer: 'SECRET', gm: 'SECRET', seat: 'SECRET' };
  const snapshot = structuredClone(snapshotPersistedState());
  snapshot.game.sessionTitle = randomBytes(400000).toString('base64');
  const publish = (value: typeof snapshot) => transport.send({
    version: 2, id: 'event', sentAt: new Date().toISOString(), channel: 'data',
    sender: { role: 'gm', peerId: 'SECRET' },
    payload: { id: 'event', kind: 'snapshot', authorId: 'SECRET', createdAt: new Date().toISOString(), value }
  });
  await expect(publish(snapshot)).rejects.toMatchObject({ code: 'board_too_large', limitBytes: 235000 });
  expect(internal.queued?.state).toBe(snapshot);
  expect(client.send).not.toHaveBeenCalled();
  expect(failed).toHaveBeenCalledTimes(1);
  expect(transport.getConnectionDiagnostics()).toContainEqual(expect.objectContaining({
    id: 'roomstep-board', status: 'failed', errorCode: 'board_too_large', limitBytes: 235000
  }));
  const event = getTechnicalJournal().at(-1)!;
  expect(event).toMatchObject({ operation: 'roomstep-board', phase: 'failed', errorCode: 'board_too_large', limitBytes: 235000 });
  expect(event.byteSize).toBeGreaterThan(235000);
  expect(JSON.stringify(getTechnicalJournal())).not.toContain('SECRET');
  internal.update();
  expect(failed).toHaveBeenCalledTimes(1); // idle polling doesn't repeatedly attempt the invalid board
  expect(client.send).not.toHaveBeenCalled();
  await publish(snapshotPersistedState());
  expect(client.send).toHaveBeenCalled();
  expect(internal.queued).toBeUndefined();
  expect(transport.getConnectionDiagnostics()).toContainEqual(expect.objectContaining({ id: 'roomstep-board', status: 'succeeded' }));
  expect(getTechnicalJournal().at(-1)).toMatchObject({ operation: 'roomstep-board', phase: 'succeeded' });
});

it('records actual upload and download bytes and durations without file names or identities', async () => {
  const bytes = new Uint8Array(500000).fill(42);
  const uploaded: string[] = [];
  const roomCall = vi.fn(async (body: Record<string, unknown>) => {
    if (body.action === 'upload') { uploaded.push(String(body.data)); return {}; }
    if (body.action === 'download') return { data: uploaded[Number(body.part)] };
    throw new Error('Unexpected action');
  });
  const transport = new RoomstepTransport({ role: 'gm', participantId: 'private-peer', worldId: 'SECRET', displayName: 'SECRET' }, roomCall as never);
  const internal = transport as unknown as {
    member: { room: string; peer: string; gm: string; seat: string };
    receiveFile(peer: string, payload: Record<string, unknown>): Promise<void>;
  };
  internal.member = { room: 'SECRET', peer: 'private-peer', gm: 'private-peer', seat: 'SECRET' };
  vi.spyOn(transport, 'send').mockResolvedValue();
  await transport.sendBinary(bytes, 'peer-private', { filename: 'private.png' });
  expect(uploaded).toHaveLength(2);
  const received = vi.fn();
  transport.subscribeBinary(received);
  await internal.receiveFile('private-peer', { transfer: 'upload_123', count: uploaded.length, metadata: { filename: 'private.png' } });
  expect(new Uint8Array(received.mock.calls[0][0])).toEqual(bytes);
  expect(getTechnicalJournal().filter(e => e.operation.startsWith('roomstep-file'))).toMatchObject([
    { operation: 'roomstep-file-upload', byteSize: 500000, phase: 'succeeded', durationMs: expect.any(Number) },
    { operation: 'roomstep-file-download', byteSize: 500000, phase: 'succeeded', durationMs: expect.any(Number) }
  ]);
  expect(JSON.stringify(getTechnicalJournal())).not.toMatch(/SECRET|private|upload_123/);
});
