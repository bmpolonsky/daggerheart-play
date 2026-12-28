import { standardTracks } from '../audio/standardTracks';
import { DEFAULT_SCENE_IMAGE, LOBBY_LANDSCAPES, builtinPortraits } from './defaultArt';
import type { MapAsset } from './types';

// Read-only descriptors for the picker. Never register these as world files.
// Images store their portable path, tracks store only their stable Bard ID.
const art = [...LOBBY_LANDSCAPES, { title: 'Храм', image: DEFAULT_SCENE_IMAGE }, ...builtinPortraits];
export const builtinAssets: Record<string, MapAsset> = Object.fromEntries([
  ...standardTracks.map(({ id, name, url }) => ({
    id, name, url, mimeType: 'audio/mpeg'
  })),
  ...art.map(({ title, image }) => ({
    id: 'art:' + image, name: title, url: image.replace(/\.jpg$/, '.webp'), mimeType: 'image/webp'
  }))
].map(asset => [asset.id, { ...asset, createdAt: '', storage: 'remote' }]));

export type CatalogSource = 'all' | 'world' | 'builtin';

export function catalogTracks(tracks: { id: string }[], assets: Record<string, MapAsset>, source: CatalogSource) {
  return tracks.map(({ id }) => builtinAssets[id] ?? assets[id])
    .filter(asset => asset && (source === 'all' || (source === 'builtin') === (builtinAssets[asset.id] === asset)));
}

// Preserve the source order (including Bard's authored order) within each group.
export function catalogGroups(assets: MapAsset[]) {
  const world: MapAsset[] = [];
  const included: MapAsset[] = [];
  for (const asset of assets) (builtinAssets[asset.id] === asset ? included : world).push(asset);
  return [{ builtin: false, group: world }, { builtin: true, group: included }].filter(({ group }) => group.length);
}
