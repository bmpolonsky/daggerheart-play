import { test, expect } from 'vitest';
import { token } from '@bmpolonsky/roomstep';
import { testDatabase } from './database.mjs';
import { RoomstepTransport } from '../../src/services/roomstep/RoomstepTransport';
import { snapshotPersistedState } from '../../src/stores/persistedState';
import { changes, emptyBoard, fields } from '../../src/domain/roomstep/board';
import { publicTable } from '../../src/domain/roomstep/publicTable';

function payload(n) {
  let state = 98765;
  return Buffer.from(Uint8Array.from({ length:n }, () => {
    state = (Math.imul(state,1664525) + 1013904223) >>> 0;
    return state >>> 24;
  })).toString('base64');
}
test('large public handout survives SQL replay, reconnect and oversize preflight', async () => {
  const world = structuredClone(snapshotPersistedState());
  world.game.tableNotes = 'private marker';
  const body = payload(142000);
  world.game.handouts = [{id:'large', title:'Synthetic', body, visibleToPlayers:true, createdAt:'', updatedAt:''}];
  const chunks = changes(emptyBoard(), fields(publicTable(world)));
  expect(chunks.length).toBeGreaterThan(40);
  const {relay,db} = await testDatabase();
  const clients = [];
  const errors = [];
  async function enter(id) {
    const role = id === 'gm' ? 'gm' : 'player';
    const adapter = new RoomstepTransport({role, participantId:id, initialSnapshot:role === 'gm' ? world : undefined},
      input => relay(id, JSON.parse(JSON.stringify(input))));
    clients.push(adapter);
    const events = [];
    adapter.subscribe(e => events.push(e.payload.value));
    adapter.onError(e => errors.push(e));
    await adapter.connect('BIG123');
    return {adapter,events};
  }
  try {
    const t = Date.now();
    const gm = await enter('gm');
    const player = await enter('first');
    await expect.poll(() => player.events.at(-1)?.game.handouts[0]?.body === body,{timeout:25000}).toBe(true);
    const firstMs = Date.now()-t;
    await player.adapter.disconnect();
    world.game.fear = 7;
    await gm.adapter.send({version:2,channel:'data',id:token(),sentAt:new Date().toISOString(),
      sender:{peerId:'gm',role:'gm'},payload:{kind:'snapshot',id:token(),value:world,createdAt:new Date().toISOString()}});
    for (const id of ['second','first']) {
      const peer = await enter(id);
      await expect.poll(() => peer.events.at(-1)?.game.fear,{timeout:15000}).toBe(7);
      expect(peer.events.at(-1).game.handouts[0].body === body).toBe(true);
      expect(JSON.stringify(peer.events)).not.toContain('private marker');
    }
    const tooLarge = structuredClone(world);
    tooLarge.game.handouts[0].body = payload(210000);
    expect(() => changes(emptyBoard(),fields(publicTable(tooLarge)))).toThrow(/Слишком большая сцена/);
    expect(errors).toEqual([]);
    console.log(JSON.stringify({firstMs,publicChars:body.length,chunks:chunks.length,totalMs:Date.now()-t}));
  } finally {
    for (const adapter of clients) await adapter.disconnect();
    await db.close();
  }
},60000);
