import { test, vi } from "vitest";
import assert from "node:assert/strict";
import { SceneTableService } from "../../src/services/SceneTableService";
import { SyncService } from "../../src/services/SyncService";
import { characterService } from "../../src/services/serviceRegistry";
import { P2PRoomConnection } from "../../src/services/p2p/P2PRoomConnection";
import { resetAllStores } from "../../src/stores/gameStores";
import { createTestP2PSession, createTestPlayerSync, installTimerWindow, ScriptedP2PNetwork, waitFor } from "./helpers";

test('transport roster never creates player seats before a player chooses one', () => {
  resetAllStores();
  const network = new ScriptedP2PNetwork({ dropSnapshots: 0, dropSnapshotRequests: 0 });
  const sceneTable = new SceneTableService();
  const session = createTestP2PSession(network, { sceneTableService: sceneTable });
  const seats = [
    sceneTable.createPlayerSeat({ name: 'Игрок 1' }),
    sceneTable.createPlayerSeat({ name: 'Игрок 2' }),
    sceneTable.createPlayerSeat({ name: 'Игрок 3' })
  ];

  const internals = session as unknown as {
    handleRoomConnectionEvent(event: {
      type: 'roster-updated';
      peers: string[];
      roster: Array<{ peerId: string; displayName: string; role: 'player' }>;
    }): void;
  };
  internals.handleRoomConnectionEvent({
    type: 'roster-updated',
    peers: ['player-1786875054253'],
    roster: [{ peerId: 'player-1786875054253', displayName: 'Игрок', role: 'player' }]
  });

  const participants = Object.values(sceneTable.sceneTable$.get().participants);
  assert.equal(participants.some((participant) => participant.id === 'player-1786875054253'), false);
  assert.deepEqual(
    participants.filter((participant) => participant.role === 'player').map((participant) => participant.id),
    seats.map((seat) => seat.id)
  );
});

test('transport roster does not restore a deleted connected player seat', () => {
  resetAllStores();
  const network = new ScriptedP2PNetwork({ dropSnapshots: 0, dropSnapshotRequests: 0 });
  const sceneTable = new SceneTableService();
  const session = createTestP2PSession(network, { sceneTableService: sceneTable });
  const seat = sceneTable.createPlayerSeat({ name: 'Игрок' });
  sceneTable.upsertParticipantPresence({
    id: seat.id,
    name: seat.name,
    role: 'player',
    peerId: 'player-connected',
    connected: true
  });
  sceneTable.removePlayerSeat(seat.id);

  const internals = session as unknown as {
    handleRoomConnectionEvent(event: {
      type: 'roster-updated';
      peers: string[];
      roster: Array<{ peerId: string; displayName: string; role: 'player' }>;
    }): void;
  };
  internals.handleRoomConnectionEvent({
    type: 'roster-updated',
    peers: ['player-connected'],
    roster: [{ peerId: 'player-connected', displayName: 'Игрок', role: 'player' }]
  });

  assert.equal(Object.values(sceneTable.sceneTable$.get().participants).some((participant) => participant.role === 'player'), false);
});


test('simultaneous anonymous joins in the same millisecond have different transport participant ids', () => {
  const session = createTestP2PSession(new ScriptedP2PNetwork({dropSnapshots:0, dropSnapshotRequests:0}));
  const internals = session as unknown as { createParticipant(role:'player', name?:string, options?:{id?:string}): {id:string} };
  const now = vi.spyOn(Date, 'now').mockReturnValue(1798612800000);
  try {
    const ids = Array.from({length:100},()=>internals.createParticipant('player').id);
    assert.equal(new Set(ids).size, ids.length);
    assert.equal(internals.createParticipant('player','Имя',{id:'stable-seat'}).id,'stable-seat');
  } finally { now.mockRestore(); }
});
