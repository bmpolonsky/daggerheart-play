import { test, expect } from 'vitest';
import { token } from '@bmpolonsky/roomstep';
import { testDatabase } from './database.mjs';
import { getTechnicalJournal } from '../../src/core/observability/technicalJournal';
import { RoomstepTransport } from '../../src/services/roomstep/RoomstepTransport';
import { snapshotPersistedState } from '../../src/stores/persistedState';
import { initialBard } from '../../src/domain/audio/bard';
import { resetAllStores } from '../../src/stores/gameStores';

test('two isolated players and GM use Roomstep with SQL, recover a dropped acknowledgement and expire only room data', async () => {
  const { relay, db } = await testDatabase();
  const adapters = [];
  const errors = [];
  let lost = false;
  let offline;
  let guestRequest;
  let droppedChunk = false;
  let holdTail;
  let releaseTail;
  const code = 'ROOM42';
  const world = structuredClone(snapshotPersistedState());
  world.game.tableNotes = 'private GM text';
  const connect = async (uid, peer = uid) => {
    const role = uid === 'alice' ? 'gm' : 'player';
    const adapter = new RoomstepTransport({ role, participantId: peer, initialSnapshot: role === 'gm' ? world : undefined },
      async input => {
        if (uid === 'bob' && input.request?.ops.length) guestRequest = structuredClone(input);
        if (uid === offline) throw new TypeError('offline');
        if (holdTail && input.action === 'upload' && input.part === 1) await holdTail;
        const result = await relay(uid, JSON.parse(JSON.stringify(input)));
        if (!droppedChunk && input.action === 'upload') {
          droppedChunk = true;
          throw new TypeError('chunk committed but reply lost');
        }
        if (uid === 'bob' && input.request?.ops.length && !lost) {
          lost = true;
          throw new TypeError('reply dropped after SQL commit');
        }
        return result;
      });
    adapters.push(adapter);
    const events = [];
    adapter.subscribe(e => events.push(e));
    adapter.onError(e => { if (!['offline', 'reply dropped after SQL commit'].includes(e)) errors.push(e); });
    await adapter.connect(code);
    return { adapter, events };
  };
  const event = (kind, value) => ({ version: 2, channel: 'data', id: token(), sentAt: new Date().toISOString(),
    sender: { peerId: 'fake', role: 'gm' }, payload: { kind, id: token(), value, createdAt: new Date().toISOString() } });
  try {
    const gm = await connect('alice');
    const player = await connect('bob');
    const other = await connect('cara');
    await expect.poll(() => player.events.length, { timeout: 6000 }).toBeGreaterThan(0);
    expect(player.events[0].payload.value.game.tableNotes).toBe('');
    await player.adapter.send(event('feed', 'private request'));
    await expect.poll(() => gm.events.length, { timeout: 5000 }).toBe(1);
    expect(gm.events[0].sender).toEqual({ role: 'player', peerId: 'bob' });
    expect(lost).toBe(true);
    await expect.poll(() => getTechnicalJournal()).toContainEqual(expect.objectContaining({
      operation: 'roomstep-sync', phase: 'failed', errorCode: 'network_error'
    }));
    expect(JSON.stringify(getTechnicalJournal())).not.toContain('reply dropped after SQL commit');
    // The relay must reject a guest checkpoint or table edit before committing
    // it, even if the browser bypasses the UI.
    const edit = structuredClone(guestRequest);
    edit.request.ops[0].body = { type: 'table', id: token() };
    await expect(relay('bob', edit)).rejects.toMatchObject({ code: 'forbidden-command', status: 403 });
    const checkpoint = structuredClone(guestRequest);
    checkpoint.request.checkpoint = { revision: 'invalid' };
    await expect(relay('bob', checkpoint)).rejects.toMatchObject({ code: 'forbidden-frame', status: 403 });
    const { rows: [timing] } = await db.query(
      'select expires - floor(extract(epoch from clock_timestamp()) * 1000)::bigint as remaining from roomstep.rl_rooms'
    );
    expect(Number(timing.remaining)).toBeGreaterThan(86_370_000);
    expect(Number(timing.remaining)).toBeLessThanOrEqual(86_400_000);
    await gm.adapter.send(event('playerRollAck', 'private ack'), 'bob');
    await expect.poll(() => player.events.some(e => e.payload.kind === 'playerRollAck')).toBe(true);
    offline = 'bob';
    world.game.fear = 9;
    await gm.adapter.send(event('snapshot', world));
    await expect.poll(() => other.events.at(-1)?.payload.value.game.fear).toBe(9);
    expect(JSON.stringify(other.events)).not.toContain('private');
    offline = null;
    await expect.poll(() => player.events.at(-1)?.payload.value.game.fear, { timeout: 6000 }).toBe(9);
    const table = world.sceneTable;
    const track = table.scenes[table.liveSceneId].music;
    const liveMusic = client => client.events.at(-1)?.payload.value.bard?.snapshot;
    table.musicDeliveryMode = 'broadcast'; // Legacy world. No tab or stream exists.
    Object.assign(track, { assetId: 'track', deliveryMode: 'broadcast', title: 'Roomstep.wav', playing: true,
      position: 7, volume: 0.25, startedAt: new Date().toISOString() });
    table.assets.track = { id: 'track', storage: 'indexeddb', name: track.title, mimeType: 'audio/wav' };
    const snapshot = { ...initialBard(), revision: 1, assetId: 'track', position: 7, volume: 0.25, startedAtMs: Date.now() };
    world.bard = { gameId: world.game.id, epoch: 'session', snapshot };
    await gm.adapter.send(event('snapshot', world));
    for (const client of [player, other]) {
      await expect.poll(() => liveMusic(client)).toEqual(snapshot);
      expect(client.events.at(-1).payload.value.sceneTable.scenes[table.liveSceneId].music)
        .toMatchObject({ deliveryMode: 'download', playing: false });
    }
    expect(track.deliveryMode).toBe('broadcast');
    const progress = [];
    player.adapter.subscribeBinaryProgress(value => progress.push(value));
    const bytes = Uint8Array.from({ length: 420000 }, (_, i) => i % 251);
    let received;
    let leaked = false;
    player.adapter.subscribeBinary(b => { received = new Uint8Array(b); });
    other.adapter.subscribeBinary(() => { leaked = true; });
    await gm.adapter.sendBinary(bytes, 'bob', { type: 'asset' });
    await expect.poll(() => received?.length, { timeout: 5000 }).toBe(bytes.length);
    expect(Buffer.compare(received, bytes)).toBe(0);
    expect(leaked).toBe(false);
    expect(progress.some(value => value > 0 && value <= 0.5)).toBe(true);
    expect(progress.at(-1)).toBe(1);
    expect(droppedChunk).toBe(true);
    let prefix;
    player.adapter.subscribeBinaryProgress((_fraction, _peer, meta, blob) => {
      if (meta?.asset?.id === 'track') prefix = blob;
    });
    received = undefined;
    holdTail = new Promise(resolve => { releaseTail = resolve; });
    const sending = gm.adapter.sendBinary(bytes, 'bob', { type: 'asset', asset: table.assets.track });
    try {
      await expect.poll(() => prefix?.size, { timeout: 6000 }).toBe(384 * 1024);
      expect(received).toBeUndefined();
      expect(Buffer.compare(new Uint8Array(await prefix.arrayBuffer()), bytes.subarray(0, prefix.size))).toBe(0);
    } finally { releaseTail(); }
    await sending;
    await expect.poll(() => received?.length, { timeout: 5000 }).toBe(bytes.length);
    expect(Buffer.compare(received, bytes)).toBe(0);
    expect(leaked).toBe(false);
    world.bard.snapshot = { ...snapshot, revision: 2, startedAtMs: null, position: 12 };
    await gm.adapter.send(event('snapshot', world));
    await expect.poll(() => liveMusic(player)).toMatchObject({ startedAtMs: null, position: 12 });
    expect(gm.events.length).toBe(1);
    await player.adapter.disconnect();
    const rejoined = await connect('bob', 'replacement');
    expect(rejoined.adapter.peerId).toBe('bob');
    expect(liveMusic(rejoined)).toMatchObject({ assetId: 'track', startedAtMs: null, position: 12 });
    expect(rejoined.events.at(-1).payload.value.game.fear).toBe(9);
    expect(JSON.stringify(rejoined.events)).not.toContain('private');
    await expect(relay('eve', { action: 'open', role: 'gm', code, peer: 'fake' })).rejects.toMatchObject({ status: 409 });
    const [room] = (await db.query('select room from roomstep.play_rooms')).rows;
    await expect(relay('eve', { action: 'download', room: room.room, other: 'alice', part: 0, transfer: 'abc' })).rejects.toMatchObject({status:403});
    await expect(relay('bob', { action: 'close', room: room.room })).rejects.toMatchObject({status:403});
    for (const a of adapters) if (a !== gm.adapter) await a.disconnect();
    await gm.adapter.closeRoom();
    await gm.adapter.disconnect();
    await expect(relay('bob', { action: 'open', role: 'player', code, peer: 'bob' })).rejects.toMatchObject({status:404});
    await expect(relay('bob', { action: 'download', room: room.room, other: 'alice', part: 0, transfer: 'abc' }))
      .rejects.toMatchObject({status:404});
    const fresh = await relay('alice', { action: 'open', role: 'gm', code, peer: 'alice' });
    expect(fresh.room).not.toBe(room.room);
    expect(errors).toEqual([]);
    await db.exec("create table public.dh_world_state(id int); insert into public.dh_world_state values (1); select roomstep.expire_play_rooms()");
    const count = async table => (await db.query('select count(*)::int as n from ' + table)).rows[0].n;
    expect(await count('roomstep.play_chunks')).toBe(4);
    await db.exec('update roomstep.rl_rooms set expires=0; select roomstep.expire_play_rooms()');
    for (const table of ['play_rooms','play_members','play_packets','play_chunks','rl_frames','rl_rooms','rl_seats','rl_events'])
      expect(await count('roomstep.' + table)).toBe(0);
    expect(await count('public.dh_world_state')).toBe(1);
  } finally {
    for (const a of adapters) await a.disconnect();
    await db.close();
    resetAllStores();
  }
}, 40000);

test('GM edits during a requested snapshot use its acknowledged revision, including after rejoin', async () => {
  const { relay, db } = await testDatabase();
  const world = structuredClone(snapshotPersistedState());
  world.game.fear = 0;
  const event = (kind, value) => ({ version: 2, channel: 'data', id: token(), sentAt: new Date().toISOString(),
    payload: { kind, id: token(), value, createdAt: new Date().toISOString() } });
  let hold;
  const gm = new RoomstepTransport({ role: 'gm', participantId: 'gm', initialSnapshot: world }, async input => {
    const result = await relay('gm', input);
    if (hold && input.request?.ops.some(op => op.body.type === 'table')) {
      // The relay has committed the requested snapshot. Delay only the GM's acknowledgement.
      hold.sent.resolve();
      await hold.release.promise;
    }
    return result;
  });
  const player = new RoomstepTransport({ role: 'player', participantId: 'player' }, input => relay('player', input));
  let received;
  player.subscribe(({ payload }) => {
    if (payload.kind === 'snapshot') received = payload.value;
  });
  gm.subscribe(({ sender, payload }) => {
    if (payload.kind === 'snapshotRequest') void gm.send(event('snapshot', world), sender.peerId);
  });
  try {
    await gm.connect('RACE26');
    for (const fear of [5, 3]) {
      received = undefined;
      await player.connect('RACE26');
      await expect.poll(() => received?.game.fear, { timeout: 5000 }).toBe(world.game.fear);
      hold = { sent: Promise.withResolvers(), release: Promise.withResolvers() };
      await player.send(event('snapshotRequest', {}));
      await hold.sent.promise;
      world.game.fear = fear;
      world.game.sessionTitle = 'Round ' + fear;
      await gm.send(event('snapshot', world));
      hold.release.resolve();
      hold = undefined;
      await expect.poll(() => received?.game, { timeout: 5000 }).toMatchObject({ fear, sessionTitle: 'Round ' + fear });
      await player.disconnect();
    }
  } finally {
    hold?.release.resolve();
    await player.disconnect();
    await gm.disconnect();
    await db.close();
  }
}, 25000);
