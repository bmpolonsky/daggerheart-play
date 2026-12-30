/** @jsxImportSource preact */
import { X } from 'lucide-react';
import { useEffect, useState } from 'preact/hooks';
import { useStream } from '../../../core/hooks/useStream';
import { characterService, p2pSessionService } from '../../../services/serviceRegistry';
import type { CharacterSyncDelivery } from '../../../services/P2PSessionService';
import { IconButton, Notice } from '../../components/common';
import type { TableViewRole } from './types';
import styles from './CharacterSyncStatus.module.css';

const labels: Record<CharacterSyncDelivery['state'], string> = {
  pending: 'Ожидает подтверждения',
  confirmed: 'Подтверждено мастером',
  failed: 'Изменение отклонено'
};

const confirmationDurationMs = 3000;

export function CharacterSyncStatus({ role, actorId }: { role: TableViewRole; actorId: string | null }) {
  const session = useStream(p2pSessionService.session$);
  const current = actorId ? session.characterSync?.[actorId] : undefined;
  if (role !== 'player' || !current) return null;
  return <CharacterDeliveryNotice key={`${current.actorId}:${current.participantId}:${current.revision}:${current.state}:${current.at}`} delivery={current} />;
}

function CharacterDeliveryNotice({ delivery }: { delivery: CharacterSyncDelivery }) {
  const remaining = confirmationDurationMs - (Date.now() - Date.parse(delivery.at));
  const [visible, setVisible] = useState(delivery.state !== 'confirmed' || remaining > 0);
  useEffect(() => {
    if (delivery.state !== 'confirmed') return;
    const timer = window.setTimeout(() => setVisible(false), Math.max(0, remaining));
    return () => window.clearTimeout(timer);
  }, [delivery.at, delivery.state]);
  if (!visible) return null;

  return (
    <div className={styles.status} aria-label="Синхронизация персонажа">
      <Notice role="status" aria-live="polite" tone={delivery.state === 'failed' ? 'error' : delivery.state === 'pending' ? 'warning' : 'success'} className={styles.notice}>
        <div>
          {labels[delivery.state]}
          {delivery.state === 'failed' && <div>{delivery.message}</div>}
        </div>
        <IconButton type="button" variant="ghost" size="xs" aria-label="Закрыть уведомление синхронизации" onClick={() => setVisible(false)}>
          <X size={14} aria-hidden="true" />
        </IconButton>
      </Notice>
    </div>
  );
}

export function CharacterSyncJournal({ role, actorId }: { role: TableViewRole; actorId?: string | null }) {
  const session = useStream(p2pSessionService.session$);
  const characters = useStream(characterService.characters$);
  const events = (session.characterSyncEvents ?? []).filter((event) => role === 'gm' || event.actorId === actorId);
  if (events.length === 0) return null;
  return (
    <details className={`player-tools-scene-framing__advanced ${styles.journal}`}>
      <summary>Журнал синхронизации <span className="dh-count-text">({events.length})</span></summary>
      <ol>
        {events.slice(0, 10).map((event) => (
          <li key={`${event.actorId}:${event.revision}:${event.state}:${event.at}`}>
            <strong>{characters.entities[event.actorId]?.name ?? 'Персонаж'}</strong>
            <span>{labels[event.state]}, версия {event.revision}</span>
            <time dateTime={event.at}>{new Date(event.at).toLocaleTimeString()}</time>
          </li>
        ))}
      </ol>
    </details>
  );
}
