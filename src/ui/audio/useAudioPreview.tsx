import { useEffect, useRef, useState } from 'preact/hooks';
import { Headphones, Pause, Play } from 'lucide-react';
import { timeLabel } from '../../domain/audio/bard';
import { standardTrack } from '../../domain/audio/standardTracks';
import type { MapAsset } from '../../domain/tabletop/types';
import { assetService } from '../../services/serviceRegistry';
import { IconButton } from '../components/common/IconButton';
import { RangeField } from '../components/common/RangeField';
import styles from './AudioPreview.module.css';

function release(node: HTMLAudioElement) {
  node.pause();
  if (node.src.startsWith('blob:')) URL.revokeObjectURL(node.src);
  node.removeAttribute('src');
  node.load();
}

// A single local voice. Never publish a Bard snapshot or register a room source.
export function useAudioPreview(showHint = false) {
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
      release(node);
    };
  }, []);

  async function toggle(asset: MapAsset) {
    const node = audio.current!;
    const attempt = ++token.current;
    try {
      if (asset.id !== track?.id || failed || !node.src) {
        release(node);
        setTrack(asset);
        setPlaying(false);
        setFailed(false);
        setTime(0);
        setDuration(0);
        const included = standardTrack(asset.id);
        if (included) node.src = included.url;
        else if (asset.storage === 'remote' && asset.url) node.src = asset.url;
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
    return <IconButton variant={footer ? 'ghost' : 'secondary'} size="action" title={label} aria-label={footer ? (active ? 'Пауза прослушивания' : 'Продолжить прослушивание') : label} onClick={() => void toggle(asset)}>
      {active ? <Pause size={16} /> : <Play size={16} />}
    </IconButton>;
  }

  function stop(id: string) {
    if (id !== track?.id || !audio.current) return;
    token.current++;
    release(audio.current);
    setTrack(undefined);
    setPlaying(false);
  }

  return { control, stop, id: track?.id, footer: <>
    <audio ref={audio} onTimeUpdate={e => setTime(e.currentTarget.currentTime)}
      onLoadedMetadata={e => setDuration(e.currentTarget.duration)}
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
      onError={() => setFailed(true)} />
    {!track && showHint && <div className={styles.hint}><Headphones size={15} />Прослушивание слышно только вам</div>}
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
