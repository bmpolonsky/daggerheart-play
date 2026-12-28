/** @jsxImportSource preact */
import { Clapperboard } from 'lucide-react';
import { useEffect, useState } from 'preact/hooks';
import type { SceneTableState } from '../../../../domain/rules/types';
import { sceneTableService } from '../../../../services/serviceRegistry';
import { AssetImage, WorkspaceBrowser } from '../../../components/common';
import { EmptyState } from '../../../components/common/EmptyState';
import { ListItem } from '../../../components/common/ListItem';
import { publicAssetUrl } from '../../../../domain/content/publicAssets';
import { SceneEditorRow } from './SceneEditorRow';

export function SharedToolsScenesTab({
  sceneTable
}: {
  sceneTable: SceneTableState;
}) {
  const scenes = sceneTable.sceneOrder.map((id) => sceneTable.scenes[id]).filter(Boolean);
  const [selectedSceneId, setSelectedSceneId] = useState(sceneTable.activeSceneId || scenes[0]?.id || '');
  const selectedScene = sceneTable.scenes[selectedSceneId] ?? scenes[0] ?? null;

  useEffect(() => {
    if (selectedSceneId && sceneTable.scenes[selectedSceneId]) return;
    setSelectedSceneId(sceneTable.activeSceneId || scenes[0]?.id || '');
  }, [sceneTable.activeSceneId, sceneTable.scenes, scenes, selectedSceneId]);

  const createScene = () => {
    const scene = sceneTableService.createScene({ name: `Сцена ${scenes.length + 1}` });
    setSelectedSceneId(scene.id);
  };

  const selectScene = (sceneId: string) => {
    setSelectedSceneId(sceneId);
  };

  return (
    <section className="player-tools-section player-tools-scenes-section">
      <WorkspaceBrowser title="Сцены" createLabel="Новая сцена" onCreate={createScene}
        selected={selectedScene?.id} back="Все сцены" list={open => (
        <nav className="player-tools-master-detail__list" aria-label="Список сцен">
          {scenes.map((scene) => (
            <ListItem
              className={selectedScene?.id === scene.id ? 'dh-is-selected' : ''}
              key={scene.id}
              title={scene.name || 'Без названия'}
              subtitle={[sceneTable.liveSceneId === scene.id && 'У игроков', sceneTable.activeSceneId === scene.id && 'Рабочая', scene.music.title].filter(Boolean).join(' / ')}
              leftAccessory={scene.backgroundAssetId || scene.backgroundUrl
                ? <AssetImage className="scene-index-art" src={scene.backgroundAssetId ? `asset:${scene.backgroundAssetId}` : publicAssetUrl(scene.backgroundUrl)} alt="" />
                : <Clapperboard size={17} aria-hidden="true" />}
              onClick={() => { selectScene(scene.id); open(); }}
            />
          ))}
        </nav>
      )}>
          {selectedScene ? (
            <SceneEditorRow
              key={selectedScene.id}
              scene={selectedScene}
              assets={sceneTable.assets}
              canDelete={scenes.length > 1}
              isActive={sceneTable.activeSceneId === selectedScene.id}
              liveName={sceneTable.scenes[sceneTable.liveSceneId ?? '']?.name}
              isLive={sceneTable.liveSceneId === selectedScene.id}
            />
          ) : (
            <EmptyState tone="transparent" icon={<Clapperboard size={20} />} title="Создайте первую сцену" />
          )}
      </WorkspaceBrowser>
    </section>
  );
}
