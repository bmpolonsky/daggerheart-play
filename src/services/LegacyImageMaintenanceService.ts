import { canMaintainWorldAssets } from '../core/persistence/assetLifetime';
import { needsLegacyImageMaintenance } from '../domain/game/legacyImageMaintenance';
import { sceneTableStore, subscribeToSyncedGameStores } from '../stores/gameStores';
import type { ImportExportService } from './ImportExportService';
import type { PersistenceService } from './PersistenceService';
import type { P2PSessionService } from './P2PSessionService';
import { shouldResumeActiveSession } from './p2p/P2PSessionPersistence';
import type { LocalWorldBackupService } from './LocalWorldBackupService';

const IDLE_MS = 3_000;
const RETRY_MS = 30_000;

/** Work on a quiet, local GM world only. Normal saves and the user's input
 * take priority; a failed/rejected pass leaves the original world intact. */
export class LegacyImageMaintenanceService {
  private timer?: number;
  private generation = 0;
  private running = false;
  private started = false;
  private unsubscribe: (() => void)[] = [];
  private readonly inputEvents = ['pointerdown','pointerup','pointercancel','keydown','focusin','focusout','visibilitychange'];
  private pointerDown = false;
  private completed = new Map<string, string>();
  private lastAssets?: ReturnType<typeof sceneTableStore.get>['assets'];
  private lastCandidates = '';

  constructor(
    private persistence: Pick<PersistenceService, 'isPlayerWorkspace'|'storedWorlds$'|'readCommittedWorld'|'idleForAssetMaintenance'|'waitForAssetMaintenance'>,
    private archives: Pick<ImportExportService, 'optimizeLegacyWorldImages'>,
    private session: Pick<P2PSessionService, 'session$'|'isRoomStarting'>,
    private backup: Pick<LocalWorldBackupService, 'beforeAssetMaintenance'>
  ) {}

  start() {
    if (this.started || this.persistence.isPlayerWorkspace || typeof window === 'undefined') return;
    this.started = true;
    // Store events include committed world switches, imports and regular edits.
    this.unsubscribe = [...subscribeToSyncedGameStores(this.wake), this.persistence.storedWorlds$.subscribe(this.wake), this.session.session$.subscribe(this.wake)];
    for (const event of this.inputEvents)
      document.addEventListener(event, this.wake, { capture: true });
    this.wake();
  }

  /** A room cannot publish stale references while an asset transaction is committing. */
  async pauseForRoomStart() {
    this.generation++;
    if (typeof window !== 'undefined') window.clearTimeout(this.timer);
    // Do not wait for a big image encoder or a backup folder. Only an
    // already-started atomic write/rehydration needs to finish first.
    await this.persistence.waitForAssetMaintenance();
  }

  stop() {
    this.started = false;
    this.generation++;
    window.clearTimeout(this.timer);
    this.unsubscribe.splice(0).forEach(unsubscribe => unsubscribe());
    for (const event of this.inputEvents) document.removeEventListener(event, this.wake, { capture:true });
  }

  private get worldId() { return this.persistence.storedWorlds$.get().find(world => world.active)?.id; }
  private get candidates() {
    const assets = sceneTableStore.get().assets;
    if (assets !== this.lastAssets) {
      this.lastAssets = assets;
      this.lastCandidates = Object.values(assets).filter(needsLegacyImageMaintenance).map(asset => asset.id).sort().join('|');
    }
    return this.lastCandidates;
  }
  private get offline() {
    const state = this.session.session$.get();
    return !this.persistence.isPlayerWorkspace && !this.session.isRoomStarting && !state.connected && state.status === 'disconnected' &&
      state.role !== 'player' && !shouldResumeActiveSession('gm') && !shouldResumeActiveSession('player');
  }
  private get editing() {
    return this.pointerDown || Boolean(document.activeElement?.closest('textarea,input:not([type=button]):not([type=submit]):not([type=checkbox]):not([type=radio]),[contenteditable=true]'));
  }

  private wake = (value?: unknown) => {
    if (value instanceof Event) {
      if (value.type === 'pointerdown') this.pointerDown = true;
      if (value.type === 'pointerup' || value.type === 'pointercancel' || value.type === 'visibilitychange') this.pointerDown = false;
    }
    this.generation++;
    this.schedule(IDLE_MS);
  };

  private schedule(delay: number) {
    window.clearTimeout(this.timer);
    if (!this.started || this.running) return;
    const candidates = this.candidates;
    if (!candidates || !this.offline || document.hidden || this.editing) return;
    const id = this.worldId;
    if (!id || this.completed.get(id) === candidates) return;
    this.timer = window.setTimeout(() => void this.run(id, candidates), delay);
  }

  private async run(id: string, candidates: string) {
    this.running = true;
    const generation = this.generation;
    const current = () => generation === this.generation && id === this.worldId && this.offline &&
      !document.hidden && !this.editing && this.persistence.idleForAssetMaintenance;
    let retry = RETRY_MS;
    try {
      if (!current() || !await canMaintainWorldAssets()) return;
      const source = await this.persistence.readCommittedWorld(id);
      if (!source || !current()) return;
      if (Object.values(source.world.shared.assets).filter(needsLegacyImageMaintenance).map(asset => asset.id).sort().join('|') !== candidates) return;
      // Reuse a configured, already-granted backup destination; an absent
      // folder is normal and never creates a new backup/download or prompt.
      if (!await this.backup.beforeAssetMaintenance(id).catch(() => true) || !current()) return;
      await this.archives.optimizeLegacyWorldImages(source, current);
      // Unsupported/corrupt images are retried next boot, not every autosave.
      const remaining = this.candidates;
      const original = new Set(candidates.split('|'));
      // New legacy imports during post-commit GC were not in this pass.
      if (id === this.worldId && (!remaining || remaining.split('|').every(candidate => original.has(candidate))))
        this.completed.set(id, remaining);
    } catch {
      // If storage/codec actually failed during an otherwise stable pass,
      // retry next opening rather than looping against a broken file. A
      // user edit or session change still defers to the next quiet period.
      if (current()) this.completed.set(id, candidates);
    } finally {
      this.running = false;
      if (generation !== this.generation) retry = IDLE_MS;
      this.schedule(retry);
    }
  }
}
