/** @jsxImportSource preact */
import { useState } from 'preact/hooks';
import { MonitorPlay } from 'lucide-react';
import { parseShortRoomCode } from '../../domain/p2p/sessionLinks';
import { toastService } from '../../services/ToastService';
import { Button, SectionHeader, Surface, TextControl } from '../components/common';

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
        В игру
      </Button>
    </Surface>
  );
}
