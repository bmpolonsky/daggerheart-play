/** @jsxImportSource preact */
import { useEffect, useState } from 'preact/hooks';
import { useStream } from '../../../core/hooks/useStream';
import {
  tableConnectionPresentation,
  type SessionIdentity,
  type TableSessionContext
} from '../../../domain/p2p/sessionPresentation';
import { Activity, RotateCw, X } from 'lucide-react';
import { connectionDiagnosticHint } from '../../../domain/p2p/diagnosticReport';
import { SharedToolsDiagnosticsSettingsPanel } from './SharedToolsSettingsPanels';
import '../../p2p/p2p-health-indicator.css';
import { Button, Dialog, IconButton, ProgressBar } from '../../components/common';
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
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [retrying, setRetrying] = useState(false);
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
  const failure = p2pSession.status === 'error' && p2pSession.role === 'player' && p2pSession.roomId === context.playerRoomId;
  const hint = connectionDiagnosticHint(p2pSession);
  const retryConnection = async () => {
    if (retrying) return;
    setRetrying(true);
    try { await p2pSessionService.retryPlayerRoom(context.playerRoomId); }
    catch { /* Session service retains the failed stage and displays it. */ }
    finally { setRetrying(false); }
  };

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
          {!failure && <div className="player-connection-overlay__spinner" aria-hidden="true" />}
          <strong>{failure ? 'Не удалось восстановить связь' : presentation.title}</strong>
          <span>{failure ? hint : presentation.message}</span>
          {!failure && p2pSession.role === 'player' && p2pSession.roomId === context.playerRoomId && <span>{hint}</span>}
          <div className="player-connection-overlay__actions">
            <Button size="sm" variant="secondary" iconBefore={<Activity size={16} />} onClick={() => setDiagnosticsOpen(true)}>Диагностика</Button>
            <Button size="sm" variant="secondary" disabled={retrying || p2pSession.status === 'connecting'} onClick={() => void retryConnection()}>Переподключиться</Button>
            <Button size="sm" variant="ghost" iconBefore={<RotateCw size={15} />} onClick={() => window.location.reload()}>Обновить страницу</Button>
          </div>
        </section>
      )}
      {diagnosticsOpen && <Dialog
        aria-label="Диагностика соединения"
        className="p2p-health-dialog"
        priority
        title={<strong>Диагностика соединения</strong>}
        actions={<IconButton variant="ghost" size="sm" aria-label="Закрыть" onClick={() => setDiagnosticsOpen(false)}><X size={16} /></IconButton>}
        onClose={() => setDiagnosticsOpen(false)}
      >
        <SharedToolsDiagnosticsSettingsPanel role="player" />
      </Dialog>}
    </>
  );
}
