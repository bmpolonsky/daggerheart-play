import { standardTrack, standardTracks } from '../audio/standardTracks';
import { defaultCharacterPortraitUrl } from '../tabletop/defaultArt';
import { assetIdFromReference } from '../game/assetReferences';
import type { PersistedState } from '../rules/types';
import type { MapAsset } from '../tabletop/types';

export type RoomMediaAsset = { id: string; mimeType: string; byteSize: number };
export type RoomMediaPlan = { assets: RoomMediaAsset[]; tracks: string[]; images: string[] };
const MEDIA_FIELD = /^(?:imageUrl|portraitUrl|backgroundUrl|sourceUrl|image_url|domain_image_url|iconUrl)$/;
const MAX_ASSET_BYTES = 144 * 1024 * 1024;
const MAX_MEDIA_COUNT = 1_000;

function imagePath(value: string) {
  // Only bundled public illustrations, never arbitrary GM URLs or notes.
  return /^\.\/image\/[a-zA-Z0-9_./-]+\.(?:webp|png|jpe?g|svg|avif|gif)$/i.test(value)
    && !value.includes('..');
}

function assetDescriptor(asset: MapAsset): RoomMediaAsset | null {
  if (asset.storage !== 'indexeddb' || typeof asset.id !== 'string' || typeof asset.mimeType !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(asset.id)
      || !/^(?:image|audio)\/[a-zA-Z0-9.+-]+$/.test(asset.mimeType)
      || !Number.isSafeInteger(asset.byteSize) || asset.byteSize! <= 0 || asset.byteSize! > MAX_ASSET_BYTES) return null;
  return { id: asset.id, mimeType: asset.mimeType, byteSize: asset.byteSize! };
}

/** A trusted-room manifest contains only media, with no scene/actor names or relations.
 * Hidden encounter artwork is downloadable when explicitly enabled; only shared handouts are eligible.
 * annotations and unlinked shared-world files are never included. */
export function roomMediaPlan(state: PersistedState): RoomMediaPlan {
  const { sceneTable: table, characters, encounter, game } = state;
  const ids = new Set<string>();
  const tracks = new Set<string>();
  const images = new Set<string>();
  const add = (value: string | undefined | null) => {
    if (!value) return;
    const id = assetIdFromReference(value);
    if (id) ids.add(id);
    else if (imagePath(value)) images.add(value);
  };
  const visit = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    for (const [key, field] of Object.entries(value)) {
      if (key === 'changeHistory' || key === 'notes' || key === 'connections') continue;
      if (typeof field === 'string' && MEDIA_FIELD.test(key)) add(field);
      else if (typeof field === 'object') visit(field);
    }
  };
  for (const scene of Object.values(table.scenes)) {
    if (scene.backgroundAssetId) ids.add(scene.backgroundAssetId);
    add(scene.backgroundUrl);
    const id = scene.music.assetId;
    if (standardTrack(id)) tracks.add(id!);
    else if (id) ids.add(id);
    for (const layer of scene.layers) {
      if (!layer.visible || layer.kind === 'annotation') continue;
      if (layer.assetId) ids.add(layer.assetId);
      add(layer.url);
    }
  }
  for (const character of Object.values(characters.entities)) { visit(character); add(defaultCharacterPortraitUrl(character)); }
  for (const adversary of Object.values(encounter.adversaries)) add(adversary.imageUrl);
  for (const environment of Object.values(encounter.environments)) add(environment.imageUrl);
  for (const handout of game.handouts) if (handout.visibleToPlayers) add(handout.imageUrl);
  // Explicitly enabled Bard tracks are also used in play without switching scenes.
  // Do not adopt the legacy 'all uploaded audio' fallback for unrelated shared files.
  for (const id of table.bardLibrary?.localIds ?? []) ids.add(id);
  for (const track of standardTracks) {
    if (!table.bardLibrary?.hiddenBuiltins.includes(track.id)) tracks.add(track.id);
  }
  // Opaque file IDs are sorted so publication cannot imply their story order.
  return {
    assets: [...ids].sort().flatMap(id => {
      const descriptor = table.assets[id] && assetDescriptor(table.assets[id]);
      return descriptor ? [descriptor] : [];
    }).slice(0, MAX_MEDIA_COUNT),
    tracks: [...tracks].sort(),
    images: [...images].sort().slice(0, MAX_MEDIA_COUNT)
  };
}

export function readRoomMediaPlan(raw: unknown): RoomMediaPlan | null {
  const value = (raw as { roomMediaV1?: RoomMediaPlan } | null)?.roomMediaV1;
  if (!value || !Array.isArray(value.assets) || value.assets.length > MAX_MEDIA_COUNT ||
    !Array.isArray(value.tracks) || value.tracks.length > MAX_MEDIA_COUNT ||
    !Array.isArray(value.images) || value.images.length > MAX_MEDIA_COUNT) return null;
  const assets = new Map<string, RoomMediaAsset>();
  for (const asset of value.assets) {
    if (!asset || !assetDescriptor({ ...asset, storage: 'indexeddb' } as MapAsset) || assets.has(asset.id)) return null;
    assets.set(asset.id, { id: asset.id, mimeType: asset.mimeType, byteSize: asset.byteSize });
  }
  if (!value.tracks.every(id => typeof id === 'string' && standardTrack(id)) ||
      !value.images.every(path => typeof path === 'string' && imagePath(path))) return null;
  return { assets: [...assets.values()], tracks: [...new Set(value.tracks)], images: [...new Set(value.images)] };
}

export function roomMediaBlobMatches(blob: Blob | null, expected: RoomMediaAsset): boolean {
  return !!blob && blob.size === expected.byteSize && blob.type.toLowerCase() === expected.mimeType.toLowerCase();
}
