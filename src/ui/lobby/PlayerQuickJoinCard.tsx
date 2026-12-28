/** @jsxImportSource preact */
import { localPlayerLocation } from '../../app/routing';
import { useState } from 'preact/hooks';
import { ExternalLink, MonitorPlay } from 'lucide-react';
import { parseShortRoomCode } from '../../domain/p2p/sessionLinks';
import { toastService } from '../../services/ToastService';
import { Button, SectionHeader, Surface, TextControl } from '../components/common';

// Opt-in for an offline preview whose origin isn't on the Roomstep allowlist.
// A user click sends only a validated room code in the public game's URL fragment.
const publicJoin = import.meta.env.VITE_PREVIEW_PUBLIC_JOIN === '1';

interface PlayerQuickJoinCardProps {
  initialRoomId?: string;
  onJoinRoom: (roomId: string) => void;
}

export function PlayerQuickJoinCard({ initialRoomId = '', onJoinRoom }: PlayerQuickJoinCardProps) {
  const [joinRoomId, setJoinRoomId] = useState(initialRoomId);

  const joinPlayer = () => {
    const code = parseShortRoomCode(joinRoomId);
    if (!code) {
      toastService.show('Введите 6 символов — латинские буквы или цифры.', 'warning');
      return;
    }
    if (publicJoin) {
      window.open('https://bmpolonsky.github.io/daggerheart-play/#/join/' + code, '_blank', 'noopener,noreferrer');
      return;
    }
    onJoinRoom(code);
  };

  return (
    <Surface className="role-entry__card role-entry__join-card" aria-label="Присоединиться игроком">
      <SectionHeader title="Игрок" actions={<MonitorPlay size={20} aria-hidden="true" />} />
      <label>
        <span>Код комнаты</span>
        <TextControl value={joinRoomId} onInput={(event) => setJoinRoomId(event.currentTarget.value)} placeholder="Например 7K2QAB" />
      </label>
      <Button fullWidth variant="primary" type="button" onClick={joinPlayer}>
        {publicJoin ? <>Войти на сайте игры <ExternalLink size={16} aria-hidden="true" /></> : 'В игру'}
      </Button>
      {publicJoin && <small>Сетевая игра откроется в новой вкладке. Локальные герои останутся здесь.</small>}
      <Button fullWidth variant="secondary" type="button" onClick={() => {
        window.location.hash = localPlayerLocation(null).hash;
      }}>Играть без комнаты</Button>
    </Surface>
  );
}
