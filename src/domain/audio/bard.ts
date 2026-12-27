import { inLibrary, type BardLibrary } from './bardLibrary';
import { standardTracks } from './standardTracks';
import type { MapAsset } from '../tabletop/types';
import { filterWorldAssets } from '../tabletop/worldAssets';

export const layers = ['wind', 'rain', 'fire'] as const;
export type Layer = typeof layers[number];
export interface Ambience {
  volume: number;
  startedAtMs: number | null;
}

/** One authority per room. Times are in the authority's clock, position in seconds.
 * Never include local mute/output level, URLs, catalog contents or media bytes. */
export interface BardSnapshot {
  revision: number;
  assetId: string | null;
  position: number;
  startedAtMs: number | null;
  repeat: boolean;
  globalVolume: number;
  volume: number;
  ambience: Record<Layer, Ambience>;
}

export function initialBard(): BardSnapshot {
  return {
    revision: 0, assetId: null, position: 0, startedAtMs: null, repeat: true, globalVolume: 1, volume: 0.7,
    ambience: {
      wind: { volume: 0.38, startedAtMs: null },
      rain: { volume: 0.32, startedAtMs: null },
      fire: { volume: 0.5, startedAtMs: null }
    }
  };
}

export function positionAt(state: Pick<BardSnapshot, 'position' | 'startedAtMs' | 'repeat'>, nowMs: number, duration: number) {
  const elapsed = state.startedAtMs === null ? 0 : Math.max(0, nowMs - state.startedAtMs) / 1000;
  const value = Math.max(0, state.position + elapsed);
  if (!(duration > 0)) return value;
  return state.repeat && state.startedAtMs !== null ? value % duration : Math.min(value, duration);
}

export function bardTracks(assets: Record<string, MapAsset>, query = '', library?: BardLibrary, preferred?: string) {
  const needle = query.trim().toLocaleLowerCase();
  const included = standardTracks.filter(track =>
    [track.name, track.title, track.author].some(text => text.toLocaleLowerCase().includes(needle)));
  const local = filterWorldAssets(assets, 'audio', query)
    .filter(asset => asset.storage === 'indexeddb' && !asset.id.startsWith('bard:'));
  const tracks = [...included, ...local].filter(track => !library || track.id === preferred || inLibrary(library, track.id));
  const pinned = tracks.findIndex(track => track.id === preferred);
  if (pinned > 0) tracks.unshift(...tracks.splice(pinned, 1));
  return tracks;
}

export function trackName(name: string) {
  return name.replace(/\.[^.]+$/, '') || name;
}

export function timeLabel(seconds: number) {
  // Resampling can leave a whole-second track a few samples short in WebKit.
  const n = Number.isFinite(seconds) && seconds > 0 ? Math.floor(Math.round(seconds * 1000) / 1000) : 0;
  return [Math.floor(n / 60), n % 60].map(v => String(v).padStart(2, '0')).join(':');
}
