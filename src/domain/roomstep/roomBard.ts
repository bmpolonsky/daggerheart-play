import { standardTrack } from '../audio/standardTracks';
import { layers, type BardSnapshot } from '../audio/bard';
import type { PersistedState } from '../rules/types';

export interface RoomBard {
  gameId: string;
  epoch: string;
  snapshot: BardSnapshot;
  serverMinusAuthorityMs?: number;
  /** Derived by the receiving adapter, never trusted from the sender. */
  authorityMinusLocalMs?: number;
}

function timestamp(value: number | null) {
  return value === null || (Number.isSafeInteger(value) && value >= 0 && value < 8.64e15);
}

const level = (n: number) => Number.isFinite(n) && n >= 0 && n <= 1;

export function readRoomBard(raw: unknown, state: PersistedState): RoomBard | null {
  const frame = (raw as { bard?: RoomBard } | null)?.bard;
  const s = frame?.snapshot;
  if (!frame || frame.gameId !== state.game.id || typeof frame.epoch !== 'string' || !frame.epoch ||
      frame.epoch.length > 128 || !s || !Number.isSafeInteger(s.revision) || s.revision < 0 ||
      !Number.isFinite(s.position) || s.position < 0 || !timestamp(s.startedAtMs) || !level(s.volume) ||
      typeof s.repeat !== 'boolean' || !layers.every(k => s.ambience?.[k] &&
        level(s.ambience[k].volume) && timestamp(s.ambience[k].startedAtMs))) return null;
  // Older hosts have no master bus, so their mix is already at unity.
  if (s.globalVolume !== undefined && !level(s.globalVolume)) return null;
  const normalized = s.globalVolume === undefined ? { ...frame, snapshot: { ...s, globalVolume: 1 } } : frame;
  if (s.assetId !== null) {
    if (typeof s.assetId !== 'string') return null;
    if (s.assetId.startsWith('bard:')) return standardTrack(s.assetId) ? normalized : null;
    const asset = state.sceneTable.assets[s.assetId];
    if (!asset || asset.id !== s.assetId || asset.storage !== 'indexeddb' || !asset.mimeType.startsWith('audio/')) return null;
  } else if (s.startedAtMs !== null) return null;
  return normalized;
}
