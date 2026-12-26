import type { MapAsset } from './types';

export type WorldAssetKind = 'image' | 'audio' | 'other';
export type WorldAssetFilter = 'all' | WorldAssetKind;

export const WORLD_ASSET_LABELS: Record<WorldAssetFilter, string> = {
  all: 'Все', image: 'Изображения', audio: 'Аудио', other: 'Прочие'
};

export function assetKind(asset: Pick<MapAsset, 'mimeType'>): WorldAssetKind {
  const mimeType = asset.mimeType.toLowerCase();
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('audio/')) return 'audio';
  return 'other';
}

export function filterWorldAssets(assets: Record<string, MapAsset>, kind: WorldAssetFilter, query: string): MapAsset[] {
  const needle = query.trim().toLocaleLowerCase();
  return Object.values(assets)
    .filter((asset) => (kind === 'all' || assetKind(asset) === kind) && asset.name.toLocaleLowerCase().includes(needle))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.name.localeCompare(b.name));
}

export function formatAssetSize(bytes?: number): string {
  if (bytes === undefined) return '';
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} КБ`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} МБ`;
  return `${(bytes / 1024 ** 3).toFixed(1)} ГБ`;
}

export function acceptsWorldAsset(file: Pick<File, 'type' | 'size'>, filter: WorldAssetFilter): boolean {
  return file.size > 0 && (filter === 'all' || assetKind({ mimeType: file.type }) === filter);
}
