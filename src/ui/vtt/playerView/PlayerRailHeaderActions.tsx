/** @jsxImportSource preact */
import { LocalLobbyButton, LocalPlayerButton } from './LocalPlayerTools';
import { localPlayerMode } from '../../../app/routing';
import { LogOut, Ellipsis, NotebookPen, Settings, Sparkles, Trash2 } from 'lucide-react';
import { useState } from 'preact/hooks';
import { useStream } from '../../../core/hooks/useStream';
import { toastService } from '../../../services/ToastService';
import { feedService, p2pSessionService, persistenceService } from '../../../services/serviceRegistry';
import { P2PHealthIndicator } from '../../p2p/P2PHealthIndicator';
import { ActionMenu, ConfirmDialog, IconButton } from '../../components/common';
import { playerViewUi$, playerViewUiActions } from './playerViewUiState';
import type { SharedToolsTab, TableViewRole } from './types';
import { OfflineCopyIndicator } from './playerChrome/OfflineCopyIndicator';

export function PlayerRailHeaderActions({ role, onOpenTool }: { role: TableViewRole; onOpenTool?: (tab: SharedToolsTab) => void }) {
  const [clearChronicleOpen, setClearChronicleOpen] = useState(false);
  const [stopOpen, setStopOpen] = useState(false);
  const leaveGm = async () => {
    try {
      await persistenceService.flushPersistNow();
      if (p2pSessionService.session$.get().role === 'gm') {
        if (!stopOpen) { setStopOpen(true); return; }
        await p2pSessionService.stop();
        await persistenceService.flushPersistNow();
      }
      window.dispatchEvent(new CustomEvent('daggerheart-play:navigate-route', { detail: { route: 'entry' } }));
    } catch {
      toastService.show('Не удалось сохранить игру или завершить сеанс. Попробуйте ещё раз.', 'error');
    } finally {
      if (stopOpen) setStopOpen(false);
    }
  };
  const feed = useStream(feedService.feed$);
  const { ephemeralFeedItem } = useStream(playerViewUi$);
  const hasClearableActivity = feed.length > 0 || Boolean(ephemeralFeedItem);

  return (
    <>
      <div className="player-chronicle-header__actions">
        {localPlayerMode ? <><LocalPlayerButton /><LocalLobbyButton /></> : <>
          <P2PHealthIndicator placement="chronicle" role={role} roomControls />
          <OfflineCopyIndicator />
        </>}
        {role === 'gm' && <ActionMenu
          ariaLabel="Ещё"
          items={[
              {
                id: 'notes',
                label: 'Заметки',
                icon: <NotebookPen size={15} />,
                onSelect: () => onOpenTool?.('notes')
              },
              {
                id: 'image-generator',
                label: 'Генератор изображений',
                icon: <Sparkles size={15} />,
                onSelect: () => window.dispatchEvent(new CustomEvent('daggerheart-play:navigate-route', {
                  detail: { route: 'game-images' }
                }))
              },
              {
                id: 'settings',
                label: 'Настройки',
                icon: <Settings size={15} />,
                onSelect: () => onOpenTool?.('settings')
              },
              {
                id: 'lobby',
                label: 'В лобби',
                icon: <LogOut size={15} />,
                onSelect: () => void leaveGm()
              },
              {
                id: 'clear-chronicle',
                label: 'Очистить чат',
                icon: <Trash2 size={15} />,
                disabled: !hasClearableActivity,
                onSelect: () => setClearChronicleOpen(true)
              }
          ]}
          renderTrigger={(props) => (
            <IconButton {...props} variant="ghost" size="sm" title="Ещё" aria-label="Ещё">
              <Ellipsis size={15} aria-hidden="true" />
            </IconButton>
          )}
        />}
      </div>
      {stopOpen && <ConfirmDialog
        title="Остановить игру и выйти в лобби?"
        body="Игроки будут отключены. Изменения сохранятся в вашем мире."
        confirmLabel="Остановить и выйти" cancelLabel="Остаться" destructive={false}
        onCancel={() => setStopOpen(false)} onConfirm={() => void leaveGm()}
      />}
      {clearChronicleOpen && (
        <ConfirmDialog
          title="Очистить чат?"
          body="Все сообщения, опубликованные броски и события будут удалены. Это действие нельзя отменить."
          confirmLabel="Очистить"
          onCancel={() => setClearChronicleOpen(false)}
          onConfirm={() => {
            setClearChronicleOpen(false);
            feedService.clear();
            playerViewUiActions.setEphemeralFeedItem(null);
          }}
        />
      )}
    </>
  );
}
