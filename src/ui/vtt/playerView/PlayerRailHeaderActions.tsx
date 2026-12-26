/** @jsxImportSource preact */
import { Ellipsis, NotebookPen, Phone, PhoneCall, Settings, Trash2 } from 'lucide-react';
import { useState } from 'preact/hooks';
import { Sparkles } from 'lucide-react';
import { experimentalImageGenerator$ } from '../../../tools/image-generator/experimentalFlag';
import { ImageGeneratorDialog } from '../../../tools/image-generator/ImageGeneratorDialog';
import { useStream } from '../../../core/hooks/useStream';
import { feedService, mediaCallService, p2pSessionService } from '../../../services/serviceRegistry';
import { P2PHealthIndicator } from '../../p2p/P2PHealthIndicator';
import { ActionMenu, ConfirmDialog, IconButton } from '../../components/common';
import { playerViewUi$, playerViewUiActions } from './playerViewUiState';
import type { SharedToolsTab, TableViewRole } from './types';
import { OfflineCopyIndicator } from './playerChrome/OfflineCopyIndicator';

export function PlayerRailHeaderActions({ role, onOpenTool }: { role: TableViewRole; onOpenTool?: (tab: SharedToolsTab) => void }) {
  const [clearChronicleOpen, setClearChronicleOpen] = useState(false);
  const [imageGeneratorOpen, setImageGeneratorOpen] = useState(false);
  const imageGeneratorEnabled = useStream(experimentalImageGenerator$);
  const call = useStream(mediaCallService.call$);
  const session = useStream(p2pSessionService.session$);
  const feed = useStream(feedService.feed$);
  const { ephemeralFeedItem } = useStream(playerViewUi$);
  const hasClearableActivity = feed.length > 0 || Boolean(ephemeralFeedItem);

  return (
    <>
      <div className="player-chronicle-header__actions">
        <P2PHealthIndicator placement="chronicle" role={role} roomControls />
        <OfflineCopyIndicator />
        <ActionMenu
          ariaLabel="Ещё"
          items={[
            {
              id: 'call',
              label: call.active ? 'Звонок подключён' : session.connected ? 'Подключиться к звонку' : 'Звонок доступен в сетевой игре',
              icon: call.active ? <PhoneCall size={15} /> : <Phone size={15} />,
              disabled: !session.connected || call.active,
              onSelect: () => void mediaCallService.joinWithoutDevices()
            },
            ...(role === 'gm' ? [
              {
                id: 'notes',
                label: 'Заметки',
                icon: <NotebookPen size={15} />,
                onSelect: () => onOpenTool?.('notes')
              },
              ...(imageGeneratorEnabled ? [{
                id: 'image-generator',
                label: 'Генератор изображений',
                icon: <Sparkles size={15} />,
                onSelect: () => setImageGeneratorOpen(true)
              }] : []),
              {
                id: 'settings',
                label: 'Настройки',
                icon: <Settings size={15} />,
                onSelect: () => onOpenTool?.('settings')
              },
              {
                id: 'clear-chronicle',
                label: 'Очистить чат',
                icon: <Trash2 size={15} />,
                disabled: !hasClearableActivity,
                onSelect: () => setClearChronicleOpen(true)
              }
            ] : [])
          ]}
          renderTrigger={(props) => (
            <IconButton {...props} variant="ghost" size="sm" title="Ещё" aria-label="Ещё">
              <Ellipsis size={15} aria-hidden="true" />
            </IconButton>
          )}
        />
      </div>
      {role === 'gm' && imageGeneratorOpen && <ImageGeneratorDialog onClose={() => setImageGeneratorOpen(false)} />}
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
