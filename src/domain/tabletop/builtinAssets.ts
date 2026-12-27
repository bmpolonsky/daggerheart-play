import { standardTracks } from '../audio/standardTracks';
import { DEFAULT_SCENE_IMAGE, LOBBY_LANDSCAPES, builtinPortraits } from './defaultArt';
import type { MapAsset } from './types';

// Read-only descriptors for the picker. Never register these as world files.
// Images store their portable path, tracks store only their stable Bard ID.
const art = [...LOBBY_LANDSCAPES, { title: 'Храм', image: DEFAULT_SCENE_IMAGE }, ...builtinPortraits];
export const builtinAssets: Record<string, MapAsset> = Object.fromEntries([
  ...standardTracks.map(({ id, name, url }) => ({
    id, name, url, mimeType: url.endsWith('.ogg') ? 'audio/ogg' : url.endsWith('.wav') ? 'audio/wav' : 'audio/mpeg'
  })),
  ...art.map(({ title, image }) => ({
    id: 'art:' + image, name: title, url: image.replace(/\.jpg$/, '.webp'), mimeType: 'image/webp'
  }))
].map(asset => [asset.id, { ...asset, createdAt: '', storage: 'remote' }]));
