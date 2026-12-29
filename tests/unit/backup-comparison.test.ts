import { test } from 'vitest';
import assert from 'node:assert/strict';
import { compareSides, describeWorld, forkSource, worldContent } from '../../src/domain/game/worldComparison';
import { resetAllStores } from '../../src/stores/gameStores';
import { snapshotPersistedState } from '../../src/stores/persistedState';
import { emptyCustomContent } from '../../src/domain/game/gameDocument';
import type { StoredWorld } from '../../src/core/persistence/gameDocumentStore';
import { BackupComparisonService } from '../../src/services/BackupComparisonService';
import { WorldBackupService } from '../../src/services/WorldBackupService';

const date = '2026-10-01T00:00:00Z';
function world(): StoredWorld {
  resetAllStores();
  const { schemaVersion, sceneTable, ...rest } = snapshotPersistedState();
  const { assets, ...table } = sceneTable;
  return {
    id: 'source', name: 'Туманная гавань', createdAt: date, updatedAt: date, activeGameId: 'game',
    order: ['game'], games: { game: { id: 'game', createdAt: date, updatedAt: date, state: { ...rest, sceneTable: table } } },
    shared: { customContent: emptyCustomContent(), assets }
  };
}
const diff = async (a: StoredWorld, b: StoredWorld) => compareSides(await describeWorld(a, date), await describeWorld(b, date));

test('comparison ignores housekeeping, UI selections and export paths, but not table notes', async () => {
  const a = world(), b = structuredClone(a);
  b.updatedAt = 'later';
  const state = b.games.game.state;
  state.game.updatedAt = 'later';
  state.characters.selectedId = 'focus';
  state.sceneTable.selectedTokenId = 'token';
  state.sceneTable.updatedAt = 'later';
  assert.equal(worldContent(a), worldContent(b));
  assert.equal((await diff(a, b)).same, true);
  state.game.tableNotes = 'Ключ у капитана';
  assert.equal((await diff(a, b)).same, false);
});

test('symmetric named inventory shows intentional omissions, independent additions and same-id edits', async () => {
  const a = world(), b = structuredClone(a);
  const scene = Object.values(b.games.game.state.sceneTable.scenes)[0];
  scene.name = 'Маяк';
  a.shared.customContent.adversaries.push({ id: -2, name: 'Охотник' });
  b.shared.customContent.adversaries.push({ id: -3, name: 'Страж' });
  const file = { storage: 'indexeddb' as const, createdAt: date, byteSize: 7 };
  a.shared.assets.music = { ...file, id: 'music', name: 'Волны.ogg', mimeType: 'audio/ogg' };
  b.shared.assets.pic = { ...file, id: 'pic', name: 'Берег.png', mimeType: 'image/png' };
  const result = await diff(a,b);
  assert.deepEqual(result.counts, { here: 2, there: 2, changed: 1 });
  assert.equal(result.groups.find(x => x.category === 'Сцены')!.rows[0].there, 'Маяк');
  assert.deepEqual(result.groups.find(x => x.category === 'Авторские противники')!.rows,
    [{ here: 'Охотник', there: undefined }, { there: 'Страж' }]);
  assert.equal(result.groups.find(x => x.category === 'Музыка и звуки')!.rows[0].here, 'Волны.ogg');
  assert.equal(result.groups.find(x => x.category === 'Изображения')!.rows[0].there, 'Берег.png');
  assert.deepEqual((await diff(b,a)).counts, result.counts);
  assert.equal((await diff(a, world())).same, false);
});

test('import aliases preserve identity across two forks, including file references, while bytes still matter', async () => {
  const a = world();
  a.shared.assets.art = { id: 'art', name: 'Маяк', mimeType: 'image/webp', storage: 'indexeddb', createdAt: date };
  Object.values(a.games.game.state.sceneTable.scenes)[0].backgroundAssetId = 'art';
  const b = structuredClone(a);
  b.id = 'fork';
  b.backupSource = forkSource(a, { game: 'new' }, { art: 'pic' });
  b.games = { new: b.games.game }; b.order = ['new']; b.activeGameId = 'new';
  b.games.new.id = b.games.new.state.game.id = 'new';
  b.shared.assets = { pic: { ...a.shared.assets.art, id: 'pic', resourcePath: 'resources/other.webp' } };
  Object.values(b.games.new.state.sceneTable.scenes)[0].backgroundAssetId = 'pic';
  const c = forkSource(b, { new: 'again' }, { pic: 'next' });
  assert.deepEqual(c, { world: 'source', games: { again: 'game' }, assets: { next: 'art' } });
  assert.equal(worldContent(a), worldContent(b));
  const result = compareSides(await describeWorld(a, date, { art: 'left' }), await describeWorld(b, date, { pic: 'right' }));
  assert.equal(result.same, false);
  assert.deepEqual(result.counts, { here: 0, there: 0, changed: 1 });
});

test('cloud preview is read-only, checks identity and rejects stale local changes before restore', async () => {
  const local = world(), backup = structuredClone(local);
  let imports = 0;
  const doc = { kind: 'daggerheart-play:world-archive', version: 1, world: backup, exportedAt: date } as const;
  const api = new BackupComparisonService({
    readWorldDocumentFromFile: async () => ({ ok: true, document: doc, entries: [] }),
    importFile: async () => { imports++; return { ok: true }; }
  }, {
    flushPersistNow: async () => {}, isPlayerWorkspace: false,
    listStoredWorlds: async () => [{ id: local.id, name: local.name, games: [], active: false, updatedAt: date, gameCount: 1 }],
    readCommittedWorld: async () => ({ ...doc, world: local })
  }, { getBlob: async () => null });
  const file = new Blob(['abc']);
  await assert.rejects(api.preview({ file, source: 'Облако', expectedId: 'other' }), /другому миру/);
  const preview = await api.preview({ file, source: 'Облако', expectedId: local.id });
  assert.equal(preview.comparison.same, true);
  local.games.game.state.game.fear = 9;
  await assert.rejects(api.restore(preview), /изменился/);
  assert.equal(imports, 0);
  local.id = 'unrelated';
  assert.equal((await api.preview({ file, source: 'Файл' })).comparison.local, undefined);
});

test('changed cloud object prevents replacement', async () => {
  let uploads = 0;
  const client = { storage: { from: () => ({
    download: async () => ({ data: new Blob(['newer']) }),
    upload: async () => { uploads++; return {}; }
  }) } };
  const service = new WorldBackupService({ url: 'https://example.invalid', publishableKey: 'test' },
    { exportWorldBundle: async () => new Blob(['local']), importFile: async () => ({ ok: true }) }, client as never, async () => 'qa');
  await assert.rejects(service.replaceChecked({ id: 'test', name: 'А', games: [], gameCount: 0, updatedAt: date, active: true }, new Blob(['reviewed']), new Blob(['local']), 'qa'), /изменилась/);
  assert.equal(uploads, 0);
});
