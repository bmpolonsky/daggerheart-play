import { canMigratePersistedState, migratePersistedState } from '../../domain/migrations/persistedState';
import { createGameDocument, isGameDocument, type GameDocument } from '../../domain/game/gameDocument';

export const RECOVERY_PREFIX = 'daggerheart-play:recovery:v1:';
const LOCK_PREFIX = 'daggerheart-play:recovery-owner:';
export interface RecoveryDraft {
  kind: 'daggerheart-play:recovery';
  version: 1;
  id: string;
  revision: number;
  updatedAt: string;
  document: GameDocument;
}

/** Stable identity in the existing game-id field makes a committed recovery
 * recognizable even if the tab closes before the auxiliary journal is cleared. */
export function recoveryGameId(draft: Pick<RecoveryDraft, 'id' | 'revision'>): string {
  return `game_recovered_${draft.id}_${draft.revision}`;
}

/** Read-only bridge for pre-existing v1 records. Never write, prune or take a lease. */
export class RecoveryJournal {
  constructor(private readonly storage: Storage, private readonly locks?: LockManager) {}

  async pending(): Promise<RecoveryDraft[]> {
    const held = new Set<string | undefined>();
    try { (await this.locks?.query())?.held?.forEach(lock => held.add(lock.name)); } catch { /* Fork-only fallback is safe. */ }
    const drafts: RecoveryDraft[] = [];
    for (let index = 0; index < this.storage.length; index += 1) {
      const key = this.storage.key(index);
      if (!key?.startsWith(RECOVERY_PREFIX)) continue;
      const id = key.slice(RECOVERY_PREFIX.length);
      if (held.has(LOCK_PREFIX + id)) continue;
      const draft = this.read(id);
      if (draft) drafts.push(draft);
    }
    return drafts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  async inactive(id: string): Promise<RecoveryDraft | null> {
    return (await this.pending()).find(draft => draft.id === id) ?? null;
  }
  private read(id: string): RecoveryDraft | null {
    const raw = this.storage.getItem(RECOVERY_PREFIX + id);
    if (!raw) return null;
    try {
      const value = JSON.parse(raw);
      if (value?.kind !== 'daggerheart-play:recovery' || value.version !== 1 || value.id !== id
        || !Number.isSafeInteger(value.revision) || value.revision < 0 || typeof value.updatedAt !== 'string') return null;
      const document = isGameDocument(value.document) ? value.document
        : canMigratePersistedState(value.state) ? createGameDocument(migratePersistedState(value.state), value.customContent) : null;
      return document ? { kind: value.kind, version: 1, id, revision: value.revision, updatedAt: value.updatedAt, document } : null;
    } catch { return null; } // Retain malformed bytes; never delete someone else's data.
  }
}

export function browserRecoveryJournal(): RecoveryJournal | null {
  try {
    return typeof window === 'undefined' ? null : new RecoveryJournal(window.localStorage, typeof navigator === 'undefined' ? undefined : navigator.locks);
  } catch { return null; }
}
