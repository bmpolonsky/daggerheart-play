import { check, invitations, isObject, key, RoomError, token, type Pull } from '@bmpolonsky/roomstep';
import { postgresStore, relay, type Store, type Transaction, type Query } from '@bmpolonsky/roomstep/server';
import type postgres from 'postgres';

const GAME = 'daggerheart.play.v1';
const GM = 'gm';
const slots = Array.from({ length: 15 }, (_, i) => 'guest' + i);
const playerEvents = new Set([
  'actor', 'asset', 'feed', 'playerActivation', 'playerCharacterCreate', 'playerDecision',
  'playerRequest', 'playerRestChoice', 'playerRollIntent', 'playerTokenMove', 'presence',
  'snapshotRequest', 'sessionCapabilities'
]);

// Caller identity is verified by the Edge Function. Never trust sender/role from the wire.
type Member = { room: string; seat: string; peer: string };
type Room = { room: string; creator: string; invitations: Record<string, string> };

function within(tx: Transaction) {
  const store: Store = { transaction: async (_, work) => work(tx) };
  return relay(store, (game, owner, seat, command) => game === GAME && isObject(command) &&
    key(command.id) && ((command.type === 'packet' && Object.keys(command).length === 2) || (command.type === 'table' && seat === owner)));
}

async function open(tx: Transaction, uid: string, input: Record<string, unknown>) {
  const { code, role, peer } = input;
  check(typeof code === 'string' && /^[A-Z0-9]{6}$/.test(code) && key(peer), 'bad-code');
  check(role === 'gm' || role === 'player', 'bad-role');
  // The outer lock is on the code. A new incarnation gets a new id.
  const [existing] = await tx.query<Room>(
    'select p.*, r.creator from play_rooms p join rl_rooms r on p.room=r.id where p.code=$1 and r.expires>$2',
    [code, tx.now]);
  const send = within(tx);
  let room = existing;
  if (!room) {
    check(role === GM, 'missing-room', 404);
    await tx.query('select roomstep.expire_play_rooms()', []);
    await tx.query('select pg_advisory_xact_lock(hashtextextended($1,1))', [uid]);
    const [quota] = await tx.query<{ n: number }>('select count(*)::int n from rl_rooms where creator=$1 and game=$2', [uid, GAME]);
    check(quota.n < 24, 'room-limit', 429);
    const { owner, seats } = invitations(GM, slots);
    room = { room: owner.room, invitations: seats, creator: uid };
    await send(uid, { ...owner, instance: token(), action: 'create', game: GAME, clock: false,
      mode: 'fixed', seats, state: { revision: 'empty', view: null, stream: null } });
    // postgres.js serializes JSONB parameters itself. These values are already encoded.
    await tx.query('insert into play_rooms values ($1,$2,$3::text::jsonb)',
      [code, room.room, JSON.stringify(seats)]);
  }
  check((role === GM) === (room.creator === uid), 'room-exists', 409);
  const [prior] = await tx.query<Member>(
    'select m.* from play_members m join rl_seats s using(room,seat) where s.room=$1 and s.subject=$2',
    [room.room, uid]);
  let seat = prior?.seat;
  if (!prior) {
    seat = GM;
    if (role !== GM) {
      seat = Object.keys(room.invitations)[0];
      check(seat, 'room-full', 409);
      await send(uid, { action: 'sync', game: GAME, room: room.room, seat, instance: token(),
        invitation: room.invitations[seat], cursor: null, epoch: 0, ops: [] });
      await tx.query('update play_rooms set invitations=invitations-$2::text where room=$1', [room.room, seat]);
    }
    const conflict = await tx.query('select 1 from play_members where room=$1 and peer=$2', [room.room, peer]);
    check(!conflict.length, 'peer-in-use', 409);
    await tx.query('insert into play_members values ($1,$2,$3)', [room.room, seat, peer]);
  }
  const [host] = await tx.query<Member>("select peer from play_members where room=$1 and seat='gm'", [room.room]);
  return { room: room.room, seat, peer: prior?.peer ?? peer, gm: host.peer };
}

async function file(tx: Transaction, member: Member, input: Record<string, unknown>) {
  const { room, peer } = member;
  const { transfer, part, other, data } = input;
  check(key(transfer) && key(other) && typeof part === 'number' && Number.isInteger(part) && part >= 0 && part < 384, 'bad-part');
  if (input.action === 'upload') {
    check(typeof data === 'string' && data.length <= 524288 && /^[A-Za-z0-9+/]+=*$/.test(data), 'bad-file');
    const [dest] = await tx.query<Member>('select seat from play_members where room=$1 and peer=$2', [room, other]);
    check(dest && (dest.seat === GM) !== (member.seat === GM), 'forbidden-file', 403);
    await tx.query("insert into play_chunks values ($1,$2,$3,$4,$5,decode($6,'base64')) on conflict do nothing",
      [room, peer, other, transfer, part, data]);
    return {};
  }
  check(input.action === 'download', 'bad-action');
  const [row] = await tx.query<{ data: string }>(
    "select encode(payload,'base64') as data from play_chunks where room=$1 and sender=$2 and transfer=$3 and part=$4 and recipient=$5",
    [room, other, transfer, part, peer]);
  check(row, 'missing-file', 404);
  return row;
}

async function exchange(tx: Transaction, uid: string, member: Member, input: Record<string, unknown>) {
  const request = input.request as Pull;
  check(request?.action === 'sync' && request.game === GAME && request.room === member.room &&
    request.seat === member.seat && !request.invitation, 'bad-session', 403);
  const host = member.seat === GM;
  check(host || request.checkpoint === undefined, 'forbidden-frame', 403);
  const result = await within(tx)(uid, request);
  const packets = input.packets;
  check(isObject(packets), 'bad-packets');
  for (const op of request.ops) {
    if (!isObject(op.body) || op.body.type !== 'packet') continue;
    const p = packets[op.id];
    check(isObject(p) && isObject(p.envelope) && op.body.id === op.id, 'missing-packet');
    const { channel, payload, id, sentAt } = p.envelope;
    check((channel === 'data' || channel === 'control') && key(id) && typeof sentAt === 'string' &&
      isObject(payload) && payload.kind !== 'snapshot', 'bad-envelope');
    if (!host) {
      check(channel === 'control' ? ['hello','goodbye','player-ping','heartbeat','file'].includes(String(payload.type))
        : playerEvents.has(String(payload.kind)), 'forbidden-event', 403);
    }
    const target = host ? p.target ?? null : p.gm;
    check(target === null || key(target), 'bad-target');
    if (!host) {
      const [gm] = await tx.query<Member>("select peer from play_members where room=$1 and seat='gm'", [member.room]);
      check(target === gm.peer, 'forbidden-target', 403);
    }
    const envelope = { version: 2, id, channel, sentAt, payload, sender: { peerId: member.peer, role: host ? GM : 'player' } };
    const receipt = result.receipts.find(r => r.id === op.id)!;
    if (receipt.seq > result.base.seq) {
      await tx.query('insert into play_packets values($1,$2,$3,$4::text::jsonb) on conflict do nothing',
        [member.room, receipt.seq, target, JSON.stringify(envelope)]);
    }
  }
  if (result.saved) await tx.query('delete from play_packets where room=$1 and seq<=$2', [member.room, result.base.seq]);
  const deliveries = result.entries.length ? await tx.query(
    'select seq,envelope from play_packets where room=$1 and seq between $2 and $3 and (recipient=$4 or recipient is null) order by seq',
    [member.room, result.entries[0].seq, result.entries[result.entries.length - 1].seq, member.peer]) : [];
  return { result, deliveries, serverMs: Date.now() };
}

export function playRelay(sql: postgres.Sql) {
  const store = postgresStore(<T>(work: (query: Query) => Promise<T>) => sql.begin(async db =>
    work(async (query, args) => Array.from(await db.unsafe(query, args)))
  ) as Promise<T>);
  return async (uid: string, input: Record<string, unknown>) => {
    check(key(uid), 'unauthorized', 401);
    const id = input.action === 'open' ? input.code : input.room;
    check(key(id), 'missing-id');
    return store.transaction(id, async tx => {
      if (input.action === 'open') return open(tx, uid, input);
      const [member] = await tx.query<Member>(
        'select m.* from play_members m join rl_seats s using(room,seat) join rl_rooms r on r.id=m.room where m.room=$1 and s.subject=$2 and r.expires>$3',
        [id, uid, tx.now]);
      if (!member) throw new RoomError('not-member', 403);
      if (input.action === 'close') {
        check(member.seat === GM, 'forbidden-close', 403);
        await tx.query("update play_rooms set code=null, invitations='{}'::jsonb where room=$1", [id]);
        return {};
      }
      const [active] = await tx.query('select 1 from play_rooms where room=$1 and code is not null', [id]);
      check(active, 'missing-room', 404);
      if (input.action === 'exchange') return exchange(tx, uid, member, input);
      return file(tx, member, input);
    });
  };
}
