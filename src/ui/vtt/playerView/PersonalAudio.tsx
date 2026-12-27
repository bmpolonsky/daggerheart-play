import { LoaderCircle, Volume1, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useStream } from '../../../core/hooks/useStream';
import { layers } from '../../../domain/audio/bard';
import { bardService as bard } from '../../../services/serviceRegistry';
import { Button, IconButton, RangeField, Surface } from '../../components/common';
import styles from './PersonalAudio.module.css';

export function PersonalAudio() {
  const state = useStream(bard.snapshot$);
  const output = useStream(bard.playback$);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      root.current?.querySelector('button')?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  const music = state.startedAtMs !== null;
  const active = (['music', ...layers] as const).filter(key =>
    key === 'music' ? music : state.ambience[key].startedAtMs !== null);
  const blocked = active.filter(key => output.errors[key]?.blocked);
  const failed = active.filter(key => output.errors[key] && !output.errors[key]?.blocked);
  const loading = (music && output.loading) || output.loadingLayers.length > 0;
  const quiet = !active.length || state.globalVolume === 0 || active.every(key =>
    (key === 'music' ? state.volume : state.ambience[key].volume) === 0);
  const status = blocked.length ? 'Браузер приостановил звук' : failed.length ? 'Ошибка воспроизведения'
    : loading ? 'Загрузка звука' : quiet ? 'За столом тихо' : 'За столом звучит';
  const silent = output.muted || output.volume === 0;
  const title = status + (silent ? ' — у меня выключено' : '');
  const toggle = silent ? 'Включить звук у себя' : 'Выключить звук у себя';
  const Icon = silent ? VolumeX : quiet ? Volume1 : Volume2;
  const unlock = () => blocked.forEach(key => bard.retry(key));
  const percent = Math.round(output.volume * 100);
  return <div ref={root} className={styles.root}>
    <IconButton size="sm" variant="ghost" className={styles.trigger} title={title}
      aria-label={blocked.length ? 'Включить звук' : 'Звук стола'} aria-description={title}
      aria-expanded={open} onClick={() => {
        if (blocked.length) unlock();
        setOpen(!open);
      }}>
      {loading && !blocked.length && !failed.length ? <LoaderCircle size={16} /> : <Icon size={17} />}
      {blocked.length || failed.length ? <span className={styles.warning} aria-hidden="true">!</span>
        : !quiet && !loading && <span className={styles.dot} aria-hidden="true" />}
    </IconButton>
    {open && <Surface className={styles.popover} aria-label="Личный звук" tone="solid" padding="sm">
      <span role="status" className={styles.status}>{status}</span>
      <strong>Громкость у меня <span>{percent}%</span></strong>
      <div className={styles.row}>
        <IconButton size="sm" variant="ghost" title={toggle} aria-label={toggle} aria-pressed={silent}
          onClick={() => bard.setOutput({ muted: !silent, volume: output.volume || 0.8 })}>
          {silent ? <VolumeX size={16} /> : <Volume2 size={16} />}
        </IconButton>
        <RangeField size="inline" label="Громкость у меня" min={0} max={100} step={1} value={percent}
          aria-valuetext={percent + '%'} onInput={event => bard.setOutput({ volume: Number(event.currentTarget.value) / 100 })} />
      </div>
      {blocked.length > 0 && <Button size="sm" variant="primary" onClick={unlock}>Разрешить звук</Button>}
      {failed.length > 0 && <Button size="sm" onClick={() => failed.forEach(key => bard.retry(key))}>Повторить</Button>}
    </Surface>}
  </div>;
}
