/** @jsxImportSource preact */
import { useEffect, useState } from 'preact/hooks';
import { Eye, EyeOff, Undo2 } from 'lucide-react';
import type { PlayerViewScene } from '../../../domain/tabletop/playerView';
import { sceneTableService, tabletopService } from '../../../services/serviceRegistry';
import { Button, IconButton, Toolbar } from '../../components/common';
import styles from './SceneCaption.module.css';

export function SceneCaption({ scene, liveId }: { scene: PlayerViewScene; liveId: string }) {
  const preview = scene.id !== liveId;
  const [shown, setShown] = useState(true);
  useEffect(() => {
    if (preview) return;
    setShown(true);
    const timeout = window.setTimeout(() => setShown(false), 3000);
    return () => window.clearTimeout(timeout);
  }, [preview]);

  if (!preview && !shown) return null;
  return (
    <div role="group" className={styles.caption} aria-label={preview ? 'Предпросмотр сцены' : 'Текущая сцена'}>
      <div role="status" className={styles.heading}>
        {preview && <span className={styles.context}><EyeOff size={13} aria-hidden="true" />Предпросмотр</span>}
        <strong className={styles.name} title={scene.name}>{scene.name || 'Без названия'}</strong>
      </div>
      {preview && (
        <Toolbar className={styles.actions} aria-label="Управление предпросмотром">
          <Button size="sm" variant="primary" iconBefore={<Eye size={14} />} onClick={() => tabletopService.showScene(scene.id)}>
            Показать игрокам
          </Button>
          <IconButton title="Вернуться к сцене игроков" aria-label="Вернуться к сцене игроков" size="sm" onClick={() => sceneTableService.setActiveScene(liveId)}>
            <Undo2 size={16} aria-hidden="true" />
          </IconButton>
        </Toolbar>
      )}
    </div>
  );
}
