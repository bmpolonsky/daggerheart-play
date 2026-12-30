import { test } from "vitest";
import assert from "node:assert/strict";
import { createHash } from 'node:crypto';
import { createCharacter, createGameHandout, createSceneTableState } from "../../src/domain/rules/factories";
import { readZipEntries, writeZip, zipTextEntry } from "../../src/core/archive/zip";
import { setSceneMusicTrack } from "../../src/domain/audio/sceneAudio";
import { resetAllStores, sceneTableStore, charactersStore } from "../../src/stores/gameStores";
import { snapshotPersistedState } from "../../src/stores/persistedState";
import { gameService, importExportService, sceneTableService } from "../../src/services/serviceRegistry";
import { AssetService } from "../../src/services/AssetService";
import { ImportExportService } from "../../src/services/ImportExportService";
import { PersistenceService } from "../../src/services/PersistenceService";
import { applyBrowserCustomContent, readBrowserCustomContent } from "../../src/core/persistence/browserProjectContent";
import { emptyCustomContent, type GameDocument, gameDocumentToPersistedState } from "../../src/domain/game/gameDocument";
import type { WorldArchiveDocument } from "../../src/core/persistence/gameDocumentStore";
import { CURRENT_PERSISTED_STATE_VERSION } from "../../src/domain/migrations/persistedState";

function createMemoryImportExportService(assetService: AssetService): ImportExportService {
  return new ImportExportService(assetService, new PersistenceService(null, assetService));
}

test('game bundles are real zip folders and legacy JSON remains importable', async () => {
  resetAllStores();
  const assetBlobs = new Map<string, Blob>();
  const memoryAssetService = new AssetService({
    get: async (id: string) => assetBlobs.get(id) ?? null,
    put: async (id: string, blob: Blob) => {
      assetBlobs.set(id, blob);
    },
    delete: async (id: string) => {
      assetBlobs.delete(id);
    }
  });
  const bundleImportExportService = createMemoryImportExportService(memoryAssetService);
  gameService.updateGame({ name: 'Zip Game' });
  applyBrowserCustomContent({
    ...emptyCustomContent(),
    classes: [{ id: 'custom-class', name: 'Класс из архива' }],
    equipment: [{ id: 'custom-equipment', name: 'Снаряжение из архива' }],
    beastforms: [{ id: 'custom-beastform', name: 'Звероформа из архива' }]
  });
  const optimizedSha256 = createHash('sha256').update(new Uint8Array([1,2,3,4])).digest('hex');
  await memoryAssetService.putAssetBlob({
    id: 'asset-bundle',
    name: 'bundle-map.png',
    mimeType: 'image/png',
    optimizedSha256,
    storage: 'indexeddb',
    createdAt: '2026-05-26T00:00:00.000Z'
  }, new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' }));

  // Older catalog entries without a SHA must remain untouched.
  await memoryAssetService.putAssetBlob({
    id: 'legacy-image', name:'legacy.webp', mimeType:'image/webp', storage:'indexeddb', createdAt:'2026-05-26T00:00:00.000Z'
  },new Blob([new Uint8Array([5,6,7,8])],{type:'image/webp'}));

  const bundle = await bundleImportExportService.exportGameBundle();
  const entries = await readZipEntries(bundle);

  assert.ok(entries.some((entry) => entry.path === 'manifest.json'));
  assert.ok(entries.some((entry) => entry.path === 'data/game.json'));
  assert.equal(entries.some((entry) => entry.path === 'data/campaign.json'), false);
  assert.ok(entries.some((entry) => entry.path === 'resources/assets.json'));
  assert.ok(entries.some((entry) => entry.path === 'resources/images/asset-bundle.png'));
  assert.deepEqual(Array.from(entries.find((entry) => entry.path === 'resources/images/asset-bundle.png')?.bytes ?? []), [1, 2, 3, 4]);
  assert.equal(JSON.parse(zipTextEntry(entries, 'manifest.json') ?? '{}').name, 'Zip Game');
  assert.equal(JSON.parse(zipTextEntry(entries, 'resources/assets.json') ?? '[]')[0]?.resourcePath, 'resources/images/asset-bundle.png');
  assert.equal(JSON.parse(zipTextEntry(entries, 'resources/assets.json') ?? '[]')[0]?.optimizedSha256, optimizedSha256);
  assert.equal(JSON.parse(zipTextEntry(entries, 'content/custom-classes.json') ?? '[]')[0]?.name, 'Класс из архива');
  applyBrowserCustomContent(emptyCustomContent());
  assert.deepEqual(await bundleImportExportService.importFile(bundle), { ok: true });
  assert.equal(gameService.game$.get().name, 'Zip Game');
  const bundledMap = Object.values(sceneTableStore.get().assets).find(asset=>asset.name==='bundle-map.png');
  assert.equal(bundledMap?.optimizedSha256, optimizedSha256);
  assert.deepEqual(new Uint8Array(await assetBlobs.get(bundledMap!.id)!.arrayBuffer()),new Uint8Array([1,2,3,4]));
  const legacyImage = Object.values(sceneTableStore.get().assets).find(asset=>asset.name==='legacy.webp');
  assert.equal(legacyImage?.optimizedSha256,undefined);
  assert.deepEqual(new Uint8Array(await assetBlobs.get(legacyImage!.id)!.arrayBuffer()),new Uint8Array([5,6,7,8]));
  assert.equal(readBrowserCustomContent().classes[0]?.name, 'Класс из архива');
  assert.equal(readBrowserCustomContent().equipment[0]?.name, 'Снаряжение из архива');
  assert.equal(readBrowserCustomContent().beastforms[0]?.name, 'Звероформа из архива');

  const legacyState = snapshotPersistedState();
  const legacyJson = JSON.stringify({ ...legacyState, sceneTable: { ...legacyState.sceneTable, assets: {} } });
  assert.deepEqual(await importExportService.importFile(new Blob([legacyJson], { type: 'application/json' })), { ok: true });
  applyBrowserCustomContent(emptyCustomContent());
});

test('game bundles preserve old scene weather and distinguish fireflies from ash', async () => {
  resetAllStores();
  const service = createMemoryImportExportService(new AssetService(null));
  const effects = ['none', 'rain', 'snow', 'sparks', 'fog', 'ash'] as const;
  const ids = effects.map(weather => sceneTableService.createScene({ weather }).id);
  const archive = await service.exportGameBundle();
  resetAllStores();
  assert.deepEqual(await service.importFile(archive), { ok: true });
  const { scenes } = sceneTableStore.get();
  assert.deepEqual(ids.map(id => scenes[id].weather), effects);
});

test('game bundle export extracts embedded scene data URLs into resource files', async () => {
  resetAllStores();
  const assetBlobs = new Map<string, Blob>();
  const memoryAssetService = new AssetService({
    get: async (id: string) => assetBlobs.get(id) ?? null,
    put: async (id: string, blob: Blob) => {
      assetBlobs.set(id, blob);
    },
    delete: async (id: string) => {
      assetBlobs.delete(id);
    }
  });
  const bundleImportExportService = createMemoryImportExportService(memoryAssetService);
  const sceneId = sceneTableStore.get().activeSceneId;
  sceneTableService.updateScene(sceneId, { backgroundUrl: 'data:image/png;base64,AQIDBA==' });
  sceneTableService.setSceneMusicTrack(sceneId, { sourceUrl: 'data:audio/mpeg;base64,BQYH', title: 'battle.mp3' });

  const bundle = await bundleImportExportService.exportGameBundle();
  const entries = await readZipEntries(bundle);
  const sceneTable = JSON.parse(zipTextEntry(entries, 'data/scene-table.json') ?? '{}') as ReturnType<typeof createSceneTableState>;
  const scene = sceneTable.scenes[sceneId];
  const imageEntry = entries.find((entry) => entry.path.startsWith('resources/images/') && entry.path.endsWith('.png'));
  const audioEntry = entries.find((entry) => entry.path.startsWith('resources/audio/') && entry.path.endsWith('.mp3'));

  assert.equal(scene.backgroundUrl, '');
  assert.equal(Boolean(scene.backgroundAssetId), true);
  assert.equal(scene.music.sourceUrl, '');
  assert.equal(Boolean(scene.music.assetId), true);
  assert.deepEqual(Array.from(imageEntry?.bytes ?? []), [1, 2, 3, 4]);
  assert.deepEqual(Array.from(audioEntry?.bytes ?? []), [5, 6, 7]);
});

test('world bundles contain all games, shared content and binary assets', async () => {
  resetAllStores();
  const blobs = new Map<string, Blob>();
  const assets = new AssetService({
    get: async (id: string) => blobs.get(id) ?? null,
    put: async (id: string, blob: Blob) => { blobs.set(id, blob); },
    delete: async (id: string) => { blobs.delete(id); }
  });
  const asset = {
    id: 'world-map',
    name: 'world-map.png',
    mimeType: 'image/png',
    storage: 'indexeddb' as const,
    createdAt: '2026-08-30T00:00:00.000Z'
  };
  await assets.putAssetBlob(asset, new Blob([new Uint8Array([7, 8, 9])], { type: 'image/png' }), { updateSceneTable: false });
  const state = snapshotPersistedState();
  const handout = createGameHandout({ imageUrl: `asset:${asset.id}`, visibleToPlayers: false });
  state.game = { ...state.game, handouts: [handout] };
  const character = createCharacter({ id: 'portrait-hero', portraitUrl: `asset:${asset.id}` });
  state.characters = { ...state.characters, entities: { [character.id]: character }, order: [character.id] };
  const { assets: _assets, ...sceneTable } = state.sceneTable;
  const archive: WorldArchiveDocument = {
    kind: 'daggerheart-play:world-archive',
    version: 1,
    exportedAt: '2026-08-30T00:00:00.000Z',
    world: {
      id: 'world-1',
      name: 'Эстория',
      createdAt: '2026-08-30T00:00:00.000Z',
      updatedAt: '2026-08-30T00:00:00.000Z',
      shared: { customContent: { ...emptyCustomContent(), ancestries: [{ id: 'custom-ancestry', name: 'Своя родословная', image_url: `asset:${asset.id}` }] }, assets: { [asset.id]: asset } },
      activeGameId: 'game-1',
      order: ['game-1', 'game-2'],
      games: {
        'game-1': { id: 'game-1', createdAt: '2026-08-30T00:00:00.000Z', updatedAt: '2026-08-30T00:00:00.000Z', state: { ...state, sceneTable } },
        'game-2': { id: 'game-2', createdAt: '2026-08-30T00:00:00.000Z', updatedAt: '2026-08-30T00:00:00.000Z', state: { ...state, game: { ...state.game, name: 'Вторая игра' }, sceneTable } }
      }
    }
  };
  let imported: WorldArchiveDocument | null = null;
  const service = new ImportExportService(assets, {
    importGameDocument: async () => undefined,
    importGameAsWorldDocument: async () => undefined,
    exportWorldDocument: async () => archive,
    importWorldDocument: async (document) => { imported = document; }
  });

  const bundle = await service.exportWorldBundle();
  const entries = await readZipEntries(bundle);
  assert.equal(JSON.parse(zipTextEntry(entries, 'manifest.json') ?? '{}').name, 'Эстория');
  assert.equal(JSON.parse(zipTextEntry(entries, 'data/world.json') ?? '{}').order.length, 2);
  assert.deepEqual(Array.from(entries.find((entry) => entry.path === 'resources/images/world-map.png')?.bytes ?? []), [7, 8, 9]);

  await service.verifyWorldBundle(bundle, archive.world.id);
  const damaged = Buffer.from(await bundle.arrayBuffer());
  const byte = damaged.indexOf(Buffer.from([7, 8, 9]));
  assert.ok(byte > 0);
  damaged[byte] ^= 1;
  const broken = new Blob([new Uint8Array(damaged)]);
  await assert.rejects(service.verifyWorldBundle(broken, archive.world.id), /CRC32/);
  assert.equal((await service.importFile(broken, { expectedKind: 'world' })).ok, false);
  const missing = await writeZip(entries.filter(e => !e.path.startsWith('resources/')).map(e => ({ path: e.path, data: e.bytes })));
  assert.equal((await service.importFile(missing, { expectedKind: 'world' })).ok, false);
  assert.equal(imported, null);
  assert.deepEqual([...blobs.keys()], [asset.id]);

  assert.deepEqual(await service.importFile(bundle, { expectedKind: 'world' }), { ok: true });
  assert.ok(imported);
  const importedWorld = (imported as WorldArchiveDocument).world;
  const importedGameIds = importedWorld.order;
  const importedAssetId = Object.keys(importedWorld.shared.assets)[0];
  assert.equal(importedWorld.name, 'Эстория');
  assert.equal(importedWorld.games[importedGameIds[1]].state.game.name, 'Вторая игра');
  assert.notEqual(importedGameIds[0], 'game-1');
  assert.notEqual(importedWorld.games[importedGameIds[0]].state.game.id, state.game.id);
  assert.equal(importedAssetId, asset.id);
  assert.equal(blobs.size, 1);
  for (const id of importedGameIds) {
    assert.deepEqual(importedWorld.games[id].state.game.handouts, [{ ...handout, imageUrl: `asset:${importedAssetId}` }]);
  }
  assert.equal(importedWorld.games[importedGameIds[0]].state.characters.entities['portrait-hero'].portraitUrl, `asset:${importedAssetId}`);
  assert.equal(importedWorld.shared.customContent.ancestries[0]?.image_url, `asset:${importedAssetId}`);
  assert.deepEqual(Array.from(new Uint8Array(await (blobs.get(importedAssetId)?.arrayBuffer() ?? new ArrayBuffer(0)))), [7, 8, 9]);
  assert.equal(importedWorld.shared.customContent.ancestries[0]?.name, 'Своя родословная');
  assert.equal(CURRENT_PERSISTED_STATE_VERSION, state.schemaVersion);
});

test('world and game import buttons reject the other archive kind', async () => {
  resetAllStores();
  const assets = new AssetService({ get: async () => null, put: async () => undefined, delete: async () => undefined });
  const service = createMemoryImportExportService(assets);
  const gameBundle = await service.exportGameBundle();

  assert.deepEqual(await service.importFile(gameBundle, { expectedKind: 'world' }), {
    ok: false,
    message: 'Выбран архив игры. Используйте «Импорт игры».'
  });
});

test('world import accepts a legacy game archive as a new world', async () => {
  resetAllStores();
  const assets = new AssetService({ get: async () => null, put: async () => undefined, delete: async () => undefined });
  const gameBundle = await createMemoryImportExportService(assets).exportGameBundle();
  let imported = false;
  const service = new ImportExportService(assets, {
    importGameDocument: async () => undefined,
    importGameAsWorldDocument: async () => { imported = true; },
    exportWorldDocument: async () => null,
    importWorldDocument: async () => undefined
  });

  assert.deepEqual(await service.importFile(gameBundle, { expectedKind: 'world', gameAsNewWorld: true }), { ok: true });
  assert.equal(imported, true);
});

test('world export fails instead of producing an archive with missing local files', async () => {
  resetAllStores();
  const asset = {
    id: 'missing-map',
    name: 'missing-map.webp',
    mimeType: 'image/webp',
    storage: 'indexeddb' as const,
    createdAt: '2026-08-30T00:00:00.000Z'
  };
  const state = snapshotPersistedState();
  const { assets: _assets, ...sceneTable } = state.sceneTable;
  const archive: WorldArchiveDocument = {
    kind: 'daggerheart-play:world-archive',
    version: 1,
    exportedAt: '2026-08-30T00:00:00.000Z',
    world: {
      id: 'world-1', name: 'Мир', createdAt: state.game.updatedAt, updatedAt: state.game.updatedAt,
      shared: { customContent: emptyCustomContent(), assets: { [asset.id]: asset } },
      activeGameId: 'game-1', order: ['game-1'],
      games: { 'game-1': { id: 'game-1', createdAt: state.game.updatedAt, updatedAt: state.game.updatedAt, state: { ...state, sceneTable } } }
    }
  };
  const service = new ImportExportService(
    new AssetService({ get: async () => null, put: async () => undefined, delete: async () => undefined }),
    { importGameDocument: async () => undefined, importGameAsWorldDocument: async () => undefined, exportWorldDocument: async () => archive, importWorldDocument: async () => undefined }
  );

  await assert.rejects(service.exportWorldBundle(), /missing-map\.webp/);
});

test('zip archive helper round-trips utf8 paths and binary payloads', async () => {
  const archive = await writeZip([
    { path: 'manifest.json', data: '{"ok":true}' },
    { path: 'resources/images/карта.bin', data: new Uint8Array([1, 2, 3, 4]) }
  ]);
  const entries = await readZipEntries(archive);

  assert.equal(zipTextEntry(entries, 'manifest.json'), '{"ok":true}');
  assert.deepEqual(Array.from(entries.find((entry) => entry.path === 'resources/images/карта.bin')?.bytes ?? []), [1, 2, 3, 4]);
});


test('game copies remap handout, portrait and undo references and preserve legacy data URLs', async () => {
  resetAllStores();
  const blobs = new Map<string, Blob>();
  const assets = new AssetService({ get: async id => blobs.get(id) ?? null, put: async (id, blob) => { blobs.set(id, blob); }, delete: async id => { blobs.delete(id); } });
  const image = await assets.saveFile(new File(['portrait bytes'], 'hero.webp', { type: 'image/webp' }));
  const handout = gameService.addHandout({ imageUrl: `asset:${image.id}`, visibleToPlayers: false });
  const legacy = 'data:image/png;base64,AQID';
  const hero = createCharacter({ id: 'hero', portraitUrl: `asset:${image.id}`, changeHistory: [{
    id: 'change', actor: { id: 'gm', name: 'GM', role: 'gm' }, changedAt: '2026-09-20', kind: 'edit', summary: 'Portrait',
    changes: [{ path: ['portraitUrl'], beforeExists: true, afterExists: true, before: legacy, after: `asset:${image.id}` }]
  }] });
  charactersStore.set({ ...charactersStore.get(), entities: { hero }, order: ['hero'] });
  let imported: GameDocument | undefined;
  const service = new ImportExportService(assets, {
    importGameDocument: async document => { imported = document; }, importGameAsWorldDocument: async () => {},
    exportWorldDocument: async () => null, importWorldDocument: async () => {}
  });
  const bundle = await service.exportGameBundle();
  // Another local world owns this ID with different bytes.
  blobs.set(image.id, new Blob(['different data']));
  assert.deepEqual(await service.importFile(bundle, { regenerateGameId: true }), { ok: true });
  assert.ok(imported);
  const state = gameDocumentToPersistedState(imported);
  const id = Object.keys(state.sceneTable.assets)[0];
  assert.notEqual(id, image.id);
  assert.equal(await blobs.get(image.id)?.text(), 'different data');
  assert.deepEqual(state.game.handouts, [{ ...handout, imageUrl: `asset:${id}` }]);
  assert.equal(state.characters.entities.hero.portraitUrl, `asset:${id}`);
  assert.equal(state.characters.entities.hero.changeHistory?.[0].changes[0].after, `asset:${id}`);
  assert.equal(state.characters.entities.hero.changeHistory?.[0].changes[0].before, legacy);
  assert.equal(await blobs.get(id)?.text(), 'portrait bytes');
  assert.equal(charactersStore.get().entities.hero.portraitUrl, `asset:${image.id}`);
});
