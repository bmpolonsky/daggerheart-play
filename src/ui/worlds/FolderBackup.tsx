/** @jsxImportSource preact */
import { FolderOpen, RefreshCw } from 'lucide-react';
import { useStream } from '../../core/hooks/useStream';
import { formatDateTime } from '../../core/utils/date';
import { localWorldBackupService as backups } from '../../services/serviceRegistry';
import { Button, Notice, SectionHeader, Surface, Toolbar } from '../components/common';
import styles from './WorldLibraryPanel.module.css';

export function FolderBackup({ id, restoring, onRestore }: { id: string; restoring: boolean; onRestore: (name: string) => void }) {
  const state = useStream(backups.status$)[id];
  if (!backups.supported) return (
    <Notice>Автокопии в папку недоступны в этом браузере. Скачайте файл мира или откройте Play в Chrome или Edge на компьютере.</Notice>
  );

  return (
    <Surface tone="subtle" padding="md" className={styles.method} aria-label="Автокопии">
      <FolderOpen aria-hidden="true" />
      <SectionHeader title={state?.folder ? 'Автокопии в «' + state.folder + '»' : 'Автокопии в папку'}
        subtitle="Проверяем изменения каждые 15 минут, пока вкладка активна. Храним три последние версии." />
      <Toolbar className={styles.commands}>
        {state?.folder && (state.needsPermission
          ? <Button size="sm" variant="primary" disabled={state.busy} onClick={() => void backups.resume(id)}>Разрешить доступ</Button>
          : <Button size="sm" variant="primary" disabled={state.busy} iconBefore={<RefreshCw size={15} />}
              onClick={() => void backups.save(id)}>Создать копию сейчас</Button>)}
        <Button size="sm" variant={state?.folder ? 'ghost' : 'primary'} disabled={state?.busy} iconBefore={<FolderOpen size={15} />}
          onClick={() => void backups.choose(id)}>{state?.folder ? 'Сменить папку' : 'Выбрать папку'}</Button>
        {state?.folder && <Button size="sm" variant="ghost" disabled={state.busy} onClick={() => void backups.disconnect(id)}>Отключить</Button>}
      </Toolbar>
      <div className={styles.folderStatus}>
        <p className={styles.privacy}>Выберите личную папку. Архивы содержат заметки и файлы мира без шифрования.</p>
        <div aria-live="polite">
          {state?.busy && <span>Проверяем копию…</span>}
          {state?.error && <Notice tone="error">{state.error}</Notice>}
          {Boolean(state?.versions.length) && (
            <ol className={styles.versions} aria-label="Проверенные версии">
              {state?.versions.map((version, index) => (
                <li key={version.name} title={version.name}>
                  <span>{index === 0 ? 'Последняя копия: ' : ''}{formatDateTime(version.saved)} — {Math.ceil(version.size / 1024)} КБ</span>
                  <Button size="xs" variant="ghost" disabled={state.busy || restoring || state.needsPermission}
                    onClick={() => onRestore(version.name)}>Восстановить</Button>
                </li>
              ))}
            </ol>
          )}
        </div>
        {state?.folder && <p className={styles.privacy}>Восстановление создаст отдельный мир. При отключении файлы останутся в папке.</p>}
      </div>
    </Surface>
  );
}
