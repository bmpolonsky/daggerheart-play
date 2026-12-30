import { recordTechnicalEvent } from '../core/observability/technicalJournal';
import { browserRecoveryJournal, recoveryGameId, type RecoveryJournal, type RecoveryDraft } from '../core/persistence/recoveryJournal';
import {
  createGameDocumentStore,
  storedGameDocument,
  GameDocumentConflictError,
  type GameDocumentStore,
  type CheckImportedAssets,
  type StoredGameSummary,
  type StoredWorldSummary,
  type StoredWorld,
  type WorldArchiveDocument,
  worldAssetUsageCounts
} from '../core/persistence/gameDocumentStore';
import { applyBrowserCustomContent, loadBrowserCustomContent, readBrowserCustomContent, subscribeCustomContentChanges } from '../core/persistence/browserProjectContent';
import { routeFromLocation } from '../app/routing';
import { forkGameDocument, createGameDocument, emptyCustomContent, isGameDocument, gameDocumentCustomContent, gameDocumentToPersistedState } from '../domain/game/gameDocument';
import type { GameDocument } from '../domain/game/gameDocument';
import { createGameState, createEncounterState, createSceneTableState, createUiState } from '../domain/rules/factories';
import { gameStore, sceneTableStore, resetAllStores, subscribeToSyncedGameStores } from '../stores/gameStores';
import { CURRENT_PERSISTED_STATE_VERSION, migratePersistedState } from '../domain/migrations/persistedState';
import { hydratePersistedState, isPersistedState, snapshotPersistedState } from '../stores/persistedState';
import type { PersistedState } from '../domain/rules/types';
import type { AssetService } from './AssetService';
import { Store } from '../core/store/Store';
import { readActiveSession, readWorkspaceRole } from './p2p/P2PSessionPersistence';
import { reportOperationalError } from '../core/observability/sentry';
import { toastService } from './ToastService';
import { contentAccessForGame } from '../domain/content/access';
import { unsavedGameContentSignature } from '../domain/game/unsavedGameContent';

// Dexie preserves the underlying DOMException name. Never copy database or world details.
function persistenceErrorCode(error: unknown) {
  if (error instanceof GameDocumentConflictError) return 'storage_conflict';
  switch ((error as { name?: unknown } | null)?.name) {
    case 'QuotaExceededError': return 'quota_exceeded';
    case 'AbortError':
    case 'TransactionInactiveError': return 'storage_aborted';
    case 'InvalidStateError':
    case 'DatabaseClosedError':
    case 'SecurityError':
    case 'MissingAPIError': return 'storage_unavailable';
    case 'DataError':
    case 'DataCloneError': return 'invalid_data';
    default: return 'operation_failed';
  }
}

const LOCAL_STORAGE_SNAPSHOT_KEYS = ['daggerheart-play:v3:game:local'];
const AUTO_PERSIST_DELAY_MS = 500;
const PERSISTENCE_LOCK_NAME = 'daggerheart-play:game-document';

export class PersistenceService {
  private storedGamesStore = new Store<StoredGameSummary[]>([]);
  readonly storedGames$ = this.storedGamesStore.toStream();
  private storedWorldsStore = new Store<StoredWorldSummary[]>([]);
  readonly storedWorlds$ = this.storedWorldsStore.toStream();

  private recoveryDraftsStore = new Store<RecoveryDraft[]>([]);
  readonly recoveryDrafts$ = this.recoveryDraftsStore.toStream();
  private saveError = new Store('');
  readonly saveError$ = this.saveError.toStream();
  private blockedRead = new Store(false);
  readonly blockedRead$ = this.blockedRead.toStream();
  private recoveryOperations = new Map<string, Promise<boolean>>();
  private started = false;
  private remotePlayer = false;

  private unsubscribeCallbacks: Array<() => void> = [];
  private unsubscribeDocumentChanges: (() => void) | null = null;
  private documentStore: GameDocumentStore | null;
  private readyPromise: Promise<void> = Promise.resolve();
  private isApplyingStoredDocument = false;
  private maintainingWorldAssets = false;
  private assetMaintenanceDone?: Promise<void>;
  private lastDocumentSignature: string | null = null;
  private lastSavedContentSignature: string | null = null;
  private lastObservedContentSignature: string | null = null;
  private inFlightContentSignature: string | null = null;
  private ownPersistSignatures = new Set<string>();
  private persistTimer: number | undefined;
  private queuedPersistSnapshot: { state: ReturnType<typeof snapshotPersistedState>; revision: number } | null = null;
  private persistQueuePromise: Promise<void> | null = null;
  private changeRevision = 0;
  private persistedRevision = 0;
  private hydrationError: Error | null = null;
  private persistError: Error | null = null;
  private errorToastId: string | null = null;
  private guardPendingPersist = (event: BeforeUnloadEvent) => {
    const unsaved = this.hasUnsavedChanges();
    this.flushScheduledPersist();
    // Browsers do not await an async beforeunload/pagehide listener. A cancelled
    // navigation leaves the live document and its queued save intact.
    if (!unsaved) return;
    event.preventDefault();
    event.returnValue = '';
  };

  constructor(documentStore: GameDocumentStore | null = createGameDocumentStore(), private assetService?: AssetService, private recovery: RecoveryJournal | null = browserRecoveryJournal()) {
    this.documentStore = documentStore;
  }

  get isPlayerWorkspace(): boolean { return this.remotePlayer; }

  async waitForAssetMaintenance() { await this.assetMaintenanceDone; }

  /** A maintenance pass never flushes or races ordinary in-flight edits. */
  get idleForAssetMaintenance(): boolean {
    return this.started && !this.remotePlayer && !this.hydrationError && !this.persistError &&
      (!this.isApplyingStoredDocument || this.maintainingWorldAssets) &&
      this.persistTimer === undefined && !this.persistQueuePromise && !this.queuedPersistSnapshot && !this.hasUnsavedChanges();
  }

  /** Complete pending GM edits before any player stores are reset or hydrated.
   * Only a fresh local boot can own the document again, even after disconnect. */
  async enterPlayerWorkspace(): Promise<void> {
    if (this.remotePlayer) return;
    await this.whenReady();
    await this.flushPersistNow();
    this.stop();
    this.detachLocalWorld();
  }

  private detachLocalWorld(): void {
    this.remotePlayer = true;
    this.documentStore = null;
    this.recoveryDraftsStore.set([]);
    this.storedGamesStore.set([]);
    this.storedWorldsStore.set([]);
  }

  start(): void {
    if (this.started || typeof window === 'undefined') {
      return;
    }
    this.started = true;
    if (this.remotePlayer || bootsIntoPlayerWorkspace()) {
      this.detachLocalWorld();
      return;
    }
    this.clearLocalStorageSnapshots();
    this.readyPromise = this.hydrateFromIndexedDb().then(() => {
      if (!this.hydrationError) {
        this.subscribeDocumentChanges();
        void this.refreshStoredWorlds().catch(error => this.setPersistError(error));
      }
      this.unsubscribeCallbacks = [
        ...subscribeToSyncedGameStores(() => this.schedulePersist()),
        subscribeCustomContentChanges('all', () => this.schedulePersist())
      ];
      window.addEventListener('pagehide', this.flushScheduledPersistOnHide);
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.flushWhenHidden);
      window.addEventListener('beforeunload', this.guardPendingPersist);
    });
  }

  stop(): void {
    for (const unsubscribe of this.unsubscribeCallbacks) {
      unsubscribe();
    }
    this.unsubscribeCallbacks = [];
    this.unsubscribeDocumentChanges?.();
    this.unsubscribeDocumentChanges = null;
    if (typeof window !== 'undefined') {
      this.flushScheduledPersist();
      window.removeEventListener('pagehide', this.flushScheduledPersistOnHide);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.flushWhenHidden);
      window.removeEventListener('beforeunload', this.guardPendingPersist);
    }
    this.started = false;
  }

  whenReady(): Promise<void> {
    return this.readyPromise;
  }

  async rawLibraryRecoveryJson(): Promise<string> {
    if (!this.hydrationError || this.remotePlayer || !this.documentStore?.readRawLibrary)
      throw new Error('Исходная библиотека недоступна.');
    const value = await this.documentStore.readRawLibrary();
    if (value == null) throw new Error('Исходная запись недоступна. Не очищайте данные браузера.');
    return JSON.stringify(value, null, 2);
  }

  hasUnsavedChanges(): boolean {
    if (this.remotePlayer || this.changeRevision <= this.persistedRevision) return false;
    // A no-op store emission is not an unsaved edit. Do this comparison only
    // at the navigation boundary, rather than serializing on every drag frame.
    const customContent = readBrowserCustomContent();
    const current = unsavedGameContentSignature(createGameDocument(snapshotPersistedState(), customContent));
    if (current !== this.lastObservedContentSignature) return true;
    // Returning to an old baseline is not clean while an intermediate write
    // can still commit. It is clean only once stored content matches again.
    if (this.inFlightContentSignature && this.inFlightContentSignature !== current) return true;
    return Boolean(this.queuedPersistSnapshot && unsavedGameContentSignature(
      createGameDocument(this.queuedPersistSnapshot.state, customContent)
    ) !== current);
  }

  private flushWhenHidden = () => { if (document.hidden) this.flushScheduledPersist(); };
  private flushScheduledPersistOnHide = () => this.flushScheduledPersist();

  // A pristine GM table has no IndexedDB record yet. Anchor its generated ID
  // before opening the first draft, without marking a hero or a world edit.
  async ensureGameForDraft(): Promise<boolean> {
    await this.whenReady();
    if (this.hydrationError || this.remotePlayer || !this.documentStore) return false;
    if (this.lastDocumentSignature !== stableJsonSignature(null)) return Boolean(this.lastDocumentSignature);
    if (!this.persistQueuePromise) this.persistNow();
    try { await this.flushPersistNow(); } catch { return false; }
    return !this.persistError && this.lastDocumentSignature !== stableJsonSignature(null);
  }

  persistNow(): void {
    if (this.hydrationError) return;
    if (typeof window === 'undefined') {
      return;
    }
    if (this.remotePlayer) {
      return;
    }
    const snapshot = snapshotPersistedState();
    if (!this.started) this.changeRevision += 1;
    void this.queuePersist(snapshot);
  }

  resetEverything(): void {
    if (this.hydrationError) return;
    if (this.remotePlayer) return;
    this.isApplyingStoredDocument = true;
    try { resetAllStores(); } finally { this.isApplyingStoredDocument = false; }
    if (typeof window !== 'undefined') window.clearTimeout(this.persistTimer);
    this.persistTimer = undefined;
    this.queuedPersistSnapshot = null;
    this.persistedRevision = this.changeRevision;
    this.clearPersistError();
    if (typeof window !== 'undefined') {
      this.clearLocalStorageSnapshots();
    }
    void this.deleteGameDocument();
  }

  async listStoredGames(): Promise<StoredGameSummary[]> {
    return this.documentStore?.list() ?? [];
  }

  async refreshStoredGames(): Promise<StoredGameSummary[]> {
    const games = await this.listStoredGames();
    if (!this.remotePlayer) this.storedGamesStore.set(games);
    return games;
  }

  async listStoredWorlds(): Promise<StoredWorldSummary[]> {
    return this.documentStore?.listWorlds() ?? [];
  }

  /** Establish the first local world's stable ID before storing world-scoped data. */
  async ensureActiveWorldId(): Promise<string> {
    await this.whenReady();
    let worlds = await this.refreshStoredWorlds();
    if (!worlds.length) {
      this.persistNow();
      await this.flushPersistNow();
      worlds = await this.refreshStoredWorlds();
    }
    const active = worlds.find(world => world.active);
    if (!active) throw new Error('Нет активного мира.');
    return active.id;
  }

  async refreshStoredWorlds(): Promise<StoredWorldSummary[]> {
    const worlds = await this.listStoredWorlds();
    if (!this.remotePlayer) this.storedWorldsStore.set(worlds);
    return worlds;
  }

  async createStoredGame(): Promise<string | null> {
    if (!this.documentStore) {
      return null;
    }
    await this.flushPersistNow();
    await loadBrowserCustomContent();
    const document = this.createEmptyGameDocument(false);
    const id = await this.documentStore.create(document);
    this.applyStoredDocument(document);
    this.lastDocumentSignature = stableJsonSignature(document);
    return id;
  }

  async createStoredWorld(name?: string): Promise<string | null> {
    if (!this.documentStore) return null;
    await this.flushPersistNow();
    const document = this.createEmptyGameDocument(true);
    const id = await this.documentStore.createWorld(document, name);
    this.applyStoredDocument(document);
    applyBrowserCustomContent(gameDocumentCustomContent(document));
    this.lastDocumentSignature = stableJsonSignature(document);
    await this.refreshStoredWorlds();
    await this.refreshStoredGames();
    return id;
  }

  async switchStoredGame(id: string): Promise<boolean> {
    if (!this.documentStore) {
      return false;
    }
    await this.flushPersistNow();
    const document = await this.documentStore.setActive(id);
    if (!document) {
      return false;
    }
    const gameDocument = storedDocumentToGameDocument(document);
    if (!gameDocument) return false;
    this.applyStoredDocument(gameDocument);
    applyBrowserCustomContent(gameDocumentCustomContent(gameDocument));
    return true;
  }

  async switchStoredWorld(id: string): Promise<boolean> {
    if (!this.documentStore) return false;
    await this.flushPersistNow();
    const document = await this.documentStore.setActiveWorld(id);
    if (!document) return false;
    const gameDocument = storedDocumentToGameDocument(document);
    if (!gameDocument) return false;
    this.applyStoredDocument(gameDocument);
    applyBrowserCustomContent(gameDocumentCustomContent(gameDocument));
    await this.refreshStoredWorlds();
    await this.refreshStoredGames();
    return true;
  }

  async renameStoredGame(target: StoredGameSummary, name: string): Promise<boolean> {
    const next = name.trim();
    if (!this.documentStore || !next || this.remotePlayer) return false;
    await this.whenReady();
    if (!target.active) {
      return this.documentStore.renameInactiveGame(target.worldId, target.id, next);
    }
    const current = (await this.documentStore.list()).find(game => game.active);
    if (current?.id !== target.id || current.worldId !== target.worldId) return false;
    gameStore.update(game => ({ ...game, name: next, updatedAt: new Date().toISOString() }));
    await this.flushPersistNow();
    return true;
  }

  async renameStoredWorld(id: string, name: string): Promise<boolean> {
    const renamed = await this.documentStore?.renameWorld(id, name) ?? false;
    if (renamed) await this.refreshStoredWorlds();
    return renamed;
  }

  async importGameDocument(document: GameDocument, options: { asNewGame?: boolean } = {}, checkAssets?: CheckImportedAssets): Promise<void> {
    await this.flushPersistNow();
    if (!this.documentStore || typeof window === 'undefined' || this.remotePlayer) {
      applyBrowserCustomContent(gameDocumentCustomContent(document));
      this.applyStoredDocument(document);
      return;
    }

    this.isApplyingStoredDocument = true;
    try {
      if (options.asNewGame) await this.documentStore.create(document, checkAssets);
      else await this.documentStore.save(document, undefined, checkAssets);
      const storedDocument = storedDocumentToGameDocument(await this.documentStore.load());
      const appliedDocument = storedDocument ?? document;
      applyBrowserCustomContent(gameDocumentCustomContent(appliedDocument));
      this.applyStoredDocument(appliedDocument);
      void this.refreshStoredGames();
    } finally {
      this.isApplyingStoredDocument = false;
    }
  }

  async importGameAsWorldDocument(document: GameDocument, checkAssets?: CheckImportedAssets): Promise<void> {
    await this.flushPersistNow();
    if (!this.documentStore || typeof window === 'undefined' || this.remotePlayer) {
      await this.importGameDocument(document);
      return;
    }
    this.isApplyingStoredDocument = true;
    try {
      await this.documentStore.createWorld(document, document.manifest.name, checkAssets);
      applyBrowserCustomContent(gameDocumentCustomContent(document));
      this.applyStoredDocument(document);
      await this.refreshStoredWorlds();
      await this.refreshStoredGames();
    } finally {
      this.isApplyingStoredDocument = false;
    }
  }

  async readCommittedWorld(id: string): Promise<WorldArchiveDocument | null> {
    return this.documentStore?.exportWorld(id) ?? null;
  }

  async exportWorldDocument(id?: string): Promise<WorldArchiveDocument | null> {
    await this.flushPersistNow();
    return this.documentStore?.exportWorld(id) ?? null;
  }

  async saveSketch(png: Blob, gameId: string) {
    const activeId = () => this.storedWorldsStore.get().find(world => world.active)?.id;
    const worldId = activeId();
    const isCurrent = () => !!worldId && activeId() === worldId && gameStore.get().id === gameId;
    if (!this.assetService || this.remotePlayer || !isCurrent()) throw new Error('Текущий мир недоступен.');
    const asset = await this.assetService.saveSketch(png, isCurrent);
    // Wait for the shared catalog as well as the bytes before reporting success.
    await this.flushPersistNow();
    if (!isCurrent()) throw new Error('Мир изменился.');
    return asset;
  }

  async getWorldAssetUsageCounts(): Promise<Record<string, number>> {
    await this.flushPersistNow();
    const worlds = await this.listStoredWorlds();
    const active = worlds.find((world) => world.active);
    if (!active) throw new Error('Текущий мир недоступен.');
    const document = await this.exportWorldDocument(active.id);
    if (!document) throw new Error('Не удалось проверить файлы мира.');
    return worldAssetUsageCounts(document.world);
  }

  async deleteUnusedWorldAsset(assetId: string, selected?: PersistedState['sceneTable']['assets'][string]): Promise<boolean> {
    if (!this.assetService || this.remotePlayer) return false;
    await this.flushPersistNow();
    const document = await this.documentStore?.exportWorld();
    if (!document || worldAssetUsageCounts(document.world)[assetId]) return false;
    const game = document.world.games[document.world.activeGameId ?? ''];
    const before = sceneTableStore.get();
    const asset = before.assets[assetId];
    if (!asset || (selected && selected !== asset) || !document.world.shared.assets[assetId] || game?.state.game.id !== gameStore.get().id || this.hasUnsavedChanges()) return false;
    // Detach from this catalog first. The normal optimistic save checks the
    // selected world/game and committed content before allowing a write.
    const assets = { ...before.assets };
    delete assets[assetId];
    sceneTableStore.set({ ...before, assets });
    try {
      await this.flushPersistNow();
    } catch (error) {
      if (gameStore.get().id === game.state.game.id && !sceneTableStore.get().assets[assetId]) {
        sceneTableStore.update(state => ({ ...state, assets: { ...state.assets, [assetId]: asset } }));
      }
      throw error;
    }
    if (asset.storage === 'indexeddb') await this.assetService.collectUnused([assetId]);
    return true;
  }

  async replaceWorldAssets(expected: StoredWorld, replacement: StoredWorld, checkAssets: CheckImportedAssets): Promise<void> {
    if (this.remotePlayer || !this.documentStore?.replaceWorldAssets || this.maintainingWorldAssets) throw Error('Обслуживание мира недоступно.');
    await this.flushPersistNow();
    if (this.hasUnsavedChanges() || expected.activeGameId !== gameStore.get().id) throw new GameDocumentConflictError();
    const store = this.documentStore;
    const liveSignature = () => unsavedGameContentSignature(createGameDocument(snapshotPersistedState(), readBrowserCustomContent()));
    const frozenSignature = liveSignature();
    // schedulePersist intentionally ignores events during hydration, so a
    // direct content comparison is also necessary during this brief freeze.
    const checkLive = () => {
      if (expected.activeGameId !== gameStore.get().id || liveSignature() !== frozenSignature)
        throw new GameDocumentConflictError();
    };
    this.maintainingWorldAssets = this.isApplyingStoredDocument = true;
    let complete!: () => void;
    this.assetMaintenanceDone = new Promise(resolve => { complete = resolve; });
    let committed = false;
    let hydrated = false;
    try {
      // Lock order follows ordinary persistence: asset lock (caller) ->
      // persistence lock -> world library lock. No stale queued write can run
      // while the whole world is atomically replaced and rehydrated.
      await withPersistenceLock(async () => {
        await store.replaceWorldAssets!(expected, replacement, async () => {
          checkLive();
          await checkAssets();
          checkLive();
        });
        committed = true;
        const stored = storedDocumentToGameDocument(await store.load());
        if (!stored) throw Error('Изменения записаны, но не удалось обновить мир. Перезагрузите страницу.');
        // A background mutation could arrive even during the final IDB
        // write/read. Keep such a draft in memory instead of overwriting it.
        if (liveSignature() !== frozenSignature) throw Error('Мир обновлён в хранилище, но в этой вкладке появились новые изменения. Скачайте текущую игру перед перезагрузкой.');
        applyBrowserCustomContent(gameDocumentCustomContent(stored));
        this.applyStoredDocument(stored);
        this.queuedPersistSnapshot = null;
        this.persistedRevision = this.changeRevision;
        hydrated = true;
      });
      await this.refreshStoredWorlds();
      await this.refreshStoredGames();
    } catch (error) {
      if (committed && !hydrated) {
        // Never autosave the pre-maintenance in-memory world after a committed
        // replacement if reading the new document fails.
        this.hydrationError = error instanceof Error ? error : Error('Изменения записаны, но не удалось обновить мир. Перезагрузите страницу.');
        this.setPersistError(this.hydrationError);
      }
      throw error;
    } finally {
      this.maintainingWorldAssets = this.isApplyingStoredDocument = false;
      if (!committed && liveSignature() !== frozenSignature) this.schedulePersist();
      complete();
      this.assetMaintenanceDone = undefined;
    }
  }

  async importWorldDocument(document: WorldArchiveDocument, checkAssets?: CheckImportedAssets): Promise<void> {
    await this.flushPersistNow();
    if (!this.documentStore || typeof window === 'undefined' || this.remotePlayer) {
      const activeGameId = document.world.activeGameId;
      const game = activeGameId ? document.world.games[activeGameId] : null;
      if (game) {
        const imported = createGameDocument({
          schemaVersion: CURRENT_PERSISTED_STATE_VERSION,
          ...game.state,
          sceneTable: { ...game.state.sceneTable, assets: document.world.shared.assets }
        }, document.world.shared.customContent);
        applyBrowserCustomContent(document.world.shared.customContent);
        this.applyStoredDocument(imported);
      }
      return;
    }
    this.isApplyingStoredDocument = true;
    try {
      await this.documentStore.importWorld(document, checkAssets);
      const stored = storedDocumentToGameDocument(await this.documentStore.load());
      if (!stored) throw new Error('Imported world has no active game.');
      applyBrowserCustomContent(gameDocumentCustomContent(stored));
      this.applyStoredDocument(stored);
      await this.refreshStoredWorlds();
      await this.refreshStoredGames();
    } finally {
      this.isApplyingStoredDocument = false;
    }
  }

  async removeStoredGame(id: string): Promise<boolean> {
    if (!this.documentStore) {
      return false;
    }
    await this.flushPersistNow();
    const wasActive = (await this.documentStore.list()).some((game) => game.id === id && game.active);
    const replacement = wasActive ? this.createEmptyGameDocument(false) : undefined;
    const nextDocument = await this.documentStore.remove(id, replacement);
    if (wasActive) {
      if (nextDocument) {
        this.applyStoredDocument(nextDocument);
      } else {
        const document = replacement ?? this.createEmptyGameDocument(false);
        await this.documentStore.create(document);
        this.applyStoredDocument(document);
      }
      if (nextDocument) {
        const gameDocument = storedDocumentToGameDocument(nextDocument);
        if (gameDocument) applyBrowserCustomContent(gameDocumentCustomContent(gameDocument));
      }
    }
    return true;
  }

  async removeStoredWorld(id: string): Promise<boolean> {
    if (!this.documentStore) return false;
    await this.flushPersistNow();
    const worlds = await this.documentStore.listWorlds();
    const removedWorld = await this.documentStore.exportWorld(id);
    const wasActive = worlds.some((world) => world.id === id && world.active);
    const replacement = worlds.length === 1 ? this.createEmptyGameDocument(true) : undefined;
    const next = await this.documentStore.removeWorld(id, replacement);
    if (wasActive && next) {
      const document = storedDocumentToGameDocument(next);
      if (document) {
        this.applyStoredDocument(document);
        applyBrowserCustomContent(gameDocumentCustomContent(document));
      }
    }
    const candidates = Object.values(removedWorld?.world.shared.assets ?? {})
      .filter(asset => asset.storage === 'indexeddb').map(asset => asset.id);
    await this.assetService?.collectUnused(candidates);
    await this.refreshStoredWorlds();
    await this.refreshStoredGames();
    return true;
  }

  async getStoredGameSummary(): Promise<{ exists: boolean; name: string; updatedAt: string | null }> {
    if (!this.documentStore) {
      return { exists: false, name: '', updatedAt: null };
    }
    try {
      const games = await this.documentStore.list();
      const active = games.find((game) => game.active) ?? null;
      if (!active) {
        return { exists: false, name: '', updatedAt: null };
      }
      return {
        exists: true,
        name: active.name,
        updatedAt: active.updatedAt
      };
    } catch {
      return { exists: false, name: '', updatedAt: null };
    }
  }

  async refreshRecoveryDrafts(): Promise<void> {
    if (this.remotePlayer) { this.recoveryDraftsStore.set([]); return; }
    try {
      const drafts = await this.recovery?.pending() ?? [];
      if (!drafts.length) { this.recoveryDraftsStore.set([]); return; }
      const matches = await this.savedRecoveryDrafts(drafts);
      if (this.remotePlayer) return;
      // Older clients can still own or update their records. Never delete one.
      const pending = drafts.filter(draft => !matches.has(draft));
      this.recoveryDraftsStore.set(pending);
    }
    catch { /* IndexedDB remains authoritative if recovery storage is blocked. */ }
  }

  restoreRecoveryDraft(id: string): Promise<boolean> {
    const active = this.recoveryOperations.get(id);
    if (active) return active;
    const operation = this.performRecovery(id).finally(() => this.recoveryOperations.delete(id));
    this.recoveryOperations.set(id, operation);
    return operation;
  }

  private async savedRecoveryDrafts(drafts: RecoveryDraft[]): Promise<Map<RecoveryDraft, string | null>> {
    const matches = new Map<RecoveryDraft, string | null>();
    if (!this.documentStore) return matches;
    const sources = new Set(drafts.map(draft => draft.document.files['data/game.json'].id));
    const recovered = new Map<string, string>();
    const saved = new Map<string, string | null>();
    for (const world of await this.documentStore.listWorlds()) {
      const archive = await this.documentStore.exportWorld(world.id);
      if (!archive) continue;
      for (const game of Object.values(archive.world.games)) {
        const id = game.state.game.id;
        recovered.set(id, world.name);
        if (!sources.has(id)) continue;
        // A draft has no world key. Imported copies can share a game id.
        // If those records disagree, keep the draft even if one matches.
        const signature = recoverySignature(storedGameDocument(archive.world, game));
        saved.set(id, saved.has(id) && saved.get(id) !== signature ? null : signature);
      }
    }
    for (const draft of drafts) {
      const fork = recovered.get(recoveryGameId(draft));
      if (fork) matches.set(draft, fork);
      else if (saved.get(draft.document.files['data/game.json'].id) === recoverySignature(draft.document)) {
        matches.set(draft, null);
      }
    }
    return matches;
  }

  private async performRecovery(id: string): Promise<boolean> {
    if (!this.documentStore || this.remotePlayer) return false;
    await this.flushPersistNow();
    // The same existing origin-wide lock as normal saves serializes recovery
    // requests from independent tabs. Recheck after waiting, never before it.
    return withPersistenceLockResult(async () => {
      const draft = await this.recovery?.inactive(id);
      if (!draft) { await this.refreshRecoveryDrafts(); return false; }
      const restoredId = recoveryGameId(draft);
      const existing = (await this.savedRecoveryDrafts([draft])).get(draft);
      if (existing !== undefined) {
        this.recoveryDraftsStore.update(drafts => drafts.filter(item => item.id !== id));
        await this.refreshRecoveryDrafts();
        toastService.show(existing ? `Эта копия уже восстановлена в отдельном мире «${existing}».` : 'Эти изменения уже сохранены.', 'info', 8000);
        return true;
      }
      const suffix = ` — восстановленная копия (${new Date(draft.updatedAt).toLocaleString('ru-RU')})`;
      const document = forkGameDocument(draft.document, suffix);
      document.files['data/game.json'].id = restoredId;
      const names = new Set(await this.documentStore!.listWorlds().then(worlds => worlds.map(world => world.name)));
      const baseName = document.manifest.name;
      let number = 2;
      while (names.has(document.manifest.name)) {
        document.manifest.name = `${baseName} (${number++})`;
        document.files['manifest.json'].name = document.manifest.name;
        document.files['data/game.json'].name = document.manifest.name;
      }
      await this.documentStore!.createWorld(document, document.manifest.name);
      this.isApplyingStoredDocument = true;
      try {
        applyBrowserCustomContent(gameDocumentCustomContent(document));
        this.applyStoredDocument(document);
      } finally { this.isApplyingStoredDocument = false; }
      this.recoveryDraftsStore.update(drafts => drafts.filter(item => item.id !== id));
      await this.refreshRecoveryDrafts();
      await this.refreshStoredWorlds();
      await this.refreshStoredGames();
      toastService.show(`Восстановлен отдельный мир «${document.manifest.name}». Исходный мир сохранён.`, 'success', 8000);
      return true;
    });
  }

  private schedulePersist(): void {
    if (this.isApplyingStoredDocument) {
      return;
    }
    if (typeof window === 'undefined') {
      return;
    }
    if (this.remotePlayer) {
      return;
    }
    this.changeRevision += 1;
    // Bound the wait even during continuous input. Only the newest state is queued.
    if (this.persistTimer !== undefined) return;
    this.persistTimer = window.setTimeout(() => {
      this.persistTimer = undefined;
      this.persistNow();
    }, AUTO_PERSIST_DELAY_MS);
  }

  async flushPersistNow(): Promise<void> {
    if (this.hydrationError) throw this.hydrationError;
    if (typeof window === 'undefined') {
      return;
    }
    this.flushScheduledPersist();
    if (!this.persistQueuePromise && this.hasUnsavedChanges()) this.persistNow();
    do {
      await this.persistQueuePromise;
      this.flushScheduledPersist();
    } while (this.persistQueuePromise || this.queuedPersistSnapshot);
    // Internal world/game transitions must not proceed after a failed save.
    if (this.persistError && this.hasUnsavedChanges()) throw this.persistError;
  }

  private flushScheduledPersist(): void {
    if (this.persistTimer === undefined) return;
    window.clearTimeout(this.persistTimer);
    this.persistTimer = undefined;
    this.persistNow();
  }

  private async hydrateFromIndexedDb(): Promise<boolean> {
    if (!this.documentStore) {
      recordTechnicalEvent({ area: 'persistence', operation: 'read', phase: 'failed', errorCode: 'storage_unavailable' });
      return false;
    }
    const startedAt = Date.now();
    recordTechnicalEvent({ area: 'persistence', operation: 'read', phase: 'running' });
    try {
      const state = await this.documentStore.load();
      const document = state ? storedDocumentToGameDocument(state) : null;
      if (!document) {
        await loadBrowserCustomContent();
        this.lastDocumentSignature = stableJsonSignature(null);
        this.setSavedContentBaseline(createGameDocument(snapshotPersistedState(), readBrowserCustomContent()));
        recordTechnicalEvent({ area: 'persistence', operation: 'read', phase: 'succeeded', durationMs: Math.max(0, Date.now() - startedAt) });
        return false;
      }
      this.lastDocumentSignature = stableJsonSignature(document);
      this.applyStoredDocument(document);
      await this.assetService?.normalizeEmbeddedSceneAssets();
      applyBrowserCustomContent(gameDocumentCustomContent(document));
      this.persistNow();
      recordTechnicalEvent({ area: 'persistence', operation: 'read', phase: 'succeeded', durationMs: Math.max(0, Date.now() - startedAt) });
      return true;
    } catch (error) {
      recordTechnicalEvent({ area: 'persistence', operation: 'read', phase: 'failed', errorCode: persistenceErrorCode(error), durationMs: Math.max(0, Date.now() - startedAt) });
      reportOperationalError(error, { area: 'persistence', operation: 'hydrate-indexed-db' });
      // Never autosave an uninitialized workspace over an unreadable world.
      this.hydrationError = new Error('Не удалось прочитать миры. Запись отключена.');
      this.blockedRead.set(true);
      this.setPersistError(this.hydrationError);
      console.warn('Failed to hydrate Daggerheart state from IndexedDB.', error);
      return false;
    }
  }

  private async persistGameDocument(snapshot: ReturnType<typeof snapshotPersistedState>, revision: number): Promise<void> {
    const startedAt = Date.now();
    recordTechnicalEvent({ area: 'persistence', operation: 'write', phase: 'running' });
    if (!this.documentStore) {
      recordTechnicalEvent({ area: 'persistence', operation: 'write', phase: 'failed', errorCode: 'storage_unavailable', durationMs: Math.max(0, Date.now() - startedAt) });
      this.setPersistError(new Error('Не удалось сохранить изменения: локальное хранилище недоступно. Оставьте вкладку открытой.'));
      return;
    }
    let committed = false;
    let preflightConflict = false;
    const baseSignature = this.lastDocumentSignature;
    const baseContentSignature = this.lastSavedContentSignature;
    try {
      await loadBrowserCustomContent();
      const document = createGameDocument(snapshot, readBrowserCustomContent());
      const signature = stableJsonSignature(document);
      await withPersistenceLock(async () => {
        const current = storedDocumentToGameDocument(await this.documentStore?.load());
        this.lastObservedContentSignature = current
          ? unsavedGameContentSignature(current)
          : baseSignature === stableJsonSignature(null) ? this.lastSavedContentSignature : null;
        if (baseSignature !== null && stableJsonSignature(current) !== baseSignature
          && (!current || unsavedGameContentSignature(current) !== baseContentSignature)) {
          if (!this.hasUnsavedChanges()) return;
          preflightConflict = true;
          throw new Error('Мир изменён в другой вкладке. Ваши изменения ещё не сохранены; оставьте эту вкладку открытой.');
        }
        this.ownPersistSignatures.add(signature);
        try {
          await this.documentStore?.save(document, current);
          committed = true;
          this.lastDocumentSignature = signature;
          this.setSavedContentBaseline(document);
          this.persistedRevision = Math.max(this.persistedRevision, revision);
          this.clearPersistError();
          void this.refreshStoredGames();
          void this.refreshStoredWorlds();
        } catch (error) {
          this.ownPersistSignatures.delete(signature);
          throw error;
        }
      });
      recordTechnicalEvent({ area: 'persistence', operation: 'write', phase: committed ? 'succeeded' : 'cancelled', durationMs: Math.max(0, Date.now() - startedAt) });
    } catch (error) {
      recordTechnicalEvent({ area: 'persistence', operation: 'write', phase: 'failed',
        errorCode: preflightConflict ? 'storage_conflict' : persistenceErrorCode(error), durationMs: Math.max(0, Date.now() - startedAt) });
      if (error instanceof GameDocumentConflictError) {
        // The active context/data changed between the preflight read and the
        // guarded write. Do not compare a reverted draft with a stale baseline.
        this.lastObservedContentSignature = null;
        try {
          const latest = storedDocumentToGameDocument(await this.documentStore.load());
          if (latest) this.lastObservedContentSignature = unsavedGameContentSignature(latest);
        } catch { /* Keep the conservative unknown baseline until a later read. */ }
      }
      reportOperationalError(error, {
        area: 'persistence',
        operation: 'persist-game-document',
        details: { schemaVersion: snapshot.schemaVersion }
      });
      console.warn('Failed to persist Daggerheart game to IndexedDB.', error);
      this.setPersistError(error instanceof Error && error.message.startsWith('Мир изменён')
        ? error
        : new Error('Не удалось записать изменения. Проверьте свободное место и оставьте вкладку открытой.'));
    }
  }

  private queuePersist(snapshot: ReturnType<typeof snapshotPersistedState>): Promise<void> {
    this.queuedPersistSnapshot = { state: snapshot, revision: this.changeRevision };
    return this.startPersistQueue();
  }

  private startPersistQueue(): Promise<void> {
    this.persistQueuePromise ??= this.drainPersistQueue().finally(() => {
      this.persistQueuePromise = null;
      if (this.queuedPersistSnapshot) void this.startPersistQueue();
    });
    return this.persistQueuePromise;
  }

  private async drainPersistQueue(): Promise<void> {
    while (this.queuedPersistSnapshot) {
      const snapshot = this.queuedPersistSnapshot;
      this.queuedPersistSnapshot = null;
      this.inFlightContentSignature = unsavedGameContentSignature(createGameDocument(snapshot.state, readBrowserCustomContent()));
      try { await this.persistGameDocument(snapshot.state, snapshot.revision); }
      finally { this.inFlightContentSignature = null; }
    }
  }

  private subscribeDocumentChanges(): void {
    if (!this.documentStore || this.unsubscribeDocumentChanges) {
      return;
    }

    this.unsubscribeDocumentChanges = this.documentStore.subscribe((stored) => {
      if (this.remotePlayer || this.maintainingWorldAssets) return;
      const document = stored ? storedDocumentToGameDocument(stored) : null;
      const signature = stableJsonSignature(document);
      if (this.ownPersistSignatures.delete(signature)) {
        return;
      }
      if (signature === this.lastDocumentSignature) {
        return;
      }
      this.lastObservedContentSignature = document ? unsavedGameContentSignature(document) : null;
      if (this.hasUnsavedChanges()) {
        if (document && unsavedGameContentSignature(document) === this.lastSavedContentSignature) {
          // Another tab's view-only selection is not a competing game edit.
          this.lastDocumentSignature = signature;
          return;
        }
        // Never overwrite an unsaved local edit with a newer tab's document,
        // and never overwrite that newer document with our stale snapshot.
        this.setPersistError(new Error('Мир изменён в другой вкладке. Ваши изменения ещё не сохранены; оставьте эту вкладку открытой.'));
        return;
      }
      this.queuedPersistSnapshot = null;
      this.lastDocumentSignature = signature;

      this.isApplyingStoredDocument = true;
      try {
        if (document) {
          this.applyStoredDocument(document);
          applyBrowserCustomContent(gameDocumentCustomContent(document));
        } else {
          resetAllStores();
          applyBrowserCustomContent(emptyCustomContent());
          this.setSavedContentBaseline(createGameDocument(snapshotPersistedState(), readBrowserCustomContent()));
        }
      } finally {
        this.isApplyingStoredDocument = false;
      }
      void this.refreshStoredGames();
      void this.refreshStoredWorlds();
    });
  }

  private async deleteGameDocument(): Promise<void> {
    if (!this.documentStore) {
      return;
    }
    try {
      await this.documentStore.delete();
    } catch (error) {
      reportOperationalError(error, { area: 'persistence', operation: 'delete-game-document' });
      console.warn('Failed to delete Daggerheart game from IndexedDB.', error);
    }
  }

  private clearLocalStorageSnapshots(): void {
    if (typeof window === 'undefined') return;
    for (const key of LOCAL_STORAGE_SNAPSHOT_KEYS) {
      try {
        window.localStorage.removeItem(key);
      } catch {
        // localStorage is optional; IndexedDB is the game source.
      }
    }
  }

  private setPersistError(error: Error): void {
    if (this.persistError?.message !== error.message) {
      if (this.errorToastId) toastService.dismiss(this.errorToastId);
      this.errorToastId = toastService.show(`Изменения не сохранены. ${error.message}`, 'error', 0);
    }
    this.persistError = error;
    this.saveError.set(error.message);
  }

  private clearPersistError(): void {
    this.persistError = null;
    this.saveError.set('');
    if (this.errorToastId) toastService.dismiss(this.errorToastId);
    this.errorToastId = null;
  }

  private setSavedContentBaseline(document: GameDocument): void {
    this.lastSavedContentSignature = unsavedGameContentSignature(document);
    this.lastObservedContentSignature = this.lastSavedContentSignature;
  }

  private createEmptyGameDocument(newWorld: boolean): GameDocument {
    const current = snapshotPersistedState();
    const game = {
      ...createGameState(),
      gmName: current.game.gmName
    };
    return createGameDocument({
      schemaVersion: CURRENT_PERSISTED_STATE_VERSION,
      game,
      characters: { entities: {}, order: [], selectedId: null, updatedAt: new Date().toISOString() },
      encounter: createEncounterState(),
      rollLog: [],
      feed: [],
      ui: createUiState(),
      sceneTable: createSceneTableState({ participants: {}, assets: newWorld ? {} : current.sceneTable.assets })
    }, newWorld ? undefined : readBrowserCustomContent());
  }

  private applyStoredDocument(document: GameDocument | PersistedState): void {
    const gameDocument = storedDocumentToGameDocument(document);
    if (!gameDocument) {
      resetAllStores();
      this.lastDocumentSignature = stableJsonSignature(null);
      return;
    }
    // Hydration emits each store separately. Never journal a half-applied
    // old/new-world mixture while switching or restoring an existing context.
    const wasApplying = this.isApplyingStoredDocument;
    this.isApplyingStoredDocument = true;
    try {
      hydratePersistedState(gameDocumentToPersistedState(gameDocument));
      this.lastDocumentSignature = stableJsonSignature(gameDocument);
      this.setSavedContentBaseline(gameDocument);
    } finally { this.isApplyingStoredDocument = wasApplying; }
  }
}

// Snapshot migration fills this legacy default before IndexedDB's startup
// write necessarily commits. Only recovery treats the two encodings as equal.
function recoverySignature(document: GameDocument): string {
  const game = document.files['data/game.json'];
  if (game.contentAccess !== undefined) return unsavedGameContentSignature(document);
  return unsavedGameContentSignature({ ...document, files: {
    ...document.files, 'data/game.json': { ...game, contentAccess: contentAccessForGame(game) }
  } });
}

async function withPersistenceLock(work: () => Promise<void>): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    await navigator.locks.request(PERSISTENCE_LOCK_NAME, work);
    return;
  }
  await work();
}

async function withPersistenceLockResult<T>(work: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks) return navigator.locks.request(PERSISTENCE_LOCK_NAME, work);
  return work();
}

function stableJsonSignature(value: unknown): string {
  try {
    // The world store reconstructs objects with a different key order.
    // Its own save notification must not overwrite newer in-memory edits.
    return JSON.stringify(value, (_key, item) => (
      item && typeof item === 'object' && !Array.isArray(item)
        ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]]))
        : item
    )) ?? 'undefined';
  } catch {
    return String(value);
  }
}

function storedDocumentToGameDocument(value: unknown) {
  if (isGameDocument(value)) {
    return value;
  }
  if (isPersistedState(value)) {
    return createGameDocument(migratePersistedState(value));
  }
  return null;
}

// Route classification is only a boot hint. Live store ownership is latched
// before the first player reset and cannot be changed by navigation or storage.
function bootsIntoPlayerWorkspace(): boolean {
  if (typeof window === 'undefined' || !window.location) return false;
  const route = routeFromLocation();
  if (route === 'join') return true;
  if (route !== 'game' && route !== 'game-images') return false;
  return (readWorkspaceRole() ?? readActiveSession()?.role) === 'player';
}
