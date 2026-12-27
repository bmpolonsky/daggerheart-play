/** @jsxImportSource preact */
import { useState } from 'preact/hooks';
import { isBackupSignInReturn } from '../../domain/p2p/supabaseSession';
import { X } from 'lucide-react';
import { IconButton, Surface, Tabs, TabButton, Toolbar } from '../components/common';
import { WorldLibraryPanel } from '../worlds/WorldLibraryPanel';

export function StoredGamesCard({ onClose }: { onClose: () => void }) {
  const [backups, setBackups] = useState(isBackupSignInReturn);
  return (
    <Surface className="role-entry__card role-entry__games-card" aria-label="Миры">
      <Toolbar className="role-entry__world-nav">
        <Tabs label="Мои миры" align="start">
          <TabButton active={!backups} onClick={() => setBackups(false)}>Миры</TabButton>
          <TabButton active={backups} onClick={() => setBackups(true)}>Резервные копии</TabButton>
        </Tabs>
        <IconButton autoFocus size="sm" variant="ghost" title="Закрыть" aria-label="Закрыть миры" onClick={onClose}>
          <X size={16} aria-hidden="true" />
        </IconButton>
      </Toolbar>
      <WorldLibraryPanel key={String(backups)} backups={backups} onOpen={onClose} />
    </Surface>
  );
}
