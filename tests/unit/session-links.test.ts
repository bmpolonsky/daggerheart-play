import { test } from "vitest";
import assert from "node:assert/strict";
import { buildPlayerInviteUrl, createShortRoomCode, inferBasePathFromWorkspacePath, parsePlayerInviteRoomCode, parsePlayerSessionLocation, parseShortRoomCode, rebasePlayerInviteRoomCode } from "../../src/domain/p2p/sessionLinks";

test('manual room entry accepts exactly six ASCII letters or digits', () => {
  assert.equal(parseShortRoomCode(' 7k2qab '), '7K2QAB');
  assert.equal(parseShortRoomCode('012345'), '012345');
  for (const invalid of ['', '7K2Q', '7K2QABC', '7К2QAB', 'AB-CD1', 'ABCDß']) {
    assert.equal(parseShortRoomCode(invalid), null);
  }
});

test('P2P invite links use reload-safe hash paths and unprefixed room codes', () => {
  const invite = buildPlayerInviteUrl({
    origin: 'https://example.test',
    basePath: '/table',
    roomId: ' 7K2Q '
  });
  assert.equal(invite, 'https://example.test/table/#/join/7K2Q');
  assert.deepEqual(parsePlayerSessionLocation('/table/', '/table', '#/join/7K2Q'), { roomId: '7K2Q' });
  assert.deepEqual(parsePlayerSessionLocation('/table/join/7K2Q', '/table'), { roomId: '7K2Q' });
  assert.deepEqual(parsePlayerSessionLocation('/table/join/7k2q', '/table'), { roomId: '7K2Q' });
  assert.equal(parsePlayerSessionLocation('/table/player/7K2Q', '/table'), null);
  assert.equal(parsePlayerSessionLocation('/table/player', '/table'), null);
  assert.equal(createShortRoomCode().startsWith('DH-'), false);
  assert.equal(inferBasePathFromWorkspacePath('/table/game'), '/table');
  assert.equal(inferBasePathFromWorkspacePath('/table/join/7K2Q'), '/table');
});

test('all transports use the same unprefixed room code', () => {
  const nostrInvite = buildPlayerInviteUrl({
    origin: 'https://example.test',
    basePath: '/table',
    roomId: '7K2QAB',
    networkSettings: {
      strategy: 'nostr' as never
    }
  });
  assert.equal(nostrInvite, 'https://example.test/table/#/join/7K2QAB');

  const invite = buildPlayerInviteUrl({
    origin: 'https://example.test',
    basePath: '/table',
    roomId: '7K2QAB',
    networkSettings: {
      strategy: 'torrent' as never
    }
  });
  assert.equal(invite, 'https://example.test/table/#/join/7K2QAB');
  assert.deepEqual(parsePlayerInviteRoomCode('7K2QAB'), { roomId: '7K2QAB' });
  assert.equal(buildPlayerInviteUrl({
    origin: 'https://example.test',
    basePath: '/table',
    roomId: '7K2QAB',
    connectionMode: 'server'
  }), 'https://example.test/table/#/join/7K2QAB');
  assert.equal(buildPlayerInviteUrl({
    origin: 'https://example.test',
    basePath: '/table',
    roomId: 'T7K2QAB',
    networkSettings: { strategy: 'auto' }
  }), 'https://example.test/table/#/join/T7K2QAB');
  assert.deepEqual(parsePlayerInviteRoomCode('ROOM123'), { roomId: 'ROOM123' });
});

test('P2P room codes stay stable when signaling changes at runtime', () => {
  assert.equal(rebasePlayerInviteRoomCode('7K2QAB', { strategy: 'torrent' as never }), '7K2QAB');
  assert.equal(rebasePlayerInviteRoomCode('CUSTOM-ROOM', { strategy: 'torrent' as never }), 'CUSTOM-ROOM');
});
