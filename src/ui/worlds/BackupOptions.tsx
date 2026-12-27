/** @jsxImportSource preact */
import { Archive, Cloud, CloudUpload, Download, Upload } from 'lucide-react';
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { StoredWorldSummary } from '../../core/persistence/gameDocumentStore';
import type { SupabaseSessionConfig } from '../../domain/p2p/supabaseSession';
import { MasterAccountControl } from '../auth/MasterSignInDialog';
import { FolderBackup } from './FolderBackup';
import { Button, SectionHeader, SelectField, Surface, Toolbar } from '../components/common';
import styles from './WorldLibraryPanel.module.css';

interface BackupOptionsProps {
  worlds: StoredWorldSummary[];
  config: SupabaseSessionConfig | null;
  signedIn: boolean;
  busyId: string;
  onRestoreVersion: (worldId: string, name: string) => void;
  onDownload: (world: StoredWorldSummary) => void;
  onImport: () => void;
  onSave: (world: StoredWorldSummary) => void;
  children: ComponentChildren;
}

export function BackupOptions({ worlds, config, signedIn, busyId, onRestoreVersion, onDownload, onImport, onSave, children }: BackupOptionsProps) {
  const [selection, setSelection] = useState('');
  const world = worlds.find(item => item.id === selection) ?? worlds.find(item => item.active) ?? worlds[0];
  return (
    <div className={styles.options}>
      <SelectField label="Мир для копирования" value={world?.id ?? ''} disabled={!!busyId || !world}
        onChange={event => setSelection(event.currentTarget.value)}>
        {!world && <option value="">Нет локальных миров</option>}
        {worlds.map(item => <option key={item.id} value={item.id}>
          {item.name || 'Без названия'}{item.active ? ' — текущий' : ''} — игр: {item.gameCount}
        </option>)}
      </SelectField>
      <Surface tone="subtle" padding="md" className={styles.method}>
        <Archive aria-hidden="true" />
        <SectionHeader title="Файл" subtitle="Все игры и материалы мира в архиве .dhworld" />
        <Toolbar className={styles.commands}>
          <Button size="sm" variant="primary" disabled={!!busyId || !world} iconBefore={<Download size={15} />}
            onClick={() => world && onDownload(world)}>{busyId === 'download' ? 'Собираем…' : 'Скачать архив'}</Button>
          <Button size="sm" disabled={!!busyId} iconBefore={<Upload size={15} />} onClick={onImport}>
            {busyId === 'import-world' ? 'Импорт…' : 'Из файла'}
          </Button>
        </Toolbar>
      </Surface>
      <Surface tone="subtle" padding="md" className={styles.method}>
        <Cloud aria-hidden="true" />
        <SectionHeader title="Облако" subtitle={!config ? 'Облако не настроено в этой сборке.' :
          signedIn ? 'Новая копия заменит предыдущую для этого мира.' : 'Вход нужен только для облачных копий.'} />
        {config && <Toolbar className={styles.commands}>
          {signedIn && <Button size="sm" disabled={!!busyId || !world} iconBefore={<CloudUpload size={15} />}
            onClick={() => world && onSave(world)}>{busyId.startsWith('backup:') ? 'Сохраняем…' : 'В облако'}</Button>}
          <MasterAccountControl config={config} />
        </Toolbar>}
        {children}
      </Surface>
      {world && <FolderBackup key={world.id} id={world.id} restoring={busyId === 'restore-version'}
        onRestore={name => onRestoreVersion(world.id, name)} />}
    </div>
  );
}
