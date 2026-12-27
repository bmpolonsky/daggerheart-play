import { test } from "vitest";
import assert from "node:assert/strict";
import { localAppStorageStore, sessionAppStorageStore } from "../../src/core/persistence/appBrowserStorage";
import { readP2PNetworkSettings, writeP2PNetworkSettings } from "../../src/domain/p2p/networkSettings";
import { readActiveSession, readWorkspaceRole, persistWorkspaceRole } from "../../src/services/p2p/P2PSessionPersistence";
import { resetAllStores } from "../../src/stores/gameStores";
import { createTestP2PSession, installTimerWindow, ScriptedP2PNetwork, waitFor } from "./helpers";

test('P2P snapshot polling resends requests when early join packets are lost', async () => {
  resetAllStores();
  const originalWindow = globalThis.window;
  const localStorage = new Map<string, string>();
  Object.defineProperty(globalThis, 'window', {
    value: {
      localStorage: {
        getItem: (key: string) => localStorage.get(key) ?? null,
        setItem: (key: string, value: string) => {
          localStorage.set(key, value);
        },
        removeItem: (key: string) => {
          localStorage.delete(key);
        }
      },
      clearTimeout,
      setTimeout,
      clearInterval,
      setInterval,
      location: { pathname: '/' }
    },
    configurable: true
  });

  const network = new ScriptedP2PNetwork({ dropSnapshots: 1, dropSnapshotRequests: 1 });
  const gm = createTestP2PSession(network, { dice: true });
  const player = createTestP2PSession(network);

  try {
    await gm.startGmRoom({ roomId: 'sync-room', participantName: 'GM' });
    await player.startPlayerRoom({ roomId: 'sync-room', participantName: 'Player' });

    await waitFor(() => {
      assert.equal(player.session$.get().role, 'player');
      assert.equal(player.session$.get().lastSnapshotAt !== null, true);
      assert.equal(network.deliveredSnapshots >= 1, true);
      assert.equal(network.droppedSnapshots >= 1, true);
      assert.equal(network.droppedSnapshotRequests >= 1, true);
    }, 15_000);
  } finally {
    await player.stop().catch(() => undefined);
    await gm.stop().catch(() => undefined);
    Object.defineProperty(globalThis, 'window', { value: originalWindow, configurable: true });
  }
});

test('P2P player polling recovers when player opens room before GM and peer-join notifications are missed', async () => {
  resetAllStores();
  const originalWindow = globalThis.window;
  const localStorage = new Map<string, string>();
  Object.defineProperty(globalThis, 'window', {
    value: {
      localStorage: {
        getItem: (key: string) => localStorage.get(key) ?? null,
        setItem: (key: string, value: string) => {
          localStorage.set(key, value);
        },
        removeItem: (key: string) => {
          localStorage.delete(key);
        }
      },
      clearTimeout,
      setTimeout,
      clearInterval,
      setInterval,
      location: { pathname: '/' }
    },
    configurable: true
  });

  const network = new ScriptedP2PNetwork({ dropSnapshots: 0, dropSnapshotRequests: 1, suppressPeerJoinNotifications: true });
  const gm = createTestP2PSession(network, { dice: true });
  const player = createTestP2PSession(network);

  try {
    await player.startPlayerRoom({ roomId: 'early-room', participantName: 'Player' });
    await gm.startGmRoom({ roomId: 'early-room', participantName: 'GM' });

    await waitFor(() => {
      assert.equal(player.session$.get().lastSnapshotAt !== null, true);
      assert.equal(player.session$.get().peers.length, 1);
      assert.equal(gm.session$.get().peers.length, 1);
    }, 15_000);
    const snapshotRequestsAfterSync = network.snapshotRequests;
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(network.snapshotRequests, snapshotRequestsAfterSync);
  } finally {
    await player.stop().catch(() => undefined);
    await gm.stop().catch(() => undefined);
    Object.defineProperty(globalThis, 'window', { value: originalWindow, configurable: true });
  }
});

test('P2P player marks a silent GM disconnect as degraded and recovers when GM reopens room', async () => {
  resetAllStores();
  const restoreWindow = installTimerWindow();
  const network = new ScriptedP2PNetwork({ dropSnapshots: 0, dropSnapshotRequests: 0 });
  const gm = createTestP2PSession(network, { dice: true });
  const player = createTestP2PSession(network);
  const reopenedGm = createTestP2PSession(network);

  try {
    await gm.startGmRoom({ roomId: 'reopen-room', participantName: 'GM', connectionMode: 'p2p' });
    await player.startPlayerRoom({ roomId: 'reopen-room', participantName: 'Player', connectionMode: 'p2p' });

    await waitFor(() => {
      assert.equal(player.session$.get().status, 'connected');
      assert.equal(player.session$.get().lastSnapshotAt !== null, true);
      assert.equal(player.session$.get().peers.length > 0, true);
    }, 15_000);

    const gmPeerId = gm.session$.get().peerId;
    assert.ok(gmPeerId);
    assert.equal(network.disconnectPeer(gmPeerId, { notify: false }), true);

    await waitFor(() => {
      assert.equal(player.session$.get().status, 'degraded');
      assert.equal(player.session$.get().message, 'Восстанавливаем соединение.');
    }, 2_000);

    await reopenedGm.startGmRoom({ roomId: 'reopen-room', participantName: 'GM', connectionMode: 'p2p' });
    await waitFor(() => {
      assert.equal(player.session$.get().status, 'connected');
      assert.equal(player.session$.get().lastSnapshotAt !== null, true);
      assert.equal(player.session$.get().peers.length > 0, true);
    }, 15_000);
  } finally {
    await reopenedGm.stop().catch(() => undefined);
    await player.stop().catch(() => undefined);
    await gm.stop().catch(() => undefined);
    restoreWindow();
  }
});

test('P2P session coalesces duplicate same-room starts', async () => {
  resetAllStores();
  const restoreWindow = installTimerWindow();
  const network = new ScriptedP2PNetwork({ dropSnapshots: 0, dropSnapshotRequests: 0 });
  let transportStarts = 0;
  const player = createTestP2PSession(network, {
    transportFactory: (options) => {
      transportStarts += 1;
      return network.createTransport({ ...options, strategy: 'torrent' });
    }
  });

  try {
    await Promise.all([
      player.startPlayerRoom({ roomId: 'duplicate-room', participantName: 'Player' }),
      player.startPlayerRoom({ roomId: 'DUPLICATE-ROOM', participantName: 'Player' })
    ]);

    assert.equal(transportStarts, 1);
    assert.equal(network.connects, 1);
    assert.equal(player.session$.get().role, 'player');
    assert.equal(player.session$.get().roomId, 'DUPLICATE-ROOM');
    assert.equal(player.session$.get().connected, true);
  } finally {
    await player.stop().catch(() => undefined);
    restoreWindow();
  }
});

test('P2P active session normalizes prefixed room code for restore', async () => {
  resetAllStores();
  const restoreWindow = installPersistentStorageWindow();
  const network = new ScriptedP2PNetwork({ dropSnapshots: 0, dropSnapshotRequests: 0 });
  const gm = createTestP2PSession(network, { dice: true });
  const restoredGm = createTestP2PSession(network, { dice: true });

  try {
    writeP2PNetworkSettings({ strategy: 'torrent' as never });
    await gm.startGmRoom({ roomId: '7K2QAB', participantName: 'GM' });

    assert.equal(gm.session$.get().roomId, '7K2QAB');
    assert.equal(readActiveSession()?.roomId, '7K2QAB');

    await gm.stop({ forgetSession: false });
    writeP2PNetworkSettings({ strategy: 'nostr' as never });

    assert.equal(await restoredGm.restoreActiveSession('gm', 'GM'), true);
    assert.equal(restoredGm.session$.get().roomId, '7K2QAB');
    assert.equal(readP2PNetworkSettings().strategy, 'auto');
  } finally {
    await restoredGm.stop().catch(() => undefined);
    await gm.stop().catch(() => undefined);
    writeP2PNetworkSettings({ strategy: 'auto' });
    restoreWindow();
  }
});

test('player rediscovers the room transport instead of restoring a saved mode', async () => {
  resetAllStores();
  const restoreWindow = installPersistentStorageWindow();
  const network = new ScriptedP2PNetwork({ dropSnapshots: 0, dropSnapshotRequests: 0 });
  const connectionModes: Array<string | undefined> = [];
  const participantIds: Array<string | undefined> = [];
  const player = createTestP2PSession(network, {
    transportFactory: (options, context) => {
      connectionModes.push(context?.connectionMode);
      participantIds.push(context?.participantId);
      return network.createTransport(options);
    }
  });

  try {
    await player.startPlayerRoom({
      roomId: 'P2P-SAVED-MODE',
      participantId: 'saved-player',
      participantName: 'Player',
      connectionMode: 'p2p'
    });
    await player.stop({ forgetSession: false });
    await player.startPlayerRoom({ roomId: 'P2P-SAVED-MODE', participantName: 'Player' });

    assert.deepEqual(connectionModes, [undefined, undefined]);
    assert.deepEqual(participantIds, ['saved-player', 'saved-player']);
  } finally {
    await player.stop().catch(() => undefined);
    restoreWindow();
  }
});

test('player does not inherit a saved GM participant identity for the same room', async () => {
  resetAllStores();
  const restoreWindow = installPersistentStorageWindow();
  const network = new ScriptedP2PNetwork({ dropSnapshots: 0, dropSnapshotRequests: 0 });
  const identities: Array<{ role?: string; participantId?: string }> = [];
  const session = createTestP2PSession(network, {
    transportFactory: (options, context) => {
      identities.push({ role: context?.role, participantId: context?.participantId });
      return network.createTransport(options);
    }
  });

  try {
    await session.startGmRoom({ roomId: 'SAME-BROWSER-ROOM', participantName: 'GM' });
    await session.stop({ forgetSession: false });
    await session.startPlayerRoom({ roomId: 'SAME-BROWSER-ROOM', participantName: 'Player' });

    const playerIdentity = identities.at(-1);
    assert.equal(playerIdentity?.role, 'player');
    assert.notEqual(playerIdentity?.participantId, 'local-gm');
    assert.match(playerIdentity?.participantId ?? '', /^player-/);
  } finally {
    await session.stop().catch(() => undefined);
    restoreWindow();
  }
});

test('P2P player stays connected when a fresh GM replaces a stale GM peer', async () => {
  resetAllStores();
  const restoreWindow = installTimerWindow();
  const network = new ScriptedP2PNetwork({ dropSnapshots: 0, dropSnapshotRequests: 0 });
  const gm = createTestP2PSession(network, { dice: true });
  const player = createTestP2PSession(network);
  const reopenedGm = createTestP2PSession(network, { dice: true });

  try {
    await gm.startGmRoom({ roomId: 'gm-replace-room', participantName: 'GM' });
    await player.startPlayerRoom({ roomId: 'GM-REPLACE-ROOM', participantName: 'Player' });
    await waitFor(() => {
      assert.equal(player.session$.get().connected, true);
      assert.equal(player.session$.get().peers.length, 1);
    });

    await reopenedGm.startGmRoom({ roomId: 'GM-REPLACE-ROOM', participantName: 'GM' });
    await waitFor(() => {
      assert.equal(player.session$.get().connected, true);
      assert.equal(player.session$.get().status, 'connected');
      assert.equal(player.session$.get().peers.length, 1);
      assert.notEqual(player.session$.get().message, 'Соединение прервано.');
    });
  } finally {
    await reopenedGm.stop().catch(() => undefined);
    await player.stop().catch(() => undefined);
    await gm.stop().catch(() => undefined);
    restoreWindow();
  }
});

test('P2P player start keeps clean room codes and auto network settings', async () => {
  resetAllStores();
  const restoreWindow = installTimerWindow();
  const network = new ScriptedP2PNetwork({ dropSnapshots: 0, dropSnapshotRequests: 0 });
  const player = createTestP2PSession(network);

  try {
    writeP2PNetworkSettings({ strategy: 'torrent' as never });
    await player.startPlayerRoom({ roomId: '7K2QAB', participantName: 'Player' });

    assert.equal(player.session$.get().roomId, '7K2QAB');
    assert.equal(readP2PNetworkSettings().strategy, 'auto');
  } finally {
    await player.stop().catch(() => undefined);
    writeP2PNetworkSettings({ strategy: 'auto' });
    restoreWindow();
  }
});

test('explicit local GM entry leaves a stale player transport and preserves its saved identity', async () => {
  resetAllStores();
  const restoreWindow = installPersistentStorageWindow();
  const network = new ScriptedP2PNetwork({ dropSnapshots: 0, dropSnapshotRequests: 0 });
  const session = createTestP2PSession(network);
  try {
    assert.equal(readWorkspaceRole(), undefined);
    await session.startPlayerRoom({ roomId: 'OLD-PLAYER-ROOM', participantName: 'Original player' });
    const savedPlayer = readActiveSession();
    assert.equal(readWorkspaceRole(), 'player');
    const outboxKey = 'daggerheart-pending-player-character-updates';
    const pendingEdit = JSON.stringify([{ roomId: 'OLD-PLAYER-ROOM', message: { type: 'playerCharacterUpdate', participantId: savedPlayer?.participantId, actorId: 'hero-kept', character: { id: 'hero-kept' }, revision: 1, updatedAt: '2026-10-24T00:00:00.000Z' } }]);
    window.localStorage.setItem(outboxKey, pendingEdit);
    await session.enterGmWorkspace();
    assert.equal(window.localStorage.getItem(outboxKey), pendingEdit);
    assert.equal(session.session$.get().connected, false);
    assert.equal(session.session$.get().role, null);
    assert.deepEqual(readActiveSession(), savedPlayer);
    assert.equal(readWorkspaceRole(), 'gm');
    sessionAppStorageStore.reload();
    assert.equal(readWorkspaceRole(), 'gm');
    // Following a player invitation in the same tab must override local GM intent.
    await session.startPlayerRoom({ roomId: 'NEW-PLAYER-ROOM', participantName: 'Player again' });
    assert.equal(session.session$.get().role, 'player');
    assert.equal(readWorkspaceRole(), 'player');
    sessionAppStorageStore.reload();
    assert.equal(readWorkspaceRole(), 'player');
    await session.stop({ forgetSession: false });
    assert.equal(readWorkspaceRole(), 'player');
    await session.stop();
    sessionAppStorageStore.reload();
    assert.equal(readWorkspaceRole(), undefined);
  } finally {
    await session.stop().catch(() => undefined);
    restoreWindow();
  }
});

test('GM tab pins its own identity while legacy intent without a matching key stays restricted', () => {
  const restore = installPersistentStorageWindow();
  try {
    const player = { version: 1 as const, role: 'player' as const, roomId: 'FIRST-ROOM', participantName: 'Player', participantId: 'seat-1', updatedAt: '2026-10-25T00:00:00Z' };
    localAppStorageStore.update((state) => ({ p2p: { ...state.p2p, activeSession: player } }));
    persistWorkspaceRole('gm');
    assert.equal(readWorkspaceRole(), 'gm');
    // A new join in another tab changes shared localStorage but not this tab's sessionStorage.
    localAppStorageStore.update((state) => ({ p2p: { ...state.p2p, activeSession: { ...player, updatedAt: '2026-10-25T00:01:00Z' } } }));
    sessionAppStorageStore.reload();
    assert.equal(readWorkspaceRole(), 'gm');
    assert.deepEqual(readActiveSession(), player);
    sessionAppStorageStore.update((state) => ({ p2p: { ...state.p2p, activeSession: undefined } }));
    assert.equal(readWorkspaceRole(), undefined);
    sessionAppStorageStore.update((state) => ({ p2p: { ...state.p2p, workspaceRole: 'gm', workspaceSessionKey: undefined } }));
    assert.equal(readWorkspaceRole(), undefined);
  } finally { restore(); }
});

function installPersistentStorageWindow(): () => void {
  const originalWindow = globalThis.window;
  const localStorage = new Map<string, string>();
  const sessionStorage = new Map<string, string>();
  Object.defineProperty(globalThis, 'window', {
    value: {
      localStorage: mapStorage(localStorage),
      sessionStorage: mapStorage(sessionStorage),
      clearTimeout,
      setTimeout,
      clearInterval,
      setInterval,
      location: { pathname: '/' }
    },
    configurable: true
  });
  localAppStorageStore.reload();
  sessionAppStorageStore.reload();
  return () => {
    Object.defineProperty(globalThis, 'window', { value: originalWindow, configurable: true });
    localAppStorageStore.reload();
    sessionAppStorageStore.reload();
  };
}

function mapStorage(values: Map<string, string>): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    }
  };
}
