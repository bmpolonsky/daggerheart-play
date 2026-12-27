import type { MapAsset } from '../tabletop/types';

export interface BardLibrary {
  hiddenBuiltins: string[];
  localIds: string[];
}

function ids(value: unknown) {
  return Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === 'string'))] : [];
}

// Old games listed all local audio. New games start with just the built-ins.
export function readBardLibrary(value?: BardLibrary, legacyAssets?: Record<string, MapAsset>): BardLibrary {
  if (value) return { hiddenBuiltins: ids(value.hiddenBuiltins), localIds: ids(value.localIds) };
  return {
    hiddenBuiltins: [],
    localIds: Object.values(legacyAssets ?? {}).filter(asset => asset.storage === 'indexeddb'
      && asset.mimeType?.startsWith('audio/') && !asset.id.startsWith('bard:')).map(asset => asset.id)
  };
}

export function inLibrary(library: BardLibrary, id: string) {
  return id.startsWith('bard:') ? !library.hiddenBuiltins.includes(id) : library.localIds.includes(id);
}

export function withTrack(library: BardLibrary, id: string, enabled: boolean): BardLibrary {
  const builtin = id.startsWith('bard:');
  const key = builtin ? 'hiddenBuiltins' : 'localIds';
  const next = new Set(library[key]);
  if (builtin !== enabled) next.add(id);
  else next.delete(id);
  return { ...library, [key]: [...next] };
}
