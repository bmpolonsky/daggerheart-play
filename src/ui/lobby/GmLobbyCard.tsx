/** @jsxImportSource preact */
import { useRef, useState } from 'preact/hooks';
import { ArrowRight, Plus, Trash2, Users } from 'lucide-react';
import { useStream } from '../../core/hooks/useStream';
import { characterService, sceneTableService } from '../../services/serviceRegistry';
import { Button, IconButton, SectionHeader, SelectControl, Surface, TextControl, Toolbar } from '../components/common';

interface GmLobbyCardProps {
  onEnterGm: () => void | Promise<void>;
}

export function GmLobbyCard({ onEnterGm }: GmLobbyCardProps) {
  const { entities: characterEntities, order: characterOrder } = useStream(characterService.characters$);
  const { participants } = useStream(sceneTableService.sceneTable$);
  const [opening, setOpening] = useState(false);
  const characterOptions = characterOrder.map((id) => characterEntities[id]).filter(Boolean);
  const playerSeats = Object.values(participants).filter((participant) => participant.role === 'player');

  const roster = useRef<HTMLDivElement>(null);
  const addPlayer = () => {
    sceneTableService.createPlayerSeat({ name: `Игрок ${playerSeats.length + 1}`, characterId: characterOptions[playerSeats.length]?.id });
    requestAnimationFrame(() => roster.current?.lastElementChild?.scrollIntoView({ block: 'nearest' }));
  };

  const enterGm = async () => {
    if (opening) return;
    setOpening(true);
    try {
      await onEnterGm();
    } finally {
      setOpening(false);
    }
  };

  return (
    <Surface className="role-entry__card role-entry__gm-card" aria-label="Рабочее пространство мастера">
      <div className="role-entry__players">
        <SectionHeader
          title={<><Users size={15} aria-hidden="true" /> {playerSeats.length ? `Игроки: ${playerSeats.length}` : 'Добавьте игроков'}</>}
          actions={
            <Button variant="ghost" iconBefore={<Plus size={14} />} size="sm" type="button" onClick={addPlayer}>
              Добавить
            </Button>
          }
        />
        <div className="role-entry__roster" ref={roster} role="group" aria-label="Список игроков">
          {playerSeats.map((seat) => (
            <article className="role-entry__player-row" key={seat.id}>
              <TextControl
                aria-label="Имя игрока"
                value={seat.name}
                onInput={(event) => sceneTableService.updatePlayerSeat(seat.id, { name: event.currentTarget.value })}
              />
              <SelectControl
                aria-label="Персонаж игрока"
                value={seat.actorIds[0] ?? ''}
                onChange={(event) => sceneTableService.updatePlayerSeat(seat.id, { characterId: event.currentTarget.value || null })}
              >
                <option value="">Не назначен</option>
                {characterOptions.map((character) => (
                  <option key={character.id} value={character.id}>{character.name}</option>
                ))}
              </SelectControl>
              <IconButton variant="ghost" size="sm" type="button" title="Удалить игрока" aria-label={`Удалить игрока ${seat.name}`} onClick={() => sceneTableService.removePlayerSeat(seat.id)}>
                <Trash2 size={15} aria-hidden="true" />
              </IconButton>
            </article>
          ))}
        </div>
      </div>
      <Toolbar className="role-entry__inline-actions">
        <Button variant="primary" size="lg" iconAfter={<ArrowRight size={17} />} type="button" disabled={opening} onClick={() => void enterGm()}>
          {opening ? 'Открываем...' : 'Открыть игру'}
        </Button>
      </Toolbar>
    </Surface>
  );
}
