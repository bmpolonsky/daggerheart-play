import { Store } from '../core/store/Store';
import { nowIso } from '../core/utils/date';
import { hasBooleanFields, hasStringFields, isRecord } from '../core/utils/guards';

export interface PlayerPresence {
  peerId: string;
  requesterId: string;
  actorId: string;
  actorName: string;
  playerName: string;
  connected: boolean;
  updatedAt: string;
}

export class PlayerPresenceService {
  private presenceStore = new Store<Record<string, PlayerPresence>>({});
  readonly presence$ = this.presenceStore.toStream();

  upsert(presence: PlayerPresence): void {
    if (!isPlayerPresence(presence)) return;
    this.presenceStore.update((state) => ({
      ...state,
      [presence.peerId]: presence
    }));
  }

  clear(): void { this.presenceStore.set({}); }

  markConnectedByPeer(peerId: string): void {
    this.setConnection(peerId, true);
  }

  markDisconnectedByPeer(peerId: string): void {
    this.setConnection(peerId, false);
  }

  private setConnection(peerId: string, connected: boolean): void {
    this.presenceStore.update((state) => {
      let changed = false;
      const next = Object.fromEntries(Object.entries(state).map(([id, presence]) => {
        if (presence.peerId !== peerId || presence.connected === connected) return [id, presence];
        changed = true;
        return [id, { ...presence, connected, updatedAt: nowIso() }];
      }));
      return changed ? next : state;
    });
  }
}

export function isPlayerPresence(value: unknown): value is PlayerPresence {
  return isRecord(value) &&
    hasStringFields(value, ['peerId', 'requesterId', 'actorId', 'actorName', 'playerName', 'updatedAt']) &&
    hasBooleanFields(value, ['connected']);
}
