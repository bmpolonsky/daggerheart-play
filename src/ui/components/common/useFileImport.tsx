import { useEffect, useRef, useState } from 'preact/hooks';
import { normalizeLocalAudio } from '../../../core/audio/localAudio';
import { acceptsWorldAsset, type WorldAssetFilter } from '../../../domain/tabletop/worldAssets';
import type { MapAsset } from '../../../domain/tabletop/types';
import { assetService, gameService, p2pSessionService, persistenceService } from '../../../services/serviceRegistry';
import { Button } from './Button';
import styles from './FileImport.module.css';

const worldId = () => persistenceService.storedWorlds$.get().find(world => world.active)?.id;

// A batch belongs to its opening editor. Keep completed files on cancellation,
// discard any in-flight write and never advance the queue into another world.
export function useFileImport() {
  const job = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<{ name: string; index: number; total: number; percent: number }>();
  useEffect(() => () => job.current?.abort(), []);

  async function run(files: File[], kind: WorldAssetFilter, saved?: (asset: MapAsset) => void) {
    if (!files.length || job.current) return;
    const controller = job.current = new AbortController();
    const signal = controller.signal;
    const game = gameService.game$.get().id;
    let world = worldId();
    const current = () => !signal.aborted && gameService.game$.get().id === game &&
      (!world || world === worldId()) && p2pSessionService.session$.get().role !== 'player';
    function check() {
      world ??= worldId();
      if (!current()) controller.abort();
    }
    const unsubs = [gameService.game$.subscribe(check), persistenceService.storedWorlds$.subscribe(check),
      p2pSessionService.session$.subscribe(check)];
    const failed: string[] = [];
    let imported = 0;
    try {
      for (const [index, input] of files.entries()) {
        if (!current()) break;
        const report = (fraction: number) => {
          if (!signal.aborted) setProgress({ name: input.name, index: index + 1, total: files.length, percent: Math.floor(fraction * 100) });
        };
        report(0);
        try {
          const file = await normalizeLocalAudio(input);
          if (!current()) break;
          if (!acceptsWorldAsset(file, kind)) { failed.push(file.name); continue; }
          const asset = await assetService.saveFile(file, {
            isCurrent: current, optimizationSignal: signal, onProgress: report,
            reuseIdentical: file.type.startsWith('audio/')
          });
          if (!current()) break;
          saved?.(asset);
          imported++;
        } catch {
          if (!current()) break;
          failed.push(input.name);
        }
      }
      return { imported, failed, cancelled: !current() };
    } finally {
      unsubs.forEach(unsubscribe => unsubscribe());
      job.current = null;
      setProgress(undefined);
    }
  }

  const indicator = progress && <div className={styles.row}>
    <div className={styles.info}>
      <div className={styles.caption}>
        {progress.total > 1 && <span>{progress.index} / {progress.total}</span>}
        <span className={styles.name} title={progress.name}>{progress.name}</span>
        <span>{progress.percent >= 97 ? 'Сохранение…' : progress.percent ? progress.percent + '%' : 'Подготовка…'}</span>
      </div>
      <progress aria-label="Импорт файла" max={100} value={progress.percent || undefined} />
    </div>
    <Button size="sm" variant="ghost" aria-label="Отменить импорт" onClick={() => job.current?.abort()}>Отменить</Button>
  </div>;
  return { run, indicator };
}
