/** @jsxImportSource preact */
import { useEffect, useState } from 'preact/hooks';
import { useStream } from '../../../core/hooks/useStream';
import { buildPlayerConnectionRows, type PlayerConnectionRow } from '../../../domain/p2p/playerConnections';
import { characterService, p2pSessionService, playerPresenceService, sceneTableService } from '../../../services/serviceRegistry';
import { Badge, ListItem, type BadgeTone } from '../../components/common';

const labels: Record<PlayerConnectionRow['status'], {text: string; tone: BadgeTone}> = {
  online: { text: 'На связи', tone: 'success' },
  delayed: { text: 'Задержка сигнала', tone: 'gold' },
  offline: { text: 'Не в сети', tone: 'neutral' },
  unknown: { text: 'Не проверяется', tone: 'neutral' }
};

export function NamedPlayerConnections() {
  const session = useStream(p2pSessionService.session$);
  const { participants } = useStream(sceneTableService.sceneTable$);
  const { entities: characters } = useStream(characterService.characters$);
  const presence = useStream(playerPresenceService.presence$);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  // Re-read the locally received heartbeat when this list is visible, not by
  // writing the observed signal time into game state on each network packet.
  const reliable = session.status === 'connected';
  const rows = buildPlayerConnectionRows({
    participants, characters, presence, signals: p2pSessionService.playerPeerActivity(),
    now: Math.max(Date.now(), now), reliable
  });
  const seats = rows.filter(row => row.selected);
  const unassigned = rows.filter(row => !row.selected);
  const devices = rows.reduce((count, row) => count + row.devices, 0);
  const connected = seats.filter(row => row.status === 'online' || row.status === 'delayed').length;

  const renderRow = (row: PlayerConnectionRow) => (
    <div key={row.id} className="player-tools-peer-row" data-player-connection={row.id} data-connection-status={row.status}>
      <ListItem
        density="compact"
        align="start"
        title={row.name}
        subtitle={row.selected ? row.characterName || 'Персонаж не назначен' : 'Место не выбрано'}
        rightAccessory={(
          <span className="player-tools-peer-status">
            <Badge tone={labels[row.status].tone} size="sm">{labels[row.status].text}</Badge>
            {row.devices > 1 && <small>Устройств: {row.devices}</small>}
            {row.signalAgeMs !== null && row.status !== 'unknown' && (
              <small>{row.signalAgeMs < 1000 ? 'Только что' : `${Math.floor(row.signalAgeMs / 1000)} с назад`}</small>
            )}
          </span>
        )}
      />
    </div>
  );

  return (
    <section className="player-tools-peer-list" aria-label="Подключения игроков">
      <header>
        <strong>Игроки</strong>
        <span>{reliable ? `${connected} из ${seats.length} на связи · Устройств: ${devices}` : 'Связь мастера не подтверждена'}</span>
      </header>
      {seats.length > 0 ? seats.map(renderRow) : <p>Места игроков не созданы.</p>}
      {unassigned.length > 0 && (
        <section className="player-tools-peer-list" aria-label="Устройства без места">
          <header><strong>Ещё не выбрали место</strong><span>{unassigned.length}</span></header>
          {unassigned.map(renderRow)}
        </section>
      )}
      <p>Время с последнего сигнала, а не пинг устройства.</p>
    </section>
  );
}
