/** @jsxImportSource preact */
import { Clapperboard, ImageOff, Map as MapIcon } from 'lucide-react';
import { worldAssetImageSource } from '../../../domain/game/assetReferences';
import type { MapAsset, TableScene } from '../../../domain/tabletop/types';
import { AssetImage } from '../../components/common/AssetImage';
import { useThumbnailSource } from '../../components/common/useThumbnailSource';

export function SceneThumbnail({ scene, assets }: { scene: TableScene; assets: Record<string, MapAsset> }) {
  const asset = scene.backgroundAssetId && assets[scene.backgroundAssetId];
  const source = (asset && worldAssetImageSource(asset)) || scene.backgroundUrl;
  const { root, src, failed, onError } = useThumbnailSource<HTMLSpanElement>(source);
  const Placeholder = failed || (!source && scene.backgroundAssetId) ? ImageOff
    : scene.mode === 'tactical' ? MapIcon : Clapperboard;
  return (
    <span ref={root} className="scene-index-art" aria-hidden="true">
      {src && !failed
        ? <AssetImage src={src} alt="" draggable={false} onError={onError} />
        : <Placeholder size={18} />}
    </span>
  );
}
