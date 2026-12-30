import { test } from 'vitest';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { json, MAX_OP, MAX_FRAME, type Entry } from '@bmpolonsky/roomstep';
import { resetAllStores } from '../../src/stores/gameStores';
import { hydratePersistedState, snapshotPersistedState } from '../../src/stores/persistedState';
import { characterService, sceneTableService, gameService, feedService } from '../../src/services/serviceRegistry';
import { createMapAsset, createTableScene, createTokenState } from '../../src/domain/tabletop/factories';
import { publicRoomAsset, publicTable } from '../../src/domain/roomstep/publicTable';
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

test('a lobby, scene switch and replay expose scene IDs and public subtitles but never GM titles', () => {
  resetAllStores();
  const world = structuredClone(snapshotPersistedState());
  const table = world.sceneTable;
  const first = table.scenes[table.liveSceneId];
  first.name = 'SECRET king';
  first.subtitle = 'У ворот';
  const second = createTableScene({ name: 'SECRET prince', subtitle: 'В зале' });
  table.scenes[second.id] = second;
  table.sceneOrder.push(second.id);
  table.activeSceneId = second.id;
  table.assets.map = createMapAsset({ id: 'map', name: first.name + ' background.webp', mimeType: 'image/webp', storage: 'indexeddb' });
  first.backgroundAssetId = 'map';
  const board = emptyBoard();
  for (const live of [first, second]) {
    table.liveSceneId = live.id;
    world.game.sceneTitle = live.name;
    const before = structuredClone(world);
    const next = fields(publicTable(world, null));
    assert.ok(!JSON.stringify(next).includes('SECRET'));
    for (const op of changes(board, next)) boardModel.apply(board, op, { seat: 'gm' } as Entry, 'gm');
    const player = materialize(boardModel.decode(boardModel.encode(board)).fields);
    assert.equal(player.game.sceneTitle, 'Сцена');
    assert.equal(player.sceneTable.liveSceneId, live.id);
    assert.deepEqual(Object.keys(player.sceneTable.scenes), [live.id]);
    assert.equal(player.sceneTable.scenes[live.id].name, 'Сцена');
    assert.equal(player.sceneTable.scenes[live.id].subtitle, live.subtitle);
    assert.ok(!JSON.stringify(player).includes('SECRET'));
    assert.deepEqual(world, before);
  }
});

test('file transfers do not expose titles embedded in generated scene asset names', () => {
  for (const suffix of [' background', ' background.webp', ' music']) {
    const asset = { ...createMapAsset({ name: 'SECRET' + suffix, mimeType: 'image/png', storage: 'indexeddb' }), resourcePath: 'SECRET' };
    const shared = publicRoomAsset(asset);
    assert.ok(!JSON.stringify(shared).includes('SECRET'));
    assert.equal(shared.id, asset.id);
    assert.equal(asset.name, 'SECRET' + suffix);
  }
  const file = createMapAsset({ name: 'forest.webp', mimeType: 'image/webp', storage: 'indexeddb' });
  assert.deepEqual(publicRoomAsset(file), file);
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

test('only the active room track is authorized, without paths, library, or device settings', async () => {
  const { initialBard } = await import('../../src/domain/audio/bard');
  const { readRoomBard } = await import('../../src/domain/roomstep/roomBard');
  resetAllStores();
  const world = structuredClone(snapshotPersistedState());
  const table = world.sceneTable;
  table.assets = Object.fromEntries(['current','hidden'].map(id => [id,
    { ...createMapAsset({ id, name: id + '.wav', mimeType: 'audio/wav', storage: 'indexeddb' }), resourcePath: 'SECRET' }]));
  table.scenes[table.liveSceneId].music.assetId = 'hidden';
  const frame = { epoch: 'session', gameId: world.game.id, snapshot: { ...initialBard(), assetId: 'current', startedAtMs: 1234 } };
  const view = publicTable(world, frame);
  const late = materialize(fields(view));
  assert.deepEqual(readRoomBard(late, late), frame);
  const withGain = (globalVolume: unknown) => readRoomBard({ bard: { ...frame, snapshot: { ...frame.snapshot, globalVolume } } }, late);
  assert.equal(withGain(undefined)?.snapshot.globalVolume, 1);
  assert.equal(withGain(0)?.snapshot.globalVolume, 0);
  for (const invalid of [null, -1, 2, '0.3', NaN]) assert.equal(withGain(invalid), null);
  assert.deepEqual(Object.keys(late.sceneTable.assets), ['current']);
  assert.ok(!JSON.stringify(late).includes('SECRET'));
  assert.equal(late.sceneTable.scenes[table.liveSceneId].music.assetId, undefined);
  assert.deepEqual(publicTable(world, null).sceneTable.assets, {});
  assert.deepEqual(publicTable(world, { ...frame, gameId: 'other' }).sceneTable.assets, {});
  assert.equal(readRoomBard({ bard: { ...frame, snapshot: { ...frame.snapshot, volume: 2 } } }, late), null);
  assert.equal(readRoomBard({ bard: { ...frame, snapshot: { ...frame.snapshot, assetId: 'hidden' } } }, late), null);
});

test('Bard selection stays private until play, remains available on pause and clears on stop or exit', async () => {
  const { initialBard } = await import('../../src/domain/audio/bard');
  const { outgoingBard, shareBard } = await import('../../src/stores/roomBard');
  const { Store } = await import('../../src/core/store/Store');
  const selected = { ...initialBard(), assetId: 'private-selection' };
  const source = new Store<ReturnType<typeof initialBard>>(selected);
  const detach = shareBard('game', source.toStream());
  try {
    assert.equal(outgoingBard.get()?.snapshot.assetId, null);
    source.set({ ...selected, position: 5, revision: 1 });
    assert.equal(outgoingBard.get()?.snapshot.assetId, null);
    source.set({ ...selected, startedAtMs: 12000, revision: 2 });
    assert.equal(outgoingBard.get()?.snapshot.assetId, selected.assetId);
    source.set({ ...selected, position: 12, revision: 3 });
    assert.equal(outgoingBard.get()?.snapshot.position, 12);
    assert.equal(outgoingBard.get()?.snapshot.assetId, selected.assetId);
    source.set({ ...selected, position: 0, revision: 4 });
    assert.equal(outgoingBard.get()?.snapshot.assetId, null);
  } finally { detach(); }
  assert.equal(outgoingBard.get(), null);
});

test('built-ins replay by known ID without granting access to a colliding world file', async () => {
  const { initialBard } = await import('../../src/domain/audio/bard');
  const { readRoomBard } = await import('../../src/domain/roomstep/roomBard');
  resetAllStores();
  const world = structuredClone(snapshotPersistedState());
  const id = 'bard:v1:I3';
  world.sceneTable.assets[id] = createMapAsset({ id, storage: 'indexeddb', name: 'SECRET.wav', mimeType: 'audio/wav' });
  const frame = { gameId: world.game.id, epoch: 'session', snapshot: {
    ...initialBard(), assetId: id, revision: 3, startedAtMs: 4000, position: 11
  } };
  const late = materialize(fields(publicTable(world, frame)));
  expectNoPrivateMusic(late);
  assert.deepEqual(readRoomBard(late, late), frame);
  for (const assetId of ['bard:v1:missing', 'bard:unknown', 'https://example.invalid/track', '../private.wav']) {
    assert.equal(readRoomBard({ bard: { ...frame, snapshot: { ...frame.snapshot, assetId } } }, world), null);
  }

  function expectNoPrivateMusic(view: typeof world) {
    assert.deepEqual(view.sceneTable.assets, {});
    assert.ok(!JSON.stringify(view).includes('SECRET.wav'));
    assert.ok(!JSON.stringify(view).includes('bard-I3.mp3'));
  }
});


test('sharing sends public immutable chat snapshots and retains library access without a forced presentation', () => {
  resetAllStores();
  const handout = gameService.addHandout({ title: 'Улика', body: 'Скрытый черновик', visibleToPlayers: false });
  feedService.addHandout('Мастер', handout); // legacy draft attempt, never seen by player
  const view = () => publicTable(snapshotPersistedState());
  assert.equal(view().feed.length, 0);
  assert.equal(view().game.handouts.length, 0);
  gameService.updateHandout(handout.id, { body: 'Открытая версия' });
  assert.ok(gameService.shareHandout(handout.id, feedService));
  assert.equal(view().game.presentedHandoutId, null);
  assert.equal(view().game.handouts.length, 1);
  assert.equal(view().feed.length, 1);
  assert.ok(!JSON.stringify(view()).includes('Скрытый черновик'));
  gameService.updateHandout(handout.id, { body: 'Вторая версия' });
  gameService.shareHandout(handout.id, feedService);
  assert.equal(view().game.handouts.length, 1);
  assert.deepEqual(view().feed.map(entry => entry.body), ['Вторая версия', 'Открытая версия']);
  gameService.updateHandout(handout.id, { visibleToPlayers: false });
  assert.equal(view().game.handouts.length, 0);
  assert.equal(view().feed.length, 0);
  assert.equal(snapshotPersistedState().feed.length, 3);
  gameService.shareHandout(handout.id, feedService);
  assert.equal(view().feed.length, 1);
  feedService.clear();
  assert.equal(view().feed.length, 0);
  assert.equal(view().game.handouts.length, 1);
  gameService.shareHandout(handout.id, feedService);
  gameService.removeHandout(handout.id);
  assert.equal(view().game.handouts.length, 0);
  assert.equal(view().feed.length, 1);
});


test('an older saved world preserves open handouts without showing them on the table or revealing a hidden draft', () => {
  resetAllStores();
  const old = gameService.addHandout({ title: 'Старая улика', visibleToPlayers: true });
  const hidden = gameService.addHandout({ title: 'Скрытая улика', visibleToPlayers: false });
  feedService.addHandout('Мастер', old);
  feedService.addHandout('Мастер', hidden);
  const world = structuredClone(snapshotPersistedState());
  world.game.presentedHandoutId = old.id;
  hydratePersistedState(world);
  const view = () => publicTable(snapshotPersistedState());
  assert.equal(view().game.presentedHandoutId, null);
  assert.deepEqual(view().game.handouts.map(h => h.id), [old.id]);
  assert.equal(view().feed.length, 1);
  assert.equal(snapshotPersistedState().feed.length, 2);
  gameService.removeHandout(old.id);
  assert.equal(view().feed.length, 1);
  gameService.shareHandout(hidden.id, feedService);
  assert.equal(view().feed.length, 2);
});
