/** @jsxImportSource preact */
import { useEffect, useState } from 'preact/hooks';
import { Ellipsis, Maximize, Music2, X, Copy, Eye, LocateFixed, RotateCcw, RotateCw, Trash2 } from 'lucide-react';
import { useStream } from '../../../../core/hooks/useStream';
import type { SceneTableState } from '../../../../domain/rules/types';
import type { MapAsset } from '../../../../domain/tabletop/types';
import { DEFAULT_SCENE_HEIGHT, DEFAULT_SCENE_WIDTH } from '../../../../domain/tabletop/logic';
import { buildPlayerTokens, type PlayerViewToken } from '../../../../domain/tabletop/playerView';
import {
  DEFAULT_SCENE_BACKGROUND_FRAMING,
  MAX_SCENE_BACKGROUND_ZOOM,
  MIN_SCENE_BACKGROUND_ZOOM,
  normalizeSceneBackgroundFraming,
  sceneBackgroundTransform
} from '../../../../domain/tabletop/sceneBackground';
import { assetService, characterService, encounterService, preparedActorService, sceneTableService, tabletopService } from '../../../../services/serviceRegistry';
import {
  ActionMenu, Badge, Dialog, Button,
  Checkbox,
  ConfirmDialog,
  WorldAssetPickerDialog,
  IconButton,
  ImageFilePicker,
  RangeField,
  SectionHeader,
  SelectField,
  TextField,
  Toolbar, SegmentedControl
} from '../../../components/common';
import { WeatherLayer } from '../../../art/WeatherLayer';
import { sceneWeather, SCENE_WEATHER, type SceneWeather } from '../../../../domain/tabletop/sceneWeather';
import { defaultSceneImageUrl } from '../../../../domain/tabletop/defaultArt';
import { publicAssetUrl } from '../../../../domain/content/publicAssets';
import { cssImageUrl } from '../helpers';

export function SceneEditorRow({
  scene,
  assets,
  canDelete,
  isActive,
  liveName, isLive
}: {
  scene: SceneTableState['scenes'][string];
  assets: Record<string, MapAsset>;
  canDelete: boolean;
  isActive: boolean;
  liveName?: string;
  isLive: boolean;
}) {
  const [backgroundObjectUrl, setBackgroundObjectUrl] = useState<string | null>(null);
  const [draftWeather, setDraftWeather] = useState<SceneWeather | null>(null);
  const savedWeather = sceneWeather(scene.weather);
  const weather = draftWeather ?? savedWeather;
  const [zoom, setZoom] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const [musicOpen, setMusicOpen] = useState(false);
  const [panel, setPanel] = useState('map');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const characters = useStream(characterService.characters$);
  const encounter = useStream(encounterService.encounter$);

  useEffect(() => {
    if (!scene.backgroundAssetId) {
      setBackgroundObjectUrl(null);
      return;
    }
    const asset = assets[scene.backgroundAssetId];
    if (asset?.storage === 'remote') {
      setBackgroundObjectUrl(asset.url ?? null);
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    void assetService.getObjectUrl(scene.backgroundAssetId).then((url) => {
      objectUrl = url;
      if (cancelled) {
        if (url) URL.revokeObjectURL(url);
        return;
      }
      setBackgroundObjectUrl(url);
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [assets, scene.backgroundAssetId]);

  const selectBackgroundAsset = (asset: MapAsset) => {
    sceneTableService.updateScene(scene.id, {
      backgroundAssetId: asset.storage === 'remote' ? undefined : asset.id,
      backgroundUrl: asset.storage === 'remote' ? asset.url ?? '' : '',
      backgroundFraming: { ...DEFAULT_SCENE_BACKGROUND_FRAMING }
    });
  };

  const selectBackgroundImage = async (file: File) => selectBackgroundAsset(await assetService.saveFile(file));
  const selectMusicAsset = (asset: MapAsset) => {
    sceneTableService.setSceneMusicTrack(scene.id, { assetId: asset.id, sourceUrl: '', title: asset.name });
  };
  const clearBackgroundImage = () => {
    sceneTableService.updateScene(scene.id, { backgroundAssetId: undefined, backgroundUrl: '' });
  };
  const clearMusicFile = () => {
    sceneTableService.setSceneMusicTrack(scene.id, { sourceUrl: '', title: '' });
  };
  const previewUrl = backgroundObjectUrl || publicAssetUrl(scene.backgroundUrl);
  const previewImage = previewUrl || publicAssetUrl(defaultSceneImageUrl(scene));
  const previewTokens = buildPlayerTokens(scene.tokens, characters.entities, encounter, 'gm');
  const backgroundFraming = normalizeSceneBackgroundFraming(scene.backgroundFraming);
  const hasTrack = Boolean(scene.music.assetId || scene.music.sourceUrl || scene.music.title);
  const publishScene = () => {
    if (draftWeather !== null) {
      sceneTableService.updateScene(scene.id, { weather });
      setDraftWeather(null);
    }
    tabletopService.showScene(scene.id);
  };
  const updateBackgroundFraming = (patch: Partial<typeof backgroundFraming>) => {
    sceneTableService.updateScene(scene.id, {
      backgroundFraming: normalizeSceneBackgroundFraming({ ...backgroundFraming, ...patch })
    });
  };
  const framingIsCustom = backgroundFraming.zoom !== DEFAULT_SCENE_BACKGROUND_FRAMING.zoom
    || backgroundFraming.offsetX !== DEFAULT_SCENE_BACKGROUND_FRAMING.offsetX
    || backgroundFraming.offsetY !== DEFAULT_SCENE_BACKGROUND_FRAMING.offsetY
    || backgroundFraming.rotation !== DEFAULT_SCENE_BACKGROUND_FRAMING.rotation;

  return (
    <section className="player-tools-detail-editor player-tools-scene-editor" aria-label={`Редактор сцены ${scene.name}`}>
      <SectionHeader
        title={scene.name || 'Без названия'}
        actions={<ActionMenu ariaLabel="Действия сцены" items={[
          { id: 'copy', label: 'Копия', icon: <Copy size={16} />, onSelect: () => preparedActorService.duplicateScene(scene.id) },
          { id: 'delete', label: 'Удалить сцену', disabled: !canDelete, icon: <Trash2 size={16} />, onSelect: () => setDeleteOpen(true) }
        ]} renderTrigger={props => <IconButton {...props} aria-label="Действия сцены"><Ellipsis size={18} /></IconButton>} />}
      />
      <div className="workspace-state">
        <Badge tone={isLive ? 'success' : 'gold'}>{isLive ? (isActive ? 'У игроков / Рабочая' : 'У игроков') : isActive ? 'Рабочая' : 'Подготовка'}</Badge>
        {!isLive && liveName && <span>У игроков сейчас «{liveName}»</span>}
      </div>
      {(!isLive || !isActive) && <Toolbar className="scene-publish" aria-label="Показ сцены">
            {!isActive && (
              <Button
                variant="secondary"
                size="sm"
                title="Добавлять персонажей и противников на эту сцену, не переключая экран игроков"
                iconBefore={<LocateFixed size={15} aria-hidden="true" />}
                onClick={() => sceneTableService.setActiveScene(scene.id)}
              >
                Сделать рабочей
              </Button>
            )}
            {!isLive && <Button variant="primary" size="sm" iconBefore={<Eye size={15} />} onClick={publishScene}>Показать игрокам</Button>}
      </Toolbar>}
      {expanded && <Dialog onClose={() => setExpanded(false)} className="scene-full" aria-label="Просмотр сцены">
        <SectionHeader title={scene.name} actions={<IconButton aria-label="Закрыть просмотр" onClick={() => setExpanded(false)}><X size={20} /></IconButton>} />
        <div className="scene-zoom-area" tabIndex={0} aria-label="Карта с прокруткой">
          <div style={{width: `${zoom * 100}%`}}>
            <SceneDisplayPreview imageUrl={previewImage} scene={scene} tokens={previewTokens} weather={weather} />
          </div>
        </div>
        <RangeField label="Увеличение просмотра" min={1} max={3} step={0.1} value={zoom} valueLabel={Math.round(zoom*100)+'%'}
          onInput={event => setZoom(event.currentTarget.valueAsNumber)} />
      </Dialog>}
      <div className="player-tools-scene-editor__workspace">
        <div className="player-tools-scene-visual">
          <ImageFilePicker
            hideLabel className="player-tools-scene-preview"
            label={scene.mode === 'tactical' ? 'Карта поля' : 'Фон сцены'}
            imageUrl={previewUrl}
            aspectRatio="16 / 9"
            previewContent={<SceneDisplayPreview imageUrl={previewImage} scene={scene} tokens={previewTokens} weather={weather} />}
            onFileSelect={selectBackgroundImage}
            onAssetSelect={selectBackgroundAsset}
            selectedAssetId={scene.backgroundAssetId}
            onClear={scene.backgroundAssetId || previewUrl ? clearBackgroundImage : undefined}
          />
          <IconButton className="scene-expand" aria-label="Увеличить карту" title="Увеличить карту" onClick={() => setExpanded(true)}><Maximize size={16} /></IconButton>
        </div>
          <section className="scene-identity" aria-label="Основное">
            <TextField label="Название" value={scene.name} onInput={(event) => sceneTableService.updateScene(scene.id, { name: event.currentTarget.value })} />
            <TextField label="Подзаголовок" value={scene.subtitle} placeholder="Короткая строка для игроков" onInput={(event) => sceneTableService.updateScene(scene.id, { subtitle: event.currentTarget.value })} />
          </section>
        <div className="player-tools-scene-editor__fields">
          <SegmentedControl label="Параметры сцены" tone="gold" layout="equal" value={panel} onChange={setPanel}
            options={[{ value: 'map', label: 'Карта' }, { value: 'effect', label: draftWeather === null ? 'Эффект' : 'Эффект *' }, { value: 'music', label: 'Музыка' }]} />
          {panel === 'effect' && <div className="scene-effect-fields">
          <SelectField label="Эффект сцены" value={weather} onChange={(event) => {
            const next = sceneWeather(event.currentTarget.value);
            setDraftWeather(next === savedWeather ? null : next);
          }}>
            {SCENE_WEATHER.map(({ value, label }) => <option value={value} key={value}>{label}</option>)}
          </SelectField>
          {draftWeather !== null && (
            <Toolbar aria-label="Предпросмотр эффекта">
              <Button size="sm" variant="ghost" onClick={() => setDraftWeather(null)}>Отмена</Button>
              <Button size="sm" variant="primary" onClick={() => {
                sceneTableService.updateScene(scene.id, { weather });
                setDraftWeather(null);
              }}>{isLive ? 'Применить для всех' : 'Сохранить эффект'}</Button>
            </Toolbar>
          )}
          </div>}
          {panel === 'map' && <>
          <section className="player-tools-scene-editor__section" aria-label="Изображение">

            <div className="player-tools-scene-framing">
              <SelectField
                label="Привязка"
                hint={scene.mode === 'tactical'
                  ? 'Масштабируется и сдвигается вместе с полем, сохраняя положение относительно токенов.'
                  : 'Положение не меняется при открытии и закрытии боковых панелей.'}
                value={scene.mode}
                onChange={(event) => sceneTableService.updateScene(scene.id, {
                  mode: event.currentTarget.value === 'tactical' ? 'tactical' : 'scene'
                })}
              >
                <option value="scene">К экрану</option>
                <option value="tactical">К полю с токенами</option>
              </SelectField>
              {scene.mode === 'tactical' && (
                <div className="player-tools-scene-overflow-setting">
                  <Checkbox
                    size="sm"
                    boxPosition="start"
                    label="Токены за пределами поля"
                    aria-describedby={scene.allowTokenOverflow ? `scene-${scene.id}-token-overflow-hint` : undefined}
                    checked={scene.allowTokenOverflow}
                    onChange={(event) => sceneTableService.updateScene(scene.id, {
                      allowTokenOverflow: event.currentTarget.checked
                    })}
                  />
                  {scene.allowTokenOverflow && (
                    <small
                      id={`scene-${scene.id}-token-overflow-hint`}
                    className="player-tools-scene-overflow-hint"
                  >
                      Такие токены могут оказаться под интерфейсом или за границами экрана.
                  </small>
                  )}
                </div>
              )}
              {previewUrl && (
                <div className="player-tools-scene-framing__frame">
                  <div className="player-tools-scene-framing__sliders">
                    <RangeField
                      label="Масштаб"
                      aria-label="Масштаб фона"
                      min={MIN_SCENE_BACKGROUND_ZOOM}
                      max={MAX_SCENE_BACKGROUND_ZOOM}
                      step={0.05}
                      value={backgroundFraming.zoom}
                      valueLabel={`${Math.round(backgroundFraming.zoom * 100)}%`}
                      size="default"
                      onInput={(event) => updateBackgroundFraming({ zoom: event.currentTarget.valueAsNumber })}
                    />
                    <RangeField
                      label="По горизонтали"
                      aria-label="Положение фона по горизонтали"
                      min={-1}
                      max={1}
                      step={0.05}
                      value={backgroundFraming.offsetX}
                      valueLabel={framingOffsetLabel(backgroundFraming.offsetX, '←', '→')}
                      size="default"
                      onInput={(event) => updateBackgroundFraming({ offsetX: event.currentTarget.valueAsNumber })}
                    />
                    <RangeField
                      label="По вертикали"
                      aria-label="Положение фона по вертикали"
                      min={-1}
                      max={1}
                      step={0.05}
                      value={backgroundFraming.offsetY}
                      valueLabel={framingOffsetLabel(backgroundFraming.offsetY, '↑', '↓')}
                      size="default"
                      onInput={(event) => updateBackgroundFraming({ offsetY: event.currentTarget.valueAsNumber })}
                    />
                  </div>
                  <Toolbar className="player-tools-scene-framing__actions" aria-label="Поворот и сброс изображения">
                    <Button
                      variant="ghost"
                      size="xs"
                      type="button"
                      iconBefore={<RotateCw size={13} aria-hidden="true" />}
                      onClick={() => updateBackgroundFraming({
                        rotation: normalizeSceneBackgroundFraming({ rotation: backgroundFraming.rotation + 90 }).rotation
                      })}
                    >
                      Повернуть на 90°
                    </Button>
                    {framingIsCustom && (
                      <Button
                        variant="ghost"
                        size="xs"
                        type="button"
                        iconBefore={<RotateCcw size={13} aria-hidden="true" />}
                        onClick={() => updateBackgroundFraming({
                          ...DEFAULT_SCENE_BACKGROUND_FRAMING
                        })}
                      >
                        Сбросить
                      </Button>
                    )}
                  </Toolbar>
                </div>
              )}
            </div>
          </section>
          </>}
          {panel === 'music' && <section className="player-tools-scene-editor__section" aria-label="Музыка">
            {hasTrack && <strong className="scene-track-name">{scene.music.title || 'Трек сцены'}</strong>}
            <Toolbar className="scene-track-actions" aria-label="Трек сцены">
              <Button size="action" aria-haspopup="dialog" iconBefore={<Music2 size={16} aria-hidden="true" />}
                onClick={() => setMusicOpen(true)}>
                {hasTrack ? 'Сменить трек' : 'Выбрать трек'}
              </Button>
              {hasTrack && <IconButton aria-label="Убрать трек" title="Убрать трек" onClick={clearMusicFile}>
                <X size={18} aria-hidden="true" />
              </IconButton>}
            </Toolbar>
            {musicOpen && <WorldAssetPickerDialog kind="audio" selectedId={scene.music.assetId}
              onSelect={selectMusicAsset} onClose={() => setMusicOpen(false)} />}
          </section>}
        </div>
      </div>
      {deleteOpen && (
        <ConfirmDialog
          title={`Удалить сцену «${scene.name || 'Без названия'}»?`}
          body="Сцена и размещённые на ней токены будут удалены. Это действие нельзя отменить."
          onCancel={() => setDeleteOpen(false)}
          onConfirm={() => {
            setDeleteOpen(false);
            preparedActorService.deleteScene(scene.id);
          }}
        />
      )}
    </section>
  );
}

function framingOffsetLabel(value: number, negative: string, positive: string): string {
  if (Math.abs(value) < 0.001) return '0%';
  return `${value < 0 ? negative : positive} ${Math.round(Math.abs(value) * 100)}%`;
}

function SceneDisplayPreview({
  imageUrl,
  scene,
  weather,
  tokens
}: {
  weather: SceneWeather;
  imageUrl: string;
  scene: SceneTableState['scenes'][string];
  tokens: PlayerViewToken[];
}) {
  const framing = normalizeSceneBackgroundFraming(scene.backgroundFraming);
  const imageStyle = {
    backgroundImage: `url("${cssImageUrl(imageUrl)}")`,
    backgroundSize: 'contain',
    transform: sceneBackgroundTransform(framing)
  };

  return (
    <div className={`player-tools-scene-display-preview player-tools-scene-display-preview--${scene.mode}`} aria-hidden="true">
      {scene.mode === 'scene' && <div className="player-tools-scene-display-preview__image" style={imageStyle} />}
      {scene.mode === 'scene' && <WeatherLayer weather={weather} />}
      <div className="player-tools-scene-display-preview__board">
        {scene.mode === 'tactical' && <div className="player-tools-scene-display-preview__image" style={imageStyle} />}
        {scene.mode === 'tactical' && <WeatherLayer weather={weather} />}
        {tokens.map((token) => (
          <i
            className={`player-tools-scene-display-preview__token player-tools-scene-display-preview__token--${token.kind}`}
            key={token.id}
            style={{
              left: `${(token.x / DEFAULT_SCENE_WIDTH) * 100}%`,
              top: `${(token.y / DEFAULT_SCENE_HEIGHT) * 100}%`,
              width: `${Math.max(4, (token.width / DEFAULT_SCENE_WIDTH) * 100)}%`
            }}
          >{token.name.slice(0,1)}</i>
        ))}
      </div>

    </div>
  );
}
