/** @jsxImportSource preact */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { LobbyArtwork, LobbyBrand } from './LobbyArtwork';
import { useStream } from '../../core/hooks/useStream';
import { connectionDiagnosticHint } from '../../domain/p2p/diagnosticReport';
import { playerSeatAvailability } from '../../domain/p2p/playerSeatAvailability';
import { readStoredPlayerSeatId, writeStoredPlayerSeatId } from '../../domain/p2p/sessionLinks';
import type { Character } from '../../domain/rules/types';
import { characterClassLabel } from '../../domain/rules/constants';
import type { TableParticipant } from '../../domain/tabletop/types';
import { characterService, p2pSessionService, roomTransportAvailable, sceneTableService } from '../../services/serviceRegistry';
import { Button, ChoiceCard, EmptyState, SectionHeader, Surface, Toolbar } from '../components/common';
import { P2PHealthIndicator } from '../p2p/P2PHealthIndicator';

interface PlayerJoinLobbyProps {
  roomId: string;
  basePath: string;
  onBackToLobby: () => void;
  onEnterPlayerRoom: (roomId: string, seatId: string) => void;
}

export function PlayerJoinLobby({ onBackToLobby, onEnterPlayerRoom, roomId, basePath }: PlayerJoinLobbyProps) {
  const { entities: characterEntities } = useStream(characterService.characters$);
  const { participants } = useStream(sceneTableService.sceneTable$);
  const session = useStream(p2pSessionService.session$);
  const media = useStream(p2pSessionService.mediaPreloader.progress$);
  const { hasSnapshot, seats: visiblePlayerSeats } = useMemo(
    () => playerSeatAvailability(session, roomId, participants),
    [session.role, session.roomId, session.lastSnapshotAt, roomId, participants]
  );
  const [selectedSeatId, setSelectedSeatId] = useState(() => readStoredPlayerSeatId(roomId));
  const [snapshotWaitExpired, setSnapshotWaitExpired] = useState(false);
  const connectKey = useRef<string | null>(null);
  const selectedSeat = visiblePlayerSeats.find((seat) => seat.id === selectedSeatId) ?? null;
  const connectedToRoom = session.connected && session.role === 'player' && session.roomId === roomId;
  const joining = session.status === 'connecting' && session.role === 'player' && session.roomId === roomId;
  const waitingForSnapshot = connectedToRoom && !session.lastSnapshotAt;
  const joinFailed = session.status === 'error' && session.role === 'player' && session.roomId === roomId && !session.connected;
  const joinStatus = !roomTransportAvailable ? 'В этой сборке сетевая игра недоступна.' : joinFailed ? 'Не удалось подключиться к игре.' : hasSnapshot
    ? 'Данные игры получены.'
    : snapshotWaitExpired
      ? 'Подключение установлено, но данные игры ещё не получены. Попросите мастера проверить сетевую игру.'
      : session.message;

  const connect = () => {
    connectKey.current = roomId;
    void p2pSessionService.startPlayerRoom({
      roomId,
      participantName: selectedSeat?.name.trim() || undefined
    }).catch(() => undefined); // The service publishes the failed stage to the lobby.
  };

  useEffect(() => {
    // One automatic attempt per invitation. A failed join must stay visible
    // instead of starting a new anonymous sign-in on every status change.
    if (!roomTransportAvailable || connectedToRoom || joining || connectKey.current === roomId) return;
    connect();
  }, [connectedToRoom, joining, roomId, selectedSeat?.name]);

  useEffect(() => {
    if (!hasSnapshot) {
      setSelectedSeatId(null);
      return;
    }
    if (selectedSeatId && visiblePlayerSeats.some((seat) => seat.id === selectedSeatId)) return;
    setSelectedSeatId(visiblePlayerSeats[0]?.id ?? null);
  }, [hasSnapshot, selectedSeatId, visiblePlayerSeats]);

  useEffect(() => {
    setSnapshotWaitExpired(false);
    if (!waitingForSnapshot) return;
    const timeoutId = window.setTimeout(() => setSnapshotWaitExpired(true), 5000);
    return () => window.clearTimeout(timeoutId);
  }, [roomId, waitingForSnapshot]);

  const enterPlayerTable = () => {
    if (!selectedSeat) return;
    if (media.active) p2pSessionService.mediaPreloader.continueInBackground();
    writeStoredPlayerSeatId(roomId, selectedSeat.id);
    onEnterPlayerRoom(roomId, selectedSeat.id);
  };

  return (
    <section className="role-entry" aria-label="Лобби игрока">
      <LobbyArtwork basePath={basePath} />
      <div className="role-entry__content role-entry__content--join">
        <LobbyBrand basePath={basePath} icon />
        <Toolbar className="role-entry__join-context" aria-label="Текущая комната">
          <span>Комната {roomId}</span>
          <Button variant="ghost" size="xs" type="button" onClick={onBackToLobby}>
            Сменить
          </Button>
        </Toolbar>
        <div className="player-join-lobby">
          <Surface className="role-entry__card player-join-lobby__seats" aria-label="Игроки комнаты">
            <SectionHeader
              title="Игроки"
              subtitle={<span role="status">{joinStatus}</span>}
              actions={<P2PHealthIndicator role="player" placement="chronicle" />}
            />
            <div className="player-join-lobby__seat-list">
              {visiblePlayerSeats.map((seat) => {
                const character = characterForSeat(seat, characterEntities);
                return (
                  <ChoiceCard
                    selected={selectedSeatId === seat.id}
                    aria-pressed={selectedSeatId === seat.id}
                    key={seat.id}
                    type="button"
                    onClick={() => setSelectedSeatId(seat.id)}
                  >
                    <strong>{seat.name}</strong>
                    <span>{character ? `${character.name} / ${characterClassLabel(character)} ${character.level}` : 'Персонаж не назначен'}</span>
                  </ChoiceCard>
                );
              })}
              {visiblePlayerSeats.length === 0 && (
                <EmptyState
                  size="sm"
                  actions={!roomTransportAvailable ? <Button size="sm" type="button" onClick={onBackToLobby}>В лобби</Button>
                    : joinFailed && <Button size="sm" type="button" onClick={connect}>Повторить подключение</Button>}
                  title={!roomTransportAvailable ? 'Откройте приглашение на сайте игры или вернитесь в лобби для локальной игры.'
                    : joinFailed ? connectionDiagnosticHint(session) : hasSnapshot ? 'Места игроков пока не созданы' : joining || connectedToRoom ? 'Получаем список игроков' : session.message}
                  body={hasSnapshot ? 'Попросите мастера добавить игрока в настройках игры. Список обновится автоматически.' : undefined}
                />
              )}
            </div>
            {connectedToRoom && (media.active || media.failed > 0) && (
              <div className="role-entry__inline-actions" role="status" aria-live="polite">
                <div>
                  <strong>{media.active ? 'Загружаем медиа игры' : 'Часть медиа не загружена'}</strong>
                  <div>{media.completed - media.failed} / {media.total} файлов</div>
                  {media.active && media.totalBytes > 0 && <progress className="player-room-media-progress" aria-label="Файлы мира" max={media.totalBytes} value={media.bytes} />}
                  {media.active && <progress className="player-room-media-progress" aria-label="Все медиафайлы" max={media.total} value={media.completed} />}
                  <p>{media.active ? 'Можно войти сейчас, загрузка продолжится в фоне.' : 'Войти можно в любом случае.'}</p>
                </div>
                {!media.active && <Button size="xs" onClick={() => p2pSessionService.mediaPreloader.retry()}>Повторить</Button>}
              </div>
            )}
            {selectedSeat && (
              <Toolbar className="role-entry__inline-actions">
                <Button variant="primary" type="button" onClick={enterPlayerTable}>
                  Войти в игру
                </Button>
              </Toolbar>
            )}
          </Surface>
        </div>
      </div>
    </section>
  );
}

function characterForSeat(seat: TableParticipant, characterEntities: Record<string, Character>): Character | null {
  return seat.actorIds[0] ? characterEntities[seat.actorIds[0]] ?? null : null;
}
