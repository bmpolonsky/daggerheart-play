/** @jsxImportSource preact */
import type { SceneTableState } from "../../../../domain/rules/types";
import { SceneThumbnail } from "../SceneThumbnail";
import { ChoiceCard } from "../../../components/common";

export function LiveSceneSwitcher({ sceneTable, onPreview }: { sceneTable: SceneTableState; onPreview: (id: string) => void }) {
  const scenes = sceneTable.sceneOrder.map((id) => sceneTable.scenes[id]).filter(Boolean);
  if (scenes.length === 0) return null;
  return (
    <section className="player-scene-switcher" aria-label="Смена сцены">
      {scenes.map((scene) => (
        <ChoiceCard
          selected={sceneTable.activeSceneId === scene.id}
          aria-pressed={sceneTable.activeSceneId === scene.id}
          aria-label={`Посмотреть сцену «${scene.name}»`}
          key={scene.id}
          onClick={() => onPreview(scene.id)}
        >
          <SceneThumbnail scene={scene} assets={sceneTable.assets} />
          <span className="player-scene-switcher__label">
            <strong>{scene.name || 'Без названия'}</strong>
            {sceneTable.liveSceneId === scene.id && <small>У игроков</small>}
            {sceneTable.liveSceneId !== scene.id && sceneTable.activeSceneId === scene.id && <small className="player-scene-switcher__preview">Предпросмотр</small>}
          </span>
        </ChoiceCard>
      ))}
    </section>
  );
}
