import type { StoredWorld } from '../../core/persistence/gameDocumentStore';
import { standardTrack } from '../audio/standardTracks';

// No requests to external URLs. A reference to a built-in track is resolved
// by the app, while a local track needs both metadata and an archived file.
export function sceneResourceIssues(world: StoredWorld, missing = new Set<string>()): string[] {
  const issues = new Set<string>();
  const assets = world.shared.assets;
  for (const game of Object.values(world.games)) {
    for (const scene of Object.values(game.state.sceneTable.scenes)) {
      const check = (id: string | undefined, type: string, label?: string) => {
        if (!id) return;
        const asset = Object.hasOwn(assets, id) ? assets[id] : undefined;
        if (asset && !missing.has(id) && (asset.storage !== 'remote' || asset.url)) return;
        const name = asset?.name || label || id;
        issues.add(`Сцена «${scene.name}». Не найден ресурс «${name}» (${type}, ${id}).`);
      };
      const track = scene.music?.assetId;
      if (track && !standardTrack(track)) check(track, 'музыка', scene.music.title);
      check(scene.backgroundAssetId, 'фон');
      for (const layer of scene.layers) check(layer.assetId, 'слой', layer.name);
    }
  }
  return [...issues];
}
