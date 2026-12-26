/** @jsxImportSource preact */
import { useEffect } from 'preact/hooks';
import { Volume2, VolumeX } from 'lucide-react';
import { useStream } from '../../../core/hooks/useStream';
import { layers, type BardSnapshot } from '../../../domain/audio/bard';
import { bardService as bard } from '../../../services/serviceRegistry';
import { Button, IconButton, RangeField } from '../../components/common';

export function SceneAudioRuntime({ snapshot, source, offsetMs = 0 }: { snapshot: BardSnapshot; offsetMs?: number; source: string | null }) {
  const output = useStream(bard.playback$);
  useEffect(() => () => bard.reset(), []);
  useEffect(() => { bard.applySnapshot(snapshot, offsetMs, source); }, [snapshot, offsetMs, source]);
  const active = snapshot.assetId || layers.some(key => snapshot.ambience[key].startedAtMs !== null);
  if (!active) return null;
  const failed = (['music', ...layers] as const).filter(key => output.errors[key]);
  const mute = output.muted ? 'Включить звук у себя' : 'Выключить звук у себя';
  return (
    <aside className="scene-audio-runtime" aria-label="Звук стола">
      <IconButton size="sm" variant="ghost" aria-label={mute} title={mute} onClick={() => bard.setOutput({ muted: !output.muted })}>
        {output.muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
      </IconButton>
      <RangeField size="inline" label="Громкость у меня" min={0} max={100} step={1} value={Math.round(output.volume * 100)}
        onInput={event => bard.setOutput({ volume: Number(event.currentTarget.value) / 100 })} />
      {output.loading && <span className="scene-audio-runtime__message" role="status">Загрузка</span>}
      {failed.length > 0 && <Button size="sm" variant="primary" noWrap title={output.errors[failed[0]]}
        onClick={() => failed.forEach(key => bard.retry(key))}>{output.decodeFailed ? 'Повторить' : 'Включить звук'}</Button>}
    </aside>
  );
}
