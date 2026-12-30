/** @jsxImportSource preact */
import { useEffect, useState } from 'preact/hooks';
import { useStream } from '../../../core/hooks/useStream';
import {
  tableConnectionPresentation,
  type SessionIdentity,
  type TableSessionContext
} from '../../../domain/p2p/sessionPresentation';
import { Button, ProgressBar } from '../../components/common';
import { p2pSessionService } from '../../../services/serviceRegistry';

const INITIAL_SNAPSHOT_OVERLAY_TIMEOUT_MS = 5000;

export function PlayerConnectionStatus({
  context,
  hasCharacter,
  selectedParticipantId,
  storedSession
}: {
  context: TableSessionContext;
  hasCharacter: boolean;
  selectedParticipantId: string | null;
  storedSession: SessionIdentity | null;
}) {
  const p2pSession = useStream(p2pSessionService.session$);
  const media = useStream(p2pSessionService.mediaPreloader.progress$);
  const [hideMediaNotice, setHideMediaNotice] = useState(false);
  const [initialSnapshotWaitExpired, setInitialSnapshotWaitExpired] = useState(false);
  const presentation = tableConnectionPresentation({
    context,
    liveSession: p2pSession,
    storedSession,
    selectedParticipantId,
    hasCharacter,
    initialWaitDelayed: initialSnapshotWaitExpired
  });
  const waitingForInitialSnapshot = presentation.phase === 'restoring';

  useEffect(() => {
    setInitialSnapshotWaitExpired(false);
    if (!waitingForInitialSnapshot) return;
    const timeoutId = window.setTimeout(() => setInitialSnapshotWaitExpired(true), INITIAL_SNAPSHOT_OVERLAY_TIMEOUT_MS);
    return () => window.clearTimeout(timeoutId);
  }, [waitingForInitialSnapshot]);

  const playerMedia = context.role === 'player' && p2pSession.connected && presentation.phase === 'hidden';
  const showMediaOverlay = playerMedia && media.active && !media.background;
  const showMediaNotice = playerMedia && !showMediaOverlay && !hideMediaNotice && (media.active || media.failed > 0);

  return (
    <>
      {showMediaOverlay && (
        <section className="player-connection-overlay" role="status" aria-live="polite">
          <strong>Загружаем медиа игры заранее</strong>
          <span>Чтобы сцены менялись быстрее, изображения и музыка сохраняются на устройстве.</span>
          <span>Готово {media.completed - media.failed} из {media.total} файлов{media.failed > 0 ? `, ошибок: ${media.failed}` : ''}</span>
          <ProgressBar label="Все медиафайлы" value={media.completed - media.failed} max={media.total} />
          <Button size="sm" onClick={() => p2pSessionService.mediaPreloader.continueInBackground()}>Продолжить в фоне</Button>
        </section>
      )}
      {showMediaNotice && (
        <section className="player-room-media-notice" role="status" aria-live="polite">
          <span>{media.active
            ? `Медиа: ${media.completed - media.failed} / ${media.total}`
            : `Не удалось загрузить ${media.failed} файлов, игра доступна`}</span>
          {!media.active && <Button size="xs" onClick={() => p2pSessionService.mediaPreloader.retry()}>Повторить</Button>}
          <Button size="xs" variant="ghost" onClick={() => setHideMediaNotice(true)}>Скрыть</Button>
        </section>
      )}
      {presentation.phase !== 'hidden' && (
        <section className="player-connection-overlay" role="status" aria-live="polite">
          <div className="player-connection-overlay__spinner" aria-hidden="true" />
          <strong>{presentation.title}</strong>
          <span>{presentation.message}</span>
        </section>
      )}
    </>
  );
}
