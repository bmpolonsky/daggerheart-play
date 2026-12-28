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

export function assetMetadata(asset: MapAsset) {
  const kind = assetKind(asset);
  const subtype = asset.mimeType.split(';')[0].split('/')[1]?.trim().toLowerCase() ?? '';
  const format = ({ mpeg: 'MP3', 'x-wav': 'WAV', jpeg: 'JPEG', plain: 'TXT', 'svg+xml': 'SVG' } as Record<string, string>)[subtype]
    ?? (subtype && /^[a-z0-9]{1,8}$/.test(subtype) ? subtype.toUpperCase() : '');
  return {
    type: kind === 'image' ? 'Изображение' : kind === 'audio' ? 'Аудио' : 'Файл',
    format,
    dimensions: asset.width && asset.height ? `${asset.width} × ${asset.height}` : '',
    size: formatAssetSize(asset.byteSize)
  };
}

export function assetUsage(count: number | undefined, failed: boolean) {
  if (failed || count === undefined) return { label: failed ? 'Неизвестно' : 'Проверка…', canDelete: false };
  return { label: count === 0 ? 'Не используется' : count === 1 ? '1 использование' : `использований: ${count}`, canDelete: count === 0 };
}
