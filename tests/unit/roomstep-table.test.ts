import { test } from 'vitest';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { json, MAX_OP, MAX_FRAME, type Entry } from '@bmpolonsky/roomstep';
import { resetAllStores } from '../../src/stores/gameStores';
import { snapshotPersistedState } from '../../src/stores/persistedState';
import { characterService, sceneTableService } from '../../src/services/serviceRegistry';
import { createMapAsset, createTableScene, createTokenState } from '../../src/domain/tabletop/factories';
import { publicTable } from '../../src/domain/roomstep/publicTable';
import { boardModel, changes, emptyBoard, fields, materialize } from '../../src/domain/roomstep/board';

test('public board never includes a preview, hidden data, unreferenced files or private character history', () => {
  resetAllStores();
  const hero = characterService.createCharacter({ name: 'Лия' });
  sceneTableService.createPlayerSeat({ name: 'Игрок', characterId: hero.id });
  const world = structuredClone(snapshotPersistedState());
  const table = world.sceneTable;
  const live = table.scenes[table.liveSceneId];
  const preview = createTableScene({ name: 'SECRET preview' });
  table.scenes[preview.id] = preview;
  table.activeSceneId = preview.id;
  live.notes = world.game.tableNotes = 'SECRET notes';
  world.characters.entities[hero.id].notes = 'Открытый лист';
  world.characters.entities[hero.id].connections = [{ id: 'bond', prompt: 'Кто?', answer: 'Открытая связь' }];
  world.encounter.environmentNotes = 'SECRET encounter';
  world.game.handouts = [{ id: 'x', visibleToPlayers: false, title: 'SECRET', body: 'SECRET', createdAt: '', updatedAt: '' }];
  table.assets = { secret: createMapAsset({ id: 'secret', name: 'SECRET.png', mimeType: 'image/png', storage: 'indexeddb' }),
    map: createMapAsset({ id: 'map', name: 'scene.png', mimeType: 'image/png', storage: 'indexeddb' }) };
  live.backgroundAssetId = 'map';
  live.tokens = [createTokenState({ kind: 'character', id: hero.id }),
    createTokenState({ kind: 'adversary', id: 'SECRET' }, { hidden: true })];
  world.feed = [{ id: 'x', type: 'message', visibility: 'public', publication: 'private',
    body: 'SECRET', title: '', authorName: '', createdAt: '' }];
  world.feed.push({ id: 'y', type: 'message', visibility: 'public', body: 'asset:secret',
    title: '', authorName: '', createdAt: '' });
  const view = publicTable(world);
  assert.equal(view.sceneTable.activeSceneId, live.id);
  assert.deepEqual(Object.keys(view.sceneTable.assets), ['map']);
  assert.equal(view.characters.entities[hero.id].name, 'Лия');
  assert.equal(view.characters.entities[hero.id].notes, 'Открытый лист');
  assert.deepEqual(view.characters.entities[hero.id].connections, world.characters.entities[hero.id].connections);
  assert.ok(!JSON.stringify(view).includes('SECRET'));
  assert.equal(world.game.tableNotes, 'SECRET notes');
  assert.equal(world.sceneTable.activeSceneId, preview.id);
});

test('chunking, checkpoint, revision conflicts and late replay preserve the visible board atomically', () => {
  resetAllStores();
  const view = publicTable(snapshotPersistedState());
  view.game.sessionTitle = randomBytes(32000).toString('hex');
  let board = emptyBoard();
  const commands = changes(board, fields(view));
  assert.ok(commands.length > 2);
  for (const command of commands) {
    json(command, MAX_OP);
    boardModel.apply(board, command, { seat: 'player' } as Entry, 'gm');
    assert.equal(board.revision, 'empty');
    boardModel.apply(board, command, { seat: 'gm' } as Entry, 'gm');
    if (!command.last) assert.equal(board.revision, 'empty');
    board = boardModel.decode(JSON.parse(json(boardModel.encode(board), MAX_FRAME)));
  }
  assert.equal(materialize(board.fields).game.sessionTitle, view.game.sessionTitle);
  const revision = board.revision;
  const updated = structuredClone(view);
  updated.sceneTable.scenes[view.sceneTable.liveSceneId].name = 'Новая сцена';
  const delta = changes(board, fields(updated));
  assert.equal(delta.length, 1);
  boardModel.apply(board, delta[0], { seat: 'gm' } as Entry, 'gm');
  assert.notEqual(board.revision, revision);
  for (const command of commands) boardModel.apply(board, command, { seat: 'gm' } as Entry, 'gm');
  assert.equal(materialize(board.fields).sceneTable.scenes[view.sceneTable.liveSceneId].name, 'Новая сцена');
  assert.deepEqual(changes(board, fields(updated)), []);
});
