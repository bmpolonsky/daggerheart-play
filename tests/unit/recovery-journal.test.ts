import { LegacyWriter } from './legacyRecoveryFixture';
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { RecoveryJournal, RECOVERY_PREFIX } from '../../src/core/persistence/recoveryJournal';
import { createGameDocument } from '../../src/domain/game/gameDocument';
import { resetAllStores } from '../../src/stores/gameStores';
import { snapshotPersistedState } from '../../src/stores/persistedState';
function storage() {
  const map = new Map<string, string>();
  return { get length() { return map.size; }, key: (index: number) => [...map.keys()][index] ?? null,
    getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => { map.set(key, value); }, removeItem: (key: string) => { map.delete(key); }, clear: () => map.clear() };
}
function document(fear = 2) { resetAllStores(); const state = snapshotPersistedState(); return createGameDocument({ ...state, game: { ...state.game, fear } }); }
test('live owner leases suppress offers from active tabs; malformed bytes remain untouched', async () => {
  const local = storage(), first = new LegacyWriter(local);
  first.write(document(), 1); local.setItem(RECOVERY_PREFIX + 'bad', '{bad');
  const held = { query: async () => ({ held: [{ name: 'daggerheart-play:recovery-owner:' + first.id }], pending: [] }) } as unknown as LockManager;
  assert.deepEqual(await new RecoveryJournal(local, held).pending(), []);
  assert.equal(local.getItem(RECOVERY_PREFIX + 'bad'), '{bad');
});
test('the legacy reader never purges a valid snapshot, including after lease loss', async () => {
  const local = storage(), writer = new LegacyWriter(local);
  writer.write(document(7), 2);
  const reader = new RecoveryJournal(local);
  const before = local.getItem(RECOVERY_PREFIX + writer.id);
  assert.equal((await reader.inactive(writer.id))?.document.files['data/game.json'].fear, 7);
  assert.equal(local.getItem(RECOVERY_PREFIX + writer.id), before);
  assert.equal('writeSnapshot' in reader, false);
});
