/** @jsxImportSource preact */
import type { MapAsset } from '../../../../domain/tabletop/types';
import { WorldAssetBrowser } from '../../../components/common/WorldAssetPicker';

export function SharedToolsAssetsTab({ assets }: { assets: Record<string, MapAsset> }) {
  return (
    <section className="player-tools-section player-tools-assets-section">
      <WorldAssetBrowser assets={assets} />
    </section>
  );
}
