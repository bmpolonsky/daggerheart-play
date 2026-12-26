/** @jsxImportSource preact */
import { FileAudio, Pause, Play, Square } from 'lucide-react';
import type { SceneTableState } from '../../../../domain/rules/types';
import { assetService, audioService, sceneTableService } from '../../../../services/serviceRegistry';
import { Button, FilePicker, RangeField, Surface } from '../../../components/common';

export function SceneMusicControls({ sceneTable }: { sceneTable: SceneTableState }) {
  const scene = sceneTable.scenes[sceneTable.liveSceneId] ?? sceneTable.scenes[sceneTable.activeSceneId] ?? null;
  if (!scene) return null;

  const hasMusicFile = Boolean(scene.music.sourceUrl || scene.music.assetId);
  const musicTitle = scene.music.title || 'Файл не выбран';
  const toggleSceneMusic = () => {
    if (scene.music.playing) {
      sceneTableService.pauseSceneMusic(scene.id, audioService.getSceneMusicPosition());
      return;
    }
    sceneTableService.playSceneMusic(scene.id);
  };

  return (
    <div className="player-scene-audio">
      <Surface as="section" tone="subtle" padding="sm" className="player-scene-audio__block" aria-label="Музыка сцены">
        <div className="player-scene-audio__header">
          <FileAudio size={16} aria-hidden="true" />
          <div>
            <strong>Музыка сцены</strong>
            <span title={musicTitle}>{musicTitle}</span>
          </div>
        </div>
        <FilePicker
          label="Трек"
          accept="audio/*"
          valueLabel={hasMusicFile ? musicTitle : ''}
          emptyLabel="Выбрать трек"
          icon="music"
          onFileSelect={async file => {
            if (!file) return;
            const asset = await assetService.saveFile(file);
            sceneTableService.setSceneMusicTrack(scene.id, { assetId: asset.id, sourceUrl: '', title: file.name });
          }}
          onClear={() => sceneTableService.setSceneMusicTrack(scene.id, { sourceUrl: '', title: '' })}
        />
        <div className="player-scene-audio__controls" aria-label="Управление музыкой сцены">
          <Button
            size="sm"
            variant="secondary"
            type="button"
            disabled={!hasMusicFile}
            title={scene.music.playing ? 'Пауза' : 'Играть'}
            onClick={toggleSceneMusic}
            iconBefore={scene.music.playing ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
          >
            {scene.music.playing ? 'Пауза' : 'Играть'}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            type="button"
            disabled={!hasMusicFile}
            title="Остановить"
            onClick={() => sceneTableService.stopSceneMusic(scene.id)}
            iconBefore={<Square size={14} aria-hidden="true" />}
          >
            Стоп
          </Button>
        </div>
        <RangeField
          className="player-scene-audio__volume"
          label="Громкость"
          valueLabel={`${Math.round(scene.music.volume * 100)}%`}
          min="0"
          max="1"
          step="0.01"
          value={scene.music.volume}
          disabled={!hasMusicFile}
          aria-label="Громкость музыки сцены"
          onInput={(event) => sceneTableService.setSceneMusicVolume(scene.id, Number(event.currentTarget.value))}
        />
      </Surface>
    </div>
  );
}
