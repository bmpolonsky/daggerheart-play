import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createCharacter } from '../../src/domain/rules/factories';
import { createLocalParticipant } from '../../src/domain/tabletop/factories';
import { charactersStore, sceneTableStore, feedStore, resetAllStores } from '../../src/stores/gameStores';
import type { FeedEntry } from '../../src/domain/rules/types';
import type { P2PSessionState } from '../../src/services/P2PSessionService';
import { createTestP2PSession, installTimerWindow, ScriptedP2PNetwork } from './helpers';

test('current peer can chat but cannot impersonate the GM or replace another entry', async () => {
  const restore = installTimerWindow();
  resetAllStores();
  const hero = createCharacter({ id: 'hero', name: 'Real hero' });
  charactersStore.update(state => ({ ...state, entities: { [hero.id]: hero }, order: [hero.id] }));
  const seat = createLocalParticipant({ id: 'seat', role: 'player', name: 'Player', actorIds: [hero.id], peerId: 'peer' });
  sceneTableStore.update(state => ({ ...state, participants: { [seat.id]: seat } }));
  const session = createTestP2PSession(new ScriptedP2PNetwork({ dropSnapshots: 0, dropSnapshotRequests: 0 }));
  const internals = session as unknown as {
    activeRoomConnection: { peers(): string[] };
    sessionStore: { get(): P2PSessionState; set(value: P2PSessionState): void };
    acceptPlayerChatMessage(entry: FeedEntry, context?: { logicalPeerId?: string; verifiedPeerId?: string }): boolean;
  };
  internals.activeRoomConnection = { peers: () => ['peer','guest'] };
  internals.sessionStore.set({ ...internals.sessionStore.get(), role: 'gm', connected: true, roomId: 'TEST', status: 'connected' });
  const message: FeedEntry = { id: 'player-message', type: 'message', createdAt: 'fake', publication: 'private',
    visibility: 'gm', participantId: 'forged-id', authorName: 'Мастер', title: 'Мастер', body: 'Hello' };
  try {
    assert.equal(internals.acceptPlayerChatMessage(message), false);
    assert.equal(internals.acceptPlayerChatMessage(message, { logicalPeerId: 'outside', verifiedPeerId: 'outside' }), false);
    assert.equal(internals.acceptPlayerChatMessage(message, { logicalPeerId: 'peer', verifiedPeerId: 'verified' }), true);
    const accepted = feedStore.get()[0];
    assert.equal(accepted.authorName, 'Real hero');
    assert.equal(accepted.title, 'Real hero');
    assert.equal(accepted.participantId, seat.id);
    assert.equal(accepted.publication, 'public');
    assert.notEqual(accepted.createdAt, 'fake');
    assert.equal(internals.acceptPlayerChatMessage({ ...message, body: 'overwrite' }, { logicalPeerId: 'guest', verifiedPeerId: 'guest' }), false);
    assert.deepEqual(feedStore.get(), [accepted]);
    assert.equal(internals.acceptPlayerChatMessage({ ...message, id: 'guest-message' }, { logicalPeerId: 'guest', verifiedPeerId: 'guest' }), true);
    assert.equal(feedStore.get()[0].authorName, 'Игрок');
    assert.equal(feedStore.get()[0].participantId, undefined);
  } finally {
    // The synthetic context supplies peers only, not a full connection.
    (internals as unknown as { activeRoomConnection: unknown }).activeRoomConnection = null;
    await session.stop();
    restore();
  }
});
