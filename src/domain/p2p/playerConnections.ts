import type { TableParticipant } from '../tabletop/types';

/** A measured arrival time at this GM, not the latency of a device's connection to the relay. */
export interface PeerSignal {
  peerId: string;
  displayName: string;
  lastSignalAt: number;
  heartbeatMs: number;
  timeoutMs: number;
}

export type PlayerConnectionStatus = 'online' | 'delayed' | 'offline' | 'unknown';
export interface PlayerConnectionRow {
  id: string;
  name: string;
  characterName: string;
  selected: boolean;
  status: PlayerConnectionStatus;
  signalAgeMs: number | null;
  devices: number;
}

export function buildPlayerConnectionRows(input: {
  participants: Record<string, TableParticipant>;
  characters: Record<string, { name: string }>;
  presence: Record<string, { peerId: string; requesterId: string }>;
  signals: PeerSignal[];
  now: number;
  reliable: boolean;
}): PlayerConnectionRow[] {
  const { participants, characters, presence, signals, now, reliable } = input;
  const activeSignals = new Map(signals.filter(signal =>
    now - signal.lastSignalAt < signal.timeoutMs
  ).map(signal => [signal.peerId, signal]));
  const claimed = new Set<string>();
  const signalStatus = (signal: PeerSignal | undefined): PlayerConnectionStatus => {
    if (!reliable) return 'unknown';
    if (!signal) return 'offline';
    const delayedAfterMs = Math.min(signal.heartbeatMs * 2, signal.timeoutMs * 2 / 3);
    return now - signal.lastSignalAt >= delayedAfterMs ? 'delayed' : 'online';
  };
  const signalAge = (signal: PeerSignal | undefined): number | null =>
    signal ? Math.max(0, now - signal.lastSignalAt) : null;
  const seats = Object.values(participants).filter(seat => seat.role === 'player');
  const rows = seats.map(seat => {
    // Only actual presence received for the current room may associate a device
    // with a seat. Persisted participant.peerId/connected can belong to an old room.
    const devices = Object.values(presence).filter(player => player.requesterId === seat.id)
      .flatMap(player => {
        const signal = activeSignals.get(player.peerId);
        if (!signal) return [];
        claimed.add(player.peerId);
        return [signal];
      });
    const freshest = devices.reduce<PeerSignal | undefined>((best, next) =>
      !best || next.lastSignalAt > best.lastSignalAt ? next : best, undefined);
    return {
      id: seat.id,
      name: seat.name,
      characterName: seat.actorIds.map(id => characters[id]?.name).filter(Boolean).join(', '),
      selected: true,
      status: signalStatus(freshest),
      signalAgeMs: signalAge(freshest),
      devices: devices.length
    };
  });
  for (const signal of activeSignals.values()) {
    if (claimed.has(signal.peerId)) continue;
    rows.push({
      id: 'device:' + signal.peerId,
      name: signal.displayName || 'Игрок',
      characterName: '',
      selected: false,
      status: signalStatus(signal),
      signalAgeMs: signalAge(signal),
      devices: 1
    });
  }
  return rows;
}
