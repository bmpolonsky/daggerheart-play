/** @jsxImportSource preact */
import { useEffect } from 'preact/hooks';
import type { BardSnapshot } from '../../../domain/audio/bard';
import { bardService as bard } from '../../../services/serviceRegistry';

export function SceneAudioRuntime({ snapshot, source, offsetMs = 0 }: { snapshot: BardSnapshot; offsetMs?: number; source: string | null }) {
  useEffect(() => () => bard.reset(), []);
  useEffect(() => { bard.applySnapshot(snapshot, offsetMs, source); }, [snapshot, offsetMs, source]);
  return null;
}
