import type { MapAsset } from '../tabletop/types';

/** 500 kB is when to encode, not the output byte budget. */
export const LEGACY_IMAGE_THRESHOLD = 500_000;

export function needsLegacyImageMaintenance(asset: MapAsset): boolean {
  return asset.storage === 'indexeddb' && /^image\/(?:webp|png|jpeg)$/i.test(asset.mimeType) &&
    !/^[a-f0-9]{64}$/.test(asset.optimizedSha256 ?? '');
}

export interface LegacyImageMaintenanceResult {
  accepted: number;
  replaced: number;
  skipped: string[];
  beforeBytes: number;
  afterBytes: number;
}
