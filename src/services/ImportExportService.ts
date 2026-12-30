import { canMaintainWorldAssets, canShareArchiveAssets, withAssetLock } from '../core/persistence/assetLifetime';
import { sceneResourceIssues } from '../domain/game/sceneResources';
import { fingerprint, forkSource } from '../domain/game/worldComparison';
import { readBardLibrary } from '../domain/audio/bardLibrary';
import { recordTechnicalEvent } from '../core/observability/technicalJournal';
import { loadBrowserCustomContent, readBrowserCustomContent } from '../core/persistence/browserProjectContent';
import { readZipEntries, writeZip, zipTextEntry, type ZipEntry, type ZipFileEntry } from '../core/archive/zip';
import { migratePersistedState } from '../domain/migrations/persistedState';
import { isPersistedState, snapshotPersistedState } from '../stores/persistedState';
import {
  assetResourcePath,
  createGameDocument,
  gameDocumentCustomContent,
  isGameDocument,
  isLegacyGameArchive,
  gameDocumentToPersistedState,
  type GameDocument
} from '../domain/game/gameDocument';
import type { MapAsset } from '../domain/tabletop/types';
import type { PersistedState } from '../domain/rules/types';
import type { AssetService } from './AssetService';
import type { PersistenceService } from './PersistenceService';
import { isWorldArchiveDocument, type CheckImportedAssets, type WorldArchiveDocument } from '../core/persistence/gameDocumentStore';
import { createId } from '../core/utils/id';
import { remapAssetReferences } from '../domain/game/assetReferences';
import { optimizeImageForStorage, STANDARD_IMAGE_OPTIMIZATION } from '../core/images/optimizeImage';
import { optimizedImageSha256 } from '../core/images/optimizedImageHash';
import { needsLegacyImageMaintenance, LEGACY_IMAGE_THRESHOLD, type LegacyImageMaintenanceResult } from '../domain/game/legacyImageMaintenance';
import type { StoredWorld } from '../core/persistence/gameDocumentStore';

export interface GameImportPreview {
  ok: boolean;
  message: string;
  schemaVersion: number | null;
  gameName: string;
  counts: {
    characters: number;
    scenes: number;
    adversaries: number;
    rollLog: number;
    handouts: number;
  };
}

export type GameDocumentReadResult =
  | { ok: true; document: GameDocument; entries: ZipEntry[] }
  | { ok: false; message: string };

export class ImportExportService {
  constructor(
    private assetService: AssetService | undefined,
    private persistenceService: Pick<PersistenceService, 'importGameDocument' | 'importGameAsWorldDocument' | 'exportWorldDocument' | 'importWorldDocument'> & Partial<Pick<PersistenceService, 'replaceWorldAssets'>>
  ) {}

  exportJson(pretty = true): string {
    return this.exportGameJson(pretty);
  }

  exportGameJson(pretty = true): string {
    return JSON.stringify(this.buildGameDocument(), null, pretty ? 2 : 0);
  }

  exportArchiveJson(pretty = true): string {
    return this.exportGameJson(pretty);
  }

  downloadExport(filename = `daggerheart-${new Date().toISOString().slice(0, 10)}.json`): void {
    if (typeof window === 'undefined') {
      return;
    }
    const blob = new Blob([this.exportJson(true)], { type: 'application/json' });
    const url = window.URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    window.URL.revokeObjectURL(url);
  }

  async importFile(file: Blob, options: { asNewGame?: boolean; gameAsNewWorld?: boolean; regenerateGameId?: boolean; forkNameSuffix?: string; expectedKind?: 'world' | 'game' } = {}): Promise<{ ok: true } | { ok: false; message: string }> {
    return observeImportResult('apply', () => this.performImportFile(file, options));
  }

  private async performImportFile(file: Blob, options: { asNewGame?: boolean; gameAsNewWorld?: boolean; regenerateGameId?: boolean; forkNameSuffix?: string; expectedKind?: 'world' | 'game' } = {}): Promise<{ ok: true } | { ok: false; message: string }> {
    const worldResult = await this.readWorldDocumentFromFile(file);
    if (!worldResult.ok && worldResult.invalidArchive) return { ok: false, message: worldResult.message };
    if (worldResult.ok) {
      if (options.expectedKind === 'game') return { ok: false, message: 'Выбран архив мира. Используйте «Импорт мира».' };
      await this.withArchiveAssets(worldResult.document.world.shared.assets, worldResult.entries, async (ids, check) => {
        await this.persistenceService.importWorldDocument(forkWorldForImport(worldResult.document, ids), check);
      });
      await this.assetService?.normalizeEmbeddedHandoutAssets();
      return { ok: true };
    }
    const result = await this.performReadGameDocumentFromFile(file);
    if (!result.ok) {
      return options.expectedKind === 'world' ? worldResult : result;
    }
    if (options.expectedKind === 'world' && !options.gameAsNewWorld) return { ok: false, message: 'Выбран архив игры. Используйте «Импорт игры».' };
    await this.applyGameArchive(result.document, result.entries, options);
    await this.assetService?.normalizeEmbeddedHandoutAssets();
    return { ok: true };
  }

  async exportWorldBundle(id?: string): Promise<Blob> {
    await this.assetService?.normalizeEmbeddedSceneAssets();
    const document = await this.persistenceService.exportWorldDocument(id);
    if (!document) throw new Error('Нет мира для экспорта.');
    return this.packWorld(document);
  }

  // Backups must never optimize images or mutate a different, currently active scene.
  async packWorld(document: WorldArchiveDocument): Promise<Blob> {
    const world = {
      ...document.world,
      shared: {
        ...document.world.shared,
        assets: Object.fromEntries(Object.entries(document.world.shared.assets).map(([assetId, asset]) => [
          assetId,
          asset.storage === 'indexeddb' ? { ...asset, resourcePath: assetResourcePath(asset) } : asset
        ]))
      }
    };
    const manifest = { kind: document.kind, version: document.version, exportedAt: document.exportedAt, name: world.name };
    const assetFiles = await this.assetService?.exportAssetFiles(Object.values(world.shared.assets)) ?? [];
    assertCompleteAssetExport(Object.values(world.shared.assets), assetFiles);
    return writeZip([
      { path: 'manifest.json', data: JSON.stringify(manifest, null, 2) },
      { path: 'data/world.json', data: JSON.stringify(world, null, 2) },
      ...assetFiles.map((file) => ({ path: file.path, data: file.blob }))
    ]);
  }

  /** Download the exact pre-maintenance world. The caller asks the user to
   * confirm that this archive was saved before applying the staged changes. */
  async prepareLegacyImageMaintenance(): Promise<WorldArchiveDocument> {
    if (!await canMaintainWorldAssets()) throw new Error('Закройте остальные вкладки Play и используйте браузер с поддержкой безопасных блокировок.');
    const source = await this.persistenceService.exportWorldDocument();
    if (!source) throw new Error('Текущий мир недоступен.');
    const archive = await this.packWorld(source);
    downloadBlob(archive, `play-before-image-optimization-${new Date().toISOString().slice(0,10)}.dhworld`);
    return source;
  }

  async optimizeLegacyWorldImages(source: WorldArchiveDocument, current: () => boolean,
    progress?: (done: number, total: number) => void): Promise<LegacyImageMaintenanceResult> {
    const service = this.assetService;
    const replace = this.persistenceService.replaceWorldAssets?.bind(this.persistenceService);
    if (!service || !replace) throw new Error('Обслуживание мира недоступно.');
    const check = async () => {
      if (!current()) throw new Error('Обработка отменена или мир изменился.');
      if (!await canMaintainWorldAssets()) throw new Error('Закройте остальные вкладки Play и повторите обработку.');
    };
    const assets = { ...source.world.shared.assets };
    const candidates = Object.values(assets).filter(needsLegacyImageMaintenance);
    const ids = Object.fromEntries(Object.keys(assets).map(id => [id,id]));
    const created: string[] = [];
    const replacedSourceIds: string[] = [];
    const result: LegacyImageMaintenanceResult = { accepted: 0, replaced: 0, skipped: [], beforeBytes: 0, afterBytes: 0 };
    const verified = new Map<string,string>();
    try {
      await withAssetLock(async () => {
        await check();
        for (const [index, asset] of candidates.entries()) {
          if (!current()) throw Error('Обработка отменена или мир изменился.');
          progress?.(index,candidates.length);
          const blob = await service.getBlob(asset.id);
          if (!blob || blob.type !== asset.mimeType) throw new Error(`Не удалось прочитать файл «${asset.name}». Мир не изменён.`);
          result.beforeBytes += blob.size;
          let optimized;
          try {
            optimized = await optimizeImageForStorage(blob, asset.name, {
              ...STANDARD_IMAGE_OPTIMIZATION, legacyThresholdBytes: LEGACY_IMAGE_THRESHOLD
            });
          } catch {
            // An oversized fallback or corrupt input does not justify losing
            // the original. Other eligible files can still be processed.
          }
          if (!optimized?.normalized) {
            result.skipped.push(asset.name);
            result.afterBytes += blob.size;
            continue;
          }
          const hash = await optimizedImageSha256(optimized.blob);
          if (!hash) throw new Error('SHA-256 недоступен. Мир не изменён.');
          if (!current()) throw Error('Обработка отменена или мир изменился.');
          const unchanged = optimized.blob === blob || (optimized.blob.type === blob.type && optimized.blob.size === blob.size &&
            await service.matchesStoredFile(asset.id, new Uint8Array(await optimized.blob.arrayBuffer())));
          if (unchanged) {
            assets[asset.id] = { ...asset, byteSize: blob.size, optimizedSha256: hash, width: optimized.width, height: optimized.height };
            verified.set(asset.id,hash);
            result.accepted++;
          } else {
            const id = createId('asset');
            if (Object.hasOwn(assets,id)) throw Error('Конфликт идентификаторов.');
            const status = await service.stageArchiveFile(id,optimized.blob);
            if (status !== 'created') throw Error('Конфликт идентификаторов.');
            created.push(id);
            replacedSourceIds.push(asset.id);
            ids[asset.id] = id;
            // The existing bytes and their ID stay immutable, even if another
            // world, an old outbox or a disconnected player still uses them.
            delete assets[asset.id];
            assets[id] = { ...asset, id, name: optimized.name, mimeType: optimized.blob.type,
              byteSize: optimized.blob.size, optimizedSha256: hash, width: optimized.width,
              height: optimized.height, resourcePath: undefined };
            verified.set(id,hash);
            result.replaced++;
          }
          result.afterBytes += optimized.blob.size;
        }
        progress?.(candidates.length,candidates.length);
        if (!result.accepted && !result.replaced) return;
        const remapped = remapWorldAssets(source.world,ids,assets);
        const replacement: StoredWorld = {
          ...remapped, updatedAt: new Date().toISOString(),
          ...(source.world.backupSource ? { backupSource: forkSource(source.world,
            Object.fromEntries(source.world.order.map(id=>[id,id])), ids) } : {})
        };
        await replace(source.world, replacement, async () => {
          await check();
          for (const [id,hash] of verified) {
            const blob = await service.getBlob(id);
            if (!blob || await optimizedImageSha256(blob) !== hash) throw Error('Файл изменился до сохранения. Мир не изменён.');
          }
          await check();
        });
      });
    } catch (error) {
      // The transaction may have succeeded before a refresh error. Use the
      // same conservative collector as archive imports, never delete old IDs.
      await service.collectUnused(created);
      throw error;
    }
    // A successful refresh makes the old bytes eligible for conservative
    // collection. Outside the staging lock; the collector reacquires it and
    // checks every world, recovery draft and outbox before deleting anything.
    if (replacedSourceIds.length) await service.collectUnused(replacedSourceIds);
    return result;
  }

  async downloadWorldArchive(id?: string, filename = `daggerheart-world-${new Date().toISOString().slice(0, 10)}.dhworld`): Promise<void> {
    if (typeof window === 'undefined') return;
    downloadBlob(await this.exportWorldBundle(id), filename);
  }

  async exportGameBundle(): Promise<Blob> {
    await loadBrowserCustomContent();
    await this.assetService?.normalizeEmbeddedSceneAssets();
    return this.snapshotGameBundle();
  }

  // Export the live game without attempting a write to a conflicted world.
  async downloadPendingGame(): Promise<void> {
    downloadBlob(await this.snapshotGameBundle(), 'play-unsaved.dhgame');
  }

  private async snapshotGameBundle(): Promise<Blob> {
    const document = this.buildGameDocument();
    const jsonEntries: ZipFileEntry[] = Object.entries(document.files).map(([path, value]) => ({
      path,
      data: JSON.stringify(value, null, 2)
    }));
    const assetFiles = await this.assetService?.exportAssetFiles(document.files['resources/assets.json']) ?? [];
    assertCompleteAssetExport(document.files['resources/assets.json'], assetFiles);
    const assetEntries: ZipFileEntry[] = assetFiles.map((file) => ({
      path: file.path,
      data: file.blob
    }));
    return writeZip([...jsonEntries, ...assetEntries]);
  }

  async downloadGameArchive(filename = `daggerheart-${new Date().toISOString().slice(0, 10)}.dhgame`): Promise<void> {
    if (typeof window === 'undefined') {
      return;
    }
    downloadBlob(await this.exportGameBundle(), filename);
  }

  async downloadArchive(filename?: string): Promise<void> {
    await this.downloadWorldArchive(undefined, filename ?? `daggerheart-world-${new Date().toISOString().slice(0, 10)}.dhworld`);
  }

  async importJson(json: string): Promise<{ ok: true } | { ok: false; message: string }> {
    return observeImportResult('apply', () => this.performImportJson(json));
  }

  private async performImportJson(json: string): Promise<{ ok: true } | { ok: false; message: string }> {
    const result = this.readGameDocumentFromJson(json);
    if (!result.ok) {
      return result;
    }
    await this.persistenceService.importGameDocument(result.document);
    return { ok: true };
  }

  async readGameDocumentFromFile(file: Blob): Promise<GameDocumentReadResult> {
    return observeImportResult('validate', () => this.performReadGameDocumentFromFile(file));
  }

  private async performReadGameDocumentFromFile(file: Blob): Promise<GameDocumentReadResult> {
    if (!looksLikeJsonFile(file)) {
      const bundleResult = await this.readGameBundleDocument(file).catch((error: unknown) => ({
        ok: false as const,
        message: error instanceof Error ? error.message : 'Не удалось прочитать архив игры.'
      }));
      if (bundleResult.ok) {
        return bundleResult;
      }
    }
    const text = await file.text();
    const jsonResult = this.readGameDocumentFromJson(text);
    if (jsonResult.ok || looksLikeJson(text)) {
      return jsonResult;
    }
    try {
      return await this.readGameBundleDocument(file);
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'Не удалось прочитать архив игры.' };
    }
  }

  async importGameBundle(file: Blob): Promise<{ ok: true } | { ok: false; message: string }> {
    return observeImportResult('apply', () => this.performImportGameBundle(file));
  }

  private async performImportGameBundle(file: Blob): Promise<{ ok: true } | { ok: false; message: string }> {
    const entries = await readZipEntries(file);
    const document = gameDocumentFromZipEntries(entries);
    if (!document) {
      return { ok: false, message: 'Архив не похож на папку игры Daggerheart Play.' };
    }
    await this.applyGameArchive(document, entries);
    return { ok: true };
  }

  previewImportJson(json: string): GameImportPreview {
    recordTechnicalEvent({ area: 'import', operation: 'validate', phase: 'running' });
    const result = this.performPreviewImportJson(json);
    recordTechnicalEvent({ area: 'import', operation: 'validate', phase: result.ok ? 'succeeded' : 'failed' });
    return result;
  }

  private performPreviewImportJson(json: string): GameImportPreview {
    try {
      const parsed = JSON.parse(json) as unknown;
      const document = parseImportPayload(parsed);
      if (!document) {
        return emptyPreview('Файл не похож на экспорт Daggerheart Play.', null);
      }
      return previewPersistedState(gameDocumentToPersistedState(document));
    } catch (error) {
      return emptyPreview(error instanceof Error ? error.message : 'Не удалось прочитать JSON.', null);
    }
  }

  private buildGameDocument(): GameDocument {
    return createGameDocument(snapshotPersistedState(), readBrowserCustomContent());
  }

  private async applyGameArchive(document: GameDocument, entries: ZipEntry[],
    options: { asNewGame?: boolean; gameAsNewWorld?: boolean; regenerateGameId?: boolean; forkNameSuffix?: string } = {}) {
    const files = document.files['resources/assets.json'];
    const assets = Object.fromEntries(files.map(asset => [asset.id, asset]));
    if (Object.keys(assets).length !== files.length) throw new Error('Повторяется идентификатор файла.');
    await this.withArchiveAssets(assets, entries, async (ids, check) => {
      const fork = !!(options.regenerateGameId || options.gameAsNewWorld);
      const next = fork || Object.keys(ids).some(key => key !== ids[key])
        ? forkGameForImport(document, ids, fork, options.forkNameSuffix ?? '') : document;
      if (options.gameAsNewWorld) await this.persistenceService.importGameAsWorldDocument(next, check);
      else await this.persistenceService.importGameDocument(next, options, check);
    });
  }

  private async withArchiveAssets(assets: Record<string, MapAsset>, entries: ZipEntry[],
    commit: (ids: Record<string, string>, check?: CheckImportedAssets) => Promise<void>) {
    const files = new Map(entries.map(entry => [entry.path, entry.bytes]));
    assertCompleteAssetImport(Object.values(assets), entries, {});
    const created: string[] = [];
    const ids: Record<string, string> = Object.create(null);
    try {
      await withAssetLock(async () => {
        const shared = new Map<string, Uint8Array>();
        const isolate = !await canShareArchiveAssets();
        for (const [id, asset] of Object.entries(assets)) {
          if (!id || id !== asset.id || Object.hasOwn(Object.prototype, id)) throw new Error('Некорректный идентификатор файла.');
          ids[id] = id;
          if (asset.storage !== 'indexeddb') continue;
          if (!this.assetService) throw new Error('Хранилище файлов недоступно.');
          const bytes = files.get(assetResourcePath(asset));
          if (!bytes?.length) throw new Error('Отсутствует файл ' + asset.name);
          const blob = new Blob([bytesToBlobPart(bytes)], { type: asset.mimeType || 'application/octet-stream' });
          // Fall back to pre-sharing import semantics for mixed or unknown clients.
          if (isolate) ids[id] = createId('asset');
          let status = await this.assetService.stageArchiveFile(ids[id], blob);
          if (isolate && status !== 'created') throw new Error('Конфликт идентификаторов файлов.');
          if (status === 'conflict') {
            // Re-importing the same divergent branch should reuse its first
            // remap. Still compare bytes, even on a matching derived key.
            const key = 'asset_' + await fingerprint(id + ':' + await fingerprint(await blob.arrayBuffer()));
            ids[id] = Object.hasOwn(assets, key) ? createId('asset') : key;
            status = await this.assetService.stageArchiveFile(ids[id], blob);
            if (status === 'conflict') {
              ids[id] = createId('asset');
              status = await this.assetService.stageArchiveFile(ids[id], blob);
              if (status === 'conflict') throw new Error('Конфликт идентификаторов файлов.');
            }
          }
          if (status === 'created') created.push(ids[id]);
          else shared.set(ids[id], bytes);
        }
        await commit(ids, !shared.size ? undefined : async () => {
          for (const [id, bytes] of shared) {
            if (!await this.assetService?.matchesStoredFile(id, bytes)) {
              throw new Error('Файл изменён или удалён во время импорта. Откройте архив заново.');
            }
          }
          if (!await canShareArchiveAssets()) {
            throw new Error('Открылась вкладка предыдущей версии. Обновите её и повторите импорт.');
          }
        });
      });
    } catch (error) {
      // The document may already have committed even when a later refresh
      // failed. Never roll back a shared blob or touch the active catalog.
      await this.assetService?.collectUnused(created);
      throw error;
    }
  }

  async verifyWorldBundle(file: Blob, worldId: string): Promise<void> {
    const document = checkedWorld(await readZipEntries(file));
    if (!document || document.world.id !== worldId) throw new Error('Не удалось проверить копию мира.');
    const issues = sceneResourceIssues(document.world);
    if (issues.length) throw new Error(issues.join(' '));
  }

  async readWorldDocumentFromFile(file: Blob): Promise<{ ok: true; document: WorldArchiveDocument; entries: ZipEntry[] } | { ok: false; message: string; invalidArchive?: boolean }> {
    const prefix = new Uint8Array(await file.slice(0, 2).arrayBuffer());
    const zip = prefix[0] === 0x50 && prefix[1] === 0x4b;
    if (!zip && looksLikeJsonFile(file)) {
      try {
        const value = JSON.parse(await file.text()) as unknown;
        if (isWorldArchiveDocument(value)) assertCompleteAssetImport(Object.values(value.world.shared.assets), [], {});
        return isWorldArchiveDocument(value)
          ? { ok: true, document: value, entries: [] }
          : { ok: false, message: 'Файл не похож на экспорт мира Daggerheart Play.' };
      } catch {
        return { ok: false, message: 'Не удалось прочитать JSON мира.' };
      }
    }
    try {
      const entries = await readZipEntries(file);
      const document = checkedWorld(entries);
      return document
        ? { ok: true, document, entries }
        : { ok: false, message: 'Архив не похож на мир Daggerheart Play.' };
    } catch (error) {
      return { ok: false, invalidArchive: zip, message: zip && error instanceof Error ? error.message : 'Не удалось прочитать архив мира.' };
    }
  }

  private readGameDocumentFromJson(json: string): GameDocumentReadResult {
    try {
      const parsed = JSON.parse(json) as unknown;
      const document = parseImportPayload(parsed);
      if (!document) {
        return { ok: false, message: 'Файл не похож на экспорт Daggerheart Play.' };
      }
      return { ok: true, document, entries: [] };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'Не удалось прочитать JSON.' };
    }
  }

  private async readGameBundleDocument(file: Blob): Promise<GameDocumentReadResult> {
    const entries = await readZipEntries(file);
    const document = gameDocumentFromZipEntries(entries);
    if (!document) {
      return { ok: false, message: 'Архив не похож на папку игры Daggerheart Play.' };
    }
    return { ok: true, document, entries };
  }
}

function parseImportPayload(value: unknown): GameDocument | null {
  if (isGameDocument(value)) {
    return value;
  }
  if (isPersistedState(value)) {
    return createGameDocument(migratePersistedState(value));
  }
  if (isLegacyGameArchive(value) && isPersistedState(value.document)) {
    const state = migratePersistedState(value.document);
    return createGameDocument({
      ...state,
      sceneTable: {
        ...state.sceneTable,
        assets: {
          ...assetsById(value.assets),
          ...state.sceneTable.assets
        }
      }
    });
  }
  return null;
}

function forkGameForImport(document: GameDocument, ids: Record<string, string>, fork: boolean, suffix: string): GameDocument {
  const state = gameDocumentToPersistedState(document);
  const remapped = remapAssetReferences(state, ids);
  const game = fork ? {
    ...remapped.game,
    id: createId('game'),
    name: (state.game.name || 'Без названия') + suffix,
    updatedAt: new Date().toISOString()
  } : remapped.game;
  const assets = forkAssets(state.sceneTable.assets, ids);
  return createGameDocument({
    ...remapped, game,
    sceneTable: remapSceneAssets({ ...remapped.sceneTable, assets }, ids)
  }, remapAssetReferences(gameDocumentCustomContent(document), ids));
}

function remapWorldAssets(world: StoredWorld, ids: Record<string, string>, assets: StoredWorld['shared']['assets']): StoredWorld {
  return {
    ...world,
    shared: { ...world.shared, customContent: remapAssetReferences(world.shared.customContent, ids), assets },
    games: Object.fromEntries(Object.entries(world.games).map(([id,record]) => {
      const state = remapAssetReferences(record.state,ids);
      return [id,{...record,state:{...state,sceneTable:remapSceneAssets(state.sceneTable,ids)}}];
    }))
  };
}

function forkWorldForImport(document: WorldArchiveDocument, ids: Record<string, string>): WorldArchiveDocument {
  const remapped = remapWorldAssets(document.world, ids, forkAssets(document.world.shared.assets, ids));
  const gameIds = Object.fromEntries(document.world.order.map(id => [id, createId('game')]));
  const games = Object.fromEntries(document.world.order.map(oldId => {
    const record = remapped.games[oldId];
    const id = gameIds[oldId];
    return [id, {
      ...record, id,
      state: { ...record.state, game: { ...record.state.game, id } }
    }];
  }));
  return {
    ...document,
    world: {
      ...remapped,
      backupSource: forkSource(document.world, gameIds, ids),
      id: createId('world'),
      activeGameId: document.world.activeGameId ? gameIds[document.world.activeGameId] : null,
      order: document.world.order.map(id => gameIds[id]), games
    }
  };
}

function forkAssets(assets: Record<string, MapAsset>, ids: Record<string, string>): Record<string, MapAsset> {
  return Object.fromEntries(Object.entries(assets).map(([oldId, asset]) => {
    const id = ids[oldId];
    return [id, { ...asset, id, resourcePath: undefined }];
  }));
}

function remapSceneAssets<T extends PersistedState['sceneTable'] | Omit<PersistedState['sceneTable'], 'assets'>>(sceneTable: T, ids: Record<string, string>): T {
  return {
    ...sceneTable,
    ...(sceneTable.bardLibrary && {
      bardLibrary: {
        ...sceneTable.bardLibrary,
        localIds: readBardLibrary(sceneTable.bardLibrary).localIds.map(id => ids[id] ?? id)
      }
    }),
    scenes: Object.fromEntries(Object.entries(sceneTable.scenes).map(([sceneId, scene]) => [sceneId, {
      ...scene,
      backgroundAssetId: scene.backgroundAssetId ? ids[scene.backgroundAssetId] ?? scene.backgroundAssetId : undefined,
      music: {
        ...scene.music,
        assetId: scene.music.assetId ? ids[scene.music.assetId] ?? scene.music.assetId : undefined
      },
      layers: scene.layers.map((layer) => ({
        ...layer,
        assetId: layer.assetId ? ids[layer.assetId] ?? layer.assetId : undefined
      }))
    }]))
  };
}

function assertCompleteAssetExport(assets: MapAsset[], files: Array<{ asset: MapAsset }>): void {
  const exported = new Set(files.map((file) => file.asset.id));
  const missing = assets.filter((asset) => asset.storage === 'indexeddb' && !exported.has(asset.id));
  if (missing.length) throw new Error(`Не найдены файлы для экспорта: ${missing.map((asset) => asset.name).join(', ')}.`);
}

function assertCompleteAssetImport(assets: MapAsset[], entries: ZipEntry[], sourcePaths: Record<string, string>): void {
  const paths = new Set(entries.map((entry) => entry.path));
  const missing = assets.filter((asset) => asset.storage === 'indexeddb' && !paths.has(sourcePaths[asset.id] ?? assetResourcePath(asset)));
  if (missing.length) throw new Error(`В архиве отсутствуют файлы: ${missing.map((asset) => asset.name).join(', ')}.`);
}

function assetsById(assets: MapAsset[]): Record<string, MapAsset> {
  return Object.fromEntries(assets.map((asset) => [asset.id, asset]));
}

function gameDocumentFromZipEntries(entries: ZipEntry[]): GameDocument | null {
  const manifest = parseJsonEntry(entries, 'manifest.json');
  const document = {
    manifest,
    files: {
      'manifest.json': manifest,
      'data/game.json': parseJsonEntry(entries, 'data/game.json') ?? parseJsonEntry(entries, 'data/game.json'),
      'data/characters.json': parseJsonEntry(entries, 'data/characters.json'),
      'data/encounter.json': parseJsonEntry(entries, 'data/encounter.json'),
      'data/roll-log.json': parseJsonEntry(entries, 'data/roll-log.json'),
      'data/feed.json': parseJsonEntry(entries, 'data/feed.json'),
      'data/ui.json': parseJsonEntry(entries, 'data/ui.json'),
      'data/scene-table.json': parseJsonEntry(entries, 'data/scene-table.json'),
      'content/custom-ancestries.json': parseJsonEntry(entries, 'content/custom-ancestries.json') ?? [],
      'content/custom-communities.json': parseJsonEntry(entries, 'content/custom-communities.json') ?? [],
      'content/custom-subclasses.json': parseJsonEntry(entries, 'content/custom-subclasses.json') ?? [],
      'content/custom-domain-cards.json': parseJsonEntry(entries, 'content/custom-domain-cards.json') ?? [],
      'content/custom-card-domains.json': parseJsonEntry(entries, 'content/custom-card-domains.json') ?? [],
      'content/custom-adversaries.json': parseJsonEntry(entries, 'content/custom-adversaries.json') ?? [],
      'content/custom-environments.json': parseJsonEntry(entries, 'content/custom-environments.json') ?? [],
      'content/custom-classes.json': parseJsonEntry(entries, 'content/custom-classes.json') ?? [],
      'content/custom-equipment.json': parseJsonEntry(entries, 'content/custom-equipment.json') ?? [],
      'content/custom-beastforms.json': parseJsonEntry(entries, 'content/custom-beastforms.json') ?? [],
      'resources/assets.json': parseJsonEntry(entries, 'resources/assets.json') ?? []
    }
  };
  return isGameDocument(document) ? document : null;
}

function checkedWorld(entries: ZipEntry[]): WorldArchiveDocument | null {
  const document = worldDocumentFromZipEntries(entries);
  if (document) {
    const paths = new Set(entries.filter(e => e.bytes.byteLength).map(e => e.path));
    const missing = Object.values(document.world.shared.assets)
      .filter(a => a.storage === 'indexeddb' && !paths.has(assetResourcePath(a)));
    if (missing.length) {
      const issues = sceneResourceIssues(document.world, new Set(missing.map(a => a.id)));
      throw new Error(issues.join(' ') || 'В архиве отсутствуют файлы: ' + missing.map(a => a.name).join(', '));
    }
  }
  return document;
}

function worldDocumentFromZipEntries(entries: ZipEntry[]): WorldArchiveDocument | null {
  const manifest = parseJsonEntry(entries, 'manifest.json');
  const world = parseJsonEntry(entries, 'data/world.json');
  if (!isRecord(manifest)) return null;
  const document = {
    kind: manifest.kind,
    version: manifest.version,
    exportedAt: manifest.exportedAt,
    world
  };
  return isWorldArchiveDocument(document) ? document : null;
}

function parseJsonEntry(entries: ZipEntry[], path: string): unknown {
  const text = zipTextEntry(entries, path);
  if (text === null) {
    return null;
  }
  return JSON.parse(text) as unknown;
}

function looksLikeJson(text: string): boolean {
  const first = text.trimStart()[0];
  return first === '{' || first === '[';
}

function looksLikeJsonFile(file: Blob): boolean {
  const name = 'name' in file && typeof file.name === 'string' ? file.name.toLowerCase() : '';
  return file.type === 'application/json' || name.endsWith('.json');
}

function bytesToBlobPart(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = window.URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.URL.revokeObjectURL(url);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object');
}

function previewPersistedState(state: PersistedState): GameImportPreview {
  const sceneTable = 'sceneTable' in state ? state.sceneTable : null;
  const scenes = sceneTable && 'scenes' in sceneTable ? Object.keys(sceneTable.scenes ?? {}).length : 0;
  return {
    ok: true,
    message: 'Файл распознан. Проверьте содержимое перед применением.',
    schemaVersion: state.schemaVersion,
    gameName: state.game.name || 'Без названия',
    counts: {
      characters: state.characters.order.length,
      scenes,
      adversaries: state.encounter.order.length,
      rollLog: state.rollLog.length,
      handouts: state.game.handouts?.length ?? 0
    }
  };
}

function emptyPreview(message: string, schemaVersion: number | null): GameImportPreview {
  return {
    ok: false,
    message,
    schemaVersion,
    gameName: '',
    counts: {
      characters: 0,
      scenes: 0,
      adversaries: 0,
      rollLog: 0,
      handouts: 0
    }
  };
}

/** Observe the coarse operation, including recoverable validation failures, without retaining payloads. */
async function observeImportResult<T extends { ok: boolean }>(operation: 'validate' | 'apply', action: () => Promise<T>): Promise<T> {
  const startedAt = Date.now();
  recordTechnicalEvent({ area: 'import', operation, phase: 'running' });
  try {
    const result = await action();
    recordTechnicalEvent({ area: 'import', operation, phase: result.ok ? 'succeeded' : 'failed', durationMs: Math.max(0, Date.now() - startedAt) });
    return result;
  } catch (error) {
    recordTechnicalEvent({ area: 'import', operation, phase: 'failed', durationMs: Math.max(0, Date.now() - startedAt) });
    throw error;
  }
}
