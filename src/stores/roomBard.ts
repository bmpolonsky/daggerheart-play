import { Store } from '../core/store/Store';
import type { Stream } from '../core/store/Stream';
import type { BardSnapshot } from '../domain/audio/bard';
import type { RoomBard } from '../domain/roomstep/roomBard';

// Session data only. Do not include the mix or clock in world exports.
export const outgoingBard = new Store<RoomBard | null>(null);
export const incomingBard = new Store<RoomBard | null>(null);

export function shareBard(gameId: string, source: Stream<BardSnapshot>) {
  const epoch = crypto.randomUUID();
  let shared: string | null = null;
  const publish = (snapshot: BardSnapshot) => {
    // An imported scene's preselection is private until the GM actually plays it.
    if (snapshot.startedAtMs !== null) shared = snapshot.assetId;
    if (snapshot.assetId !== shared || (snapshot.startedAtMs === null && snapshot.position === 0)) shared = null;
    outgoingBard.set({ gameId, epoch, snapshot: shared ? snapshot : { ...snapshot, assetId: null, position: 0 } });
  };
  publish(source.get());
  const unsubscribe = source.subscribe(publish);
  return () => {
    unsubscribe();
    outgoingBard.set(null);
  };
}
