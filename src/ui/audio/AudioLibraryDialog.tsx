import { useEffect, useRef, useState } from 'preact/hooks';
import { Headphones, Pause, Play, Upload, X } from 'lucide-react';
import { audioAccept, normalizeLocalAudio } from '../../core/audio/localAudio';
import { useStream } from '../../core/hooks/useStream';
import { bardTracks, timeLabel } from '../../domain/audio/bard';
import { inLibrary, readBardLibrary } from '../../domain/audio/bardLibrary';
import { standardTrack } from '../../domain/audio/standardTracks';
import { builtinAssets } from '../../domain/tabletop/builtinAssets';
import { acceptsWorldAsset } from '../../domain/tabletop/worldAssets';
import type { MapAsset } from '../../domain/tabletop/types';
import { assetService, gameService, p2pSessionService, sceneTableService } from '../../services/serviceRegistry';
import { Button, Checkbox, Dialog, IconButton, Notice, RangeField, SearchField } from '../components/common';
import styles from './AudioLibraryDialog.module.css';

interface Props {
  onClose: () => void;
  onSelect?: (asset: MapAsset) => void | Promise<void>;
  selectedId?: string;
}

// A single local voice. Never publish a Bard snapshot or register a room source.
function usePreview() {
  const audio = useRef<HTMLAudioElement>(null);
  const token = useRef(0);
  const [track, setTrack] = useState<MapAsset>();
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const node = audio.current!;
    return () => {
      token.current++;
      node.pause();
      if (node.src.startsWith('blob:')) URL.revokeObjectURL(node.src);
      node.removeAttribute('src');
      node.load();
    };
  }, []);

  async function toggle(asset: MapAsset) {
    const node = audio.current!;
    const attempt = ++token.current;
    try {
      if (asset.id !== track?.id || failed || !node.src) {
        node.pause();
        if (node.src.startsWith('blob:')) URL.revokeObjectURL(node.src);
        node.removeAttribute('src');
        node.load();
        setTrack(asset);
        setPlaying(false);
        setFailed(false);
        setTime(0);
        setDuration(0);
        const included = standardTrack(asset.id);
        if (included) node.src = included.url;
        else {
          const blob = await assetService.getBlob(asset.id);
          if (token.current !== attempt) return;
          if (!blob) throw Error();
          node.src = URL.createObjectURL(blob);
        }
      }
      if (node.paused) await node.play();
      else node.pause();
    } catch {
      if (token.current === attempt) setFailed(true);
    }
  }

  function control(asset: MapAsset, footer = false) {
    const active = asset.id === track?.id && playing;
    const label = (active ? 'Приостановить ' : 'Прослушать ') + asset.name;
    return <IconButton variant="ghost" title={label} aria-label={footer ? (active ? 'Пауза прослушивания' : 'Продолжить прослушивание') : label} onClick={() => void toggle(asset)}>
      {active ? <Pause size={16} /> : <Play size={16} />}
    </IconButton>;
  }

  return { control, id: track?.id, footer: <>
    <audio ref={audio} onTimeUpdate={e => setTime(e.currentTarget.currentTime)}
      onLoadedMetadata={e => setDuration(e.currentTarget.duration)}
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
      onError={() => setFailed(true)} />
    {!track && <div className={styles.hint}><Headphones size={15} />Прослушивание слышно только вам</div>}
    {track && <footer className={styles.preview}>
      <div className={styles.line}><Headphones size={16} />Только у вас<strong>{track.name}</strong></div>
      {failed ? <span role="alert">Не удалось прослушать файл</span> :
        <div className={styles.line}>
          <time>{timeLabel(time)}</time>
          <RangeField size="inline" label="Перемотка прослушивания" min={0} max={duration || 1}
            step="any" disabled={!duration} value={time} aria-valuetext={timeLabel(time) + ' из ' + timeLabel(duration)}
            onInput={e => { audio.current!.currentTime = Number(e.currentTarget.value); setTime(audio.current!.currentTime); }} />
          <time>{timeLabel(duration)}</time>
          {control(track, true)}
        </div>}
    </footer>}
  </> };
}

export function AudioLibraryDialog(props: Props) {
  const session = useStream(p2pSessionService.session$);
  if (session.role === 'player') return null;
  return <Library {...props} />;
}

function Library({ onSelect, selectedId, onClose }: Props) {
  const table = useStream(sceneTableService.sceneTable$);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const preview = usePreview();
  const game = gameService.game$.get().id;
  const isCurrent = () => game === gameService.game$.get().id && p2pSessionService.session$.get().role !== 'player';
  const library = table.bardLibrary ?? readBardLibrary(undefined, table.assets);
  const tracks = bardTracks(table.assets, query);
  const count = bardTracks(table.assets, '', library).length;
  const title = onSelect ? 'Выбор файла мира' : 'Фонотека Барда';
  const live = table.scenes[table.liveSceneId] ?? table.scenes[table.sceneOrder[0]];

  async function upload(files: File[]) {
    if (busy) return;
    setBusy(true);
    setError('');
    setQuery('');
    try {
      for (const inputFile of files) {
        const file = await normalizeLocalAudio(inputFile);
        if (!acceptsWorldAsset(file, 'audio')) { setError('Нужен непустой аудиофайл'); continue; }
        const asset = await assetService.saveFile(file, { isCurrent });
        if (!isCurrent()) return;
        if (!onSelect) sceneTableService.setBardTrackEnabled(asset.id, true);
      }
    } catch { setError('Не удалось загрузить файл'); }
    finally { setBusy(false); }
  }

  async function choose(asset: MapAsset) {
    if (!onSelect || busy) return;
    setBusy(true);
    try {
      if (asset.storage === 'indexeddb' && !await assetService.getBlob(asset.id)) throw Error('Файл недоступен на этом устройстве.');
      if (!isCurrent()) return;
      await onSelect(asset);
      onClose();
    } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось выбрать файл'); }
    finally { setBusy(false); }
  }

  return <Dialog aria-label={title} className={styles.dialog} onClose={onClose}
    title={<><strong>{title}</strong>{!onSelect && <div className={styles.summary}>Выбрано для игры: {count}</div>}</>}
    actions={onSelect ? <IconButton variant="ghost" aria-label="Закрыть выбор файла" onClick={onClose}><X size={18} /></IconButton>
      : <Button size="sm" variant="primary" disabled={busy} onClick={onClose}>Готово</Button>}>
    <div className={styles.body} onDragOver={e => e.preventDefault()}
      onDrop={e => { e.preventDefault(); void upload(Array.from(e.dataTransfer?.files ?? [])); }}>
      <div className={styles.line}>
        <SearchField size="sm" aria-label="Найти трек" placeholder="Найти трек" value={query} onInput={e => setQuery(e.currentTarget.value)} />
        <input ref={input} hidden multiple type="file" accept={audioAccept} aria-label="Загрузить файлы мира"
          onChange={e => { void upload(Array.from(e.currentTarget.files ?? [])); e.currentTarget.value = ''; }} />
        <Button size="sm" iconBefore={<Upload size={15} />} disabled={busy} onClick={() => input.current?.click()}>Загрузить</Button>
      </div>
      {error && <Notice tone="error" role="alert">{error}</Notice>}
      <div className={styles.list}>
        {!tracks.length && <p>Треки не найдены</p>}
        {[false, true].map(builtin => {
          const rows = tracks.filter(track => Boolean(standardTrack(track.id)) === builtin);
          return rows.length > 0 && <section key={String(builtin)}>
            <h3>{builtin ? 'Встроенные' : 'Файлы мира'} <span>{rows.length}</span></h3>
            {rows.map(({ id, name }) => {
              const asset = builtin ? builtinAssets[id] : table.assets[id];
              const pinned = !onSelect && live?.music.assetId === id;
              return <div key={id} className={styles.row} title={name} data-active={preview.id === id}>
                {onSelect ? <h4>{name}</h4> :
                  <Checkbox label={name} aria-label={name} boxPosition="start" checked={inLibrary(library, id)}
                    onChange={e => sceneTableService.setBardTrackEnabled(id, e.currentTarget.checked)} />}
                {pinned && <small title="Трек сцены всегда первый в списке Барда">Сцена</small>}
                {preview.control(asset)}
                {onSelect && <Button size="xs" disabled={busy} aria-label={'Выбрать ' + name}
                  onClick={() => void choose(asset)}>{selectedId === id ? 'Выбрано' : 'Выбрать'}</Button>}
              </div>;
            })}
          </section>;
        })}
      </div>
      {preview.footer}
    </div>
  </Dialog>;
}
