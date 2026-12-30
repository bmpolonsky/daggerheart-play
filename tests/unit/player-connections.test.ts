import assert from 'node:assert/strict';
import { test } from 'vitest';
import { buildPlayerConnectionRows, type PeerSignal } from '../../src/domain/p2p/playerConnections';
import { createLocalParticipant } from '../../src/domain/tabletop/factories';
import { PlayerPresenceService, type PlayerPresence } from '../../src/services/PlayerPresenceService';
import { buildConnectedPlayerRows } from '../../src/ui/vtt/playerView/helpers';

const presence = (requesterId: string, peerId: string, actorId = 'shared-hero'): PlayerPresence => ({
  peerId, requesterId, actorId, actorName: actorId ? 'Герой' : '', playerName: requesterId,
  updatedAt: '2026-12-30T00:00:00.000Z', connected: true
});
const signal = (peerId: string, lastSignalAt: number): PeerSignal => ({
  peerId, lastSignalAt, displayName: 'Новое устройство', heartbeatMs: 15_000, timeoutMs: 45_000
});
const seats = {
  'a': createLocalParticipant({id:'a', role:'player', name:'Аня', actorIds:['shared-hero'], peerId:'old', connected:true}),
  'b': createLocalParticipant({id:'b', role:'player', name:'Борис', actorIds:['shared-hero']}),
  'c': createLocalParticipant({id:'c', role:'player', name:'Вера', actorIds:[]}),
  'd': createLocalParticipant({id:'d', role:'player', name:'Глеб', actorIds:[]}),
};

test('seats do not disappear or merge when two players have the same actor; signal age reflects actual arrivals', () => {
  const state = new PlayerPresenceService();
  state.upsert(presence('a', 'x'));
  state.upsert(presence('b', 'y'));
  state.upsert(presence('c', 'z', ''));
  state.upsert(presence('a', 'x2'));
  assert.equal(Object.keys(state.presence$.get()).length, 4);
  const input = {
    participants: seats, characters: {'shared-hero': {name:'Герой'}}, presence: state.presence$.get(),
    signals: [signal('x', 100_000), signal('x2', 65_000), signal('y', 65_000), signal('z', 20_000), signal('lobby', 99_000)],
    now: 100_000, reliable: true
  };
  const rows = buildPlayerConnectionRows(input);
  assert.deepEqual(rows.map(row => [row.id, row.status, row.devices, row.signalAgeMs]), [
    ['a', 'online', 2, 0], ['b', 'delayed', 1, 35_000], ['c','offline',0,null], ['d','offline',0,null],
    ['device:lobby','online',1,1000]
  ]);
  assert.equal(rows[0].characterName,'Герой');
  assert.equal(rows[2].characterName,'');
  assert.ok(buildPlayerConnectionRows({...input, reliable: false}).every(row=>row.status==='unknown'));
  const connected = buildConnectedPlayerRows({entities:{}, order:[], selectedId:null, updatedAt:''}, state.presence$.get(), []);
  assert.equal(connected.length, 3);
  state.markDisconnectedByPeer('x2');
  assert.equal(buildConnectedPlayerRows({entities:{}, order:[], selectedId:null, updatedAt:''}, state.presence$.get(), []).length, 3);
  state.markDisconnectedByPeer('x');
  assert.equal(buildConnectedPlayerRows({entities:{}, order:[], selectedId:null, updatedAt:''}, state.presence$.get(), []).length, 2);
  state.markConnectedByPeer('x');
  assert.equal(buildConnectedPlayerRows({entities:{}, order:[], selectedId:null, updatedAt:''}, state.presence$.get(), []).length, 3);
});

test('seat-less device moves into the chosen seat, and reconnect with new peer never leaves old status', () => {
  const service = new PlayerPresenceService();
  const read = (signals: PeerSignal[]) => buildPlayerConnectionRows({
    participants: seats, characters:{}, presence:service.presence$.get(), signals, now:100_000, reliable:true
  });
  assert.equal(read([signal('new', 100_000)]).find(row=>row.id==='d')?.status,'offline');
  assert.equal(read([signal('new', 100_000)]).find(row=>row.id==='device:new')?.selected,false);
  service.upsert(presence('d','new',''));
  assert.equal(read([signal('new', 100_000)]).find(row=>row.id==='d')?.status,'online');
  assert.equal(read([signal('new', 100_000)]).some(row=>row.id==='device:new'),false);
  service.markDisconnectedByPeer('new');
  assert.equal(read([]).find(row=>row.id==='d')?.status,'offline');
  service.upsert(presence('d','replacement',''));
  assert.equal(read([signal('replacement', 100_000)]).find(row=>row.id==='d')?.status,'online');
  service.clear();
  assert.equal(read([signal('replacement', 100_000)]).find(row=>row.id==='d')?.status,'offline');
  assert.equal(read([signal('replacement', 100_000)]).find(row=>row.id==='device:replacement')?.status,'online');
});
