import { RecoveryJournal, RECOVERY_PREFIX } from '../../src/core/persistence/recoveryJournal';
import type { GameDocument, GameCustomContent } from '../../src/domain/game/gameDocument';
import type { PersistedState } from '../../src/domain/rules/types';

/** Only tests simulate the retired writer. */
export class LegacyWriter extends RecoveryJournal {
  readonly id = crypto.randomUUID();
  constructor(private local: Storage) { super(local); }
  private seed(revision: number, data: object) {
    this.local.setItem(RECOVERY_PREFIX + this.id, JSON.stringify({
      kind: 'daggerheart-play:recovery', version: 1, id: this.id, revision, updatedAt: '2026-10-01T00:00:00Z', ...data
    }));
  }
  write(document: GameDocument, revision: number) { this.seed(revision, { document }); }
  writeSnapshot(state: PersistedState, customContent: GameCustomContent, revision: number) { this.seed(revision, { state, customContent }); }
}
