/** @jsxImportSource preact */
import { useMemo, useState } from 'preact/hooks';
import { AudioLines, CloudRain, Flame, Music2, Pause, Play, SlidersHorizontal, Repeat1, SkipBack, SkipForward, Square, Volume2, VolumeX, Wind } from 'lucide-react';
import { useStream } from '../../../../core/hooks/useStream';
import { layerTitles } from '../../../../domain/audio/ambience';
import { AudioLibraryDialog } from '../../../audio/AudioLibraryDialog';
import { standardTrack } from '../../../../domain/audio/standardTracks';
import { bardTracks, layers, timeLabel, trackName } from '../../../../domain/audio/bard';
import type { SceneTableState } from '../../../../domain/rules/types';
import { bardService as bard, p2pSessionService } from '../../../../services/serviceRegistry';
import { Button, ChoiceCard, EmptyState, IconButton, Notice, RangeField, SearchField, SectionHeader, Surface } from '../../../components/common';
import styles from './Bard.module.css';

const icons = { wind: Wind, rain: CloudRain, fire: Flame };

function Volume({ label, value, onChange, showValue }: {
  label: string; value: number; onChange: (value: number) => void; showValue?: boolean;
}) {
  const percent = Math.round(value * 100);
  return <RangeField size="inline" label={label} min={0} max={100} step={1} value={percent}
    title={label + ': ' + percent + '%'} aria-valuetext={percent + '%'} valueLabel={showValue ? percent + '%' : undefined}
    onInput={event => onChange(Number(event.currentTarget.value) / 100)} />;
}

function NowPlaying({ title, count }: { title: string; count: number }) {
  const state = useStream(bard.snapshot$);
  const audio = useStream(bard.playback$);
  const playing = state.startedAtMs !== null;
  const action = playing ? 'Пауза' : 'Играть';
  const status = audio.errors.music ? 'Ошибка' : audio.loading ? 'Загрузка' : !state.assetId ? 'Музыка' : playing ? 'Сейчас играет' : audio.position ? 'На паузе' : 'Выбрано';
  return (
    <Surface className={styles.player} aria-label="Музыка сцены" tone="subtle" padding="none">
      <div className={styles.status}><AudioLines size={15} />{status}</div>
      <strong className={styles.title} title={title}>{title || 'Выберите трек'}</strong>
      <div className={styles.controls}>
        <IconButton size="sm" variant="ghost" aria-label="Предыдущий трек" title="Предыдущий трек" disabled={!count} onClick={() => bard.skip(-1)}><SkipBack size={16} fill="currentColor" /></IconButton>
        <IconButton className={styles.play} variant="primary" aria-label={action} title={action} disabled={!count && !state.assetId} onClick={() => bard.toggleMusic()}>
          {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
        </IconButton>
        <IconButton size="sm" variant="ghost" aria-label="Следующий трек" title="Следующий трек" disabled={!count} onClick={() => bard.skip(1)}><SkipForward size={16} fill="currentColor" /></IconButton>
        <IconButton size="sm" className={styles.repeat} aria-pressed={state.repeat} aria-label="Повтор трека" title="Повтор трека" variant="ghost" onClick={() => bard.toggleRepeat()}><Repeat1 size={17} /></IconButton>
        <div className={styles.musicVolume}><Volume2 size={16} /><Volume label="Громкость музыки" value={state.volume} onChange={v => bard.setVolume('music', v)} /></div>
      </div>
      <div className={styles.timeline}>
        <time>{timeLabel(audio.position)}</time>
        <RangeField size="inline" label="Перемотка" min={0} max={audio.duration || 1} disabled={!audio.duration}
          step="any" value={audio.position} aria-valuetext={timeLabel(audio.position) + ' из ' + timeLabel(audio.duration)}
          onInput={event => bard.seek(Number(event.currentTarget.value))} />
        <time>{timeLabel(audio.duration)}</time>
      </div>
    </Surface>
  );
}

export function SceneMusicControls({ sceneTable }: { sceneTable: SceneTableState }) {
  const state = useStream(bard.snapshot$);
  const output = useStream(bard.playback$);
  const session = useStream(p2pSessionService.session$);
  const [query, setQuery] = useState('');
  const [picker, setPicker] = useState(false);
  const live = sceneTable.scenes[sceneTable.liveSceneId] ?? sceneTable.scenes[sceneTable.sceneOrder[0]];
  const preferred = live?.music.assetId;
  const tracks = useMemo(() => bardTracks(sceneTable.assets, query, sceneTable.bardLibrary, preferred), [sceneTable.assets, query, sceneTable.bardLibrary, preferred]);
  const total = useMemo(() => bardTracks(sceneTable.assets, '', sceneTable.bardLibrary, preferred).length, [sceneTable.assets, sceneTable.bardLibrary, preferred]);
  const selected = state.assetId ? standardTrack(state.assetId) ?? sceneTable.assets[state.assetId] : undefined;
  const mute = output.muted ? 'Включить звук у себя' : 'Выключить звук у себя';
  return (
    <div className={styles.root} role="group" aria-label="Бард">
      <div className={styles.scroll}>
        <SectionHeader className={styles.heading} title={<><Music2 size={19} />Бард</>} actions={<span className={styles.local}>{session.connected && session.transportMode === 'roomstep' ? 'За столом' : 'Локально'}</span>} />
        <NowPlaying title={selected ? trackName(selected.name) : ''} count={total} />
        {(['music', ...layers] as const).map(key => output.errors[key] && (
          <Notice key={key} tone="error" role="alert">{key === 'music' ? 'Музыка' : layerTitles[key]}: {output.errors[key]}
            <Button size="xs" onClick={() => bard.retry(key)}>Повторить</Button>
          </Notice>
        ))}
        <section aria-label="Звуки окружения">
          <SectionHeader className={styles.heading} title="Окружение" />
          <div className={styles.layers}>
            {layers.map(key => {
              const Icon = icons[key];
              const title = layerTitles[key];
              const layer = state.ambience[key];
              const active = layer.startedAtMs !== null;
              return <div key={key} className={styles.layer} data-layer={key}>
                <ChoiceCard selected={active} aria-pressed={active} className={styles.tile} onClick={() => bard.toggleLayer(key)}>
                  <Icon size={21} aria-hidden="true" />{title}
                </ChoiceCard>
                <Volume label={'Громкость слоя: ' + title} value={layer.volume} onChange={v => bard.setVolume(key, v)} />
              </div>;
            })}
          </div>
        </section>
        <section aria-label="Треки" className={styles.tracks}>
          <SectionHeader className={styles.heading} title="Треки" actions={
            <Button size="xs" iconBefore={<SlidersHorizontal size={14} />} onClick={() => setPicker(true)}>Настроить</Button>
          } />
          <SearchField aria-label="Поиск треков" size="sm" placeholder="Поиск треков" value={query} onInput={e => setQuery(e.currentTarget.value)} />
          {!tracks.length && <EmptyState size="sm" title={total ? "Ничего не найдено" : "Выберите треки в фонотеке"} />}
          {tracks.map(asset => {
            const included = standardTrack(asset.id);
            const current = asset.id === state.assetId;
            const playing = current && state.startedAtMs !== null;
            return <ChoiceCard key={asset.id} selected={current} className={styles.track} title={included?.title ?? asset.name}
              aria-label={(playing ? 'Пауза: ' : 'Играть: ') + asset.name}
              onClick={() => current ? bard.toggleMusic() : bard.select(asset.id)}>
              {playing ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
              <span>{trackName(asset.name)}</span>
              {asset.id === preferred ? <small className={styles.local}>Сцена</small> : playing && <AudioLines size={16} />}
            </ChoiceCard>;
          })}
        </section>
      </div>
      <footer className={styles.output}>
        <IconButton size="sm" variant="ghost" aria-label={mute} title={mute} aria-pressed={output.muted} onClick={() => bard.setOutput({ muted: !output.muted })}>
          {output.muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
        </IconButton>
        <Volume label="Громкость у меня" value={output.volume} showValue onChange={volume => bard.setOutput({ volume })} />
        <Button size="xs" noWrap iconBefore={<Square size={12} fill="currentColor" />} onClick={() => bard.stopAll()}>Остановить всё</Button>
      </footer>
      {picker && <AudioLibraryDialog onClose={() => { setPicker(false); setQuery(''); }} />}
    </div>
  );
}
