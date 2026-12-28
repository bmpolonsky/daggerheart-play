/** @jsxImportSource preact */
import { useEffect, useState } from 'preact/hooks';
import { publicAssetUrl } from '../../domain/content/publicAssets';
import { LobbyArtwork, LobbyBrand } from './LobbyArtwork';
import { BookOpenText, Crown, HardDrive, UserRound, Globe2, Swords, GalleryVerticalEnd } from 'lucide-react';
import { useStream } from '../../core/hooks/useStream';
import { persistenceService, startWorldServices } from '../../services/serviceRegistry';
import { currentRoutePathname, hashRouteLocation, playerLobbyPath } from '../../app/routing';
import { isBackupSignInReturn } from '../../domain/p2p/supabaseSession';
import { Button, Dialog, ListItem, Surface, Tabs, TabButton, Toolbar } from '../components/common';
import { openWorkspaceInNewTab } from '../vtt/playerView/helpers';
import { GmLobbyCard } from './GmLobbyCard';
import { PlayerQuickJoinCard } from './PlayerQuickJoinCard';
import { StoredGamesCard } from './StoredGamesCard';

export interface LobbyInviteContext {
  origin: string;
  basePath?: string;
}

interface SessionLobbyProps {
  initialPlayerRoomId?: string;
  inviteContext: LobbyInviteContext;
  onEnterGm: () => void | Promise<void>;
  onJoinRoom: (roomId: string) => void;
}

type LobbyRole = 'gm' | 'player';
const LOBBY_ROLE_KEY = 'daggerheart:lobby-role';

export function SessionLobby({ initialPlayerRoomId = '', inviteContext, onEnterGm, onJoinRoom }: SessionLobbyProps) {
  const playerLobby = currentRoutePathname() === playerLobbyPath;
  const [role, setRole] = useState<LobbyRole>(() => playerLobby || initialPlayerRoomId ? 'player' : readLobbyRole());
  const [gamesOpen, setGamesOpen] = useState(isBackupSignInReturn);
  const storedGames = useStream(persistenceService.storedGames$);
  const activeGame = storedGames.find((game) => game.active) ?? storedGames[0] ?? null;

  const selectRole = async (nextRole: LobbyRole) => {
    if (playerLobby && nextRole === 'gm') await startWorldServices();
    localStorage.setItem(LOBBY_ROLE_KEY, nextRole);
    setRole(nextRole);
  };

  useEffect(() => {
    if (!playerLobby || role === 'gm' || gamesOpen) void persistenceService.refreshStoredGames();
  }, [playerLobby, role, gamesOpen]);

  const openWorlds = async () => {
    if (playerLobby) await startWorldServices();
    setGamesOpen(true);
  };

  return (
    <section className={role === 'gm' ? 'role-entry role-entry--gm' : 'role-entry'} aria-label="Выбор роли">
      <LobbyArtwork basePath={inviteContext.basePath} />
      <div className="role-entry__content">
        <Toolbar aria-label="Инструменты" className="role-entry__tools">
          <Button size="sm" variant="ghost" iconBefore={<Globe2 size={15} />} onClick={openWorlds}>Мои миры</Button>
          <Button size="sm" variant="ghost" iconBefore={<BookOpenText size={15} />} onClick={() => window.open(hashRouteLocation('/library/compendium').url, '_blank', 'noopener,noreferrer')}>Справочник</Button>
          <Button size="sm" variant="ghost" iconBefore={<Swords size={15} />} onClick={() => openWorkspaceInNewTab('combat')}>Конструктор боя</Button>
          <Button size="sm" variant="ghost" iconBefore={<GalleryVerticalEnd size={15} />} onClick={() => openWorkspaceInNewTab('cards')}>Редактор карт</Button>
        </Toolbar>
        <LobbyBrand />
        <header className="role-entry__topbar">
          <img src={publicAssetUrl('favicon.svg', inviteContext.basePath)} width={32} height={32} alt="Daggerheart Play" />
          <Tabs label="Роль" variant="underline" layout="equal">
            <TabButton active={role === 'gm'} onClick={() => selectRole('gm')}><Crown size={15} aria-hidden="true" /> Мастер</TabButton>
            <TabButton active={role === 'player'} onClick={() => selectRole('player')}><UserRound size={15} aria-hidden="true" /> Игрок</TabButton>
          </Tabs>
        </header>
        {role === 'gm' ? (
          <div className="role-entry__master-flow">
            <Surface className="role-entry__current-game" aria-label="Текущая игра">
              <ListItem
                density="compact"
                lines={2}
                leftAccessory={<HardDrive size={17} aria-hidden="true" />}
                tooltip={activeGame?.name}
                title={activeGame?.name || 'Без названия'}
                subtitle={activeGame ? 'Текущая игра на этом устройстве' : 'Выберите или создайте игру'}
                rightAccessory={<Button size="xs" variant="ghost" onClick={openWorlds}>Сменить</Button>}
              />
            </Surface>
            <GmLobbyCard onEnterGm={onEnterGm} />
          </div>
        ) : <div className="role-entry__player-flow"><PlayerQuickJoinCard initialRoomId={initialPlayerRoomId} onJoinRoom={onJoinRoom} /></div>}
      </div>
      {gamesOpen && (
        <Dialog
          aria-label="Игры"
          className="role-entry__games-dialog"
          onClose={() => setGamesOpen(false)}
        >
          <StoredGamesCard onClose={() => setGamesOpen(false)} />
        </Dialog>
      )}
    </section>
  );
}

function readLobbyRole(): LobbyRole {
  try {
    return localStorage.getItem(LOBBY_ROLE_KEY) === 'player' ? 'player' : 'gm';
  } catch {
    return 'gm';
  }
}
