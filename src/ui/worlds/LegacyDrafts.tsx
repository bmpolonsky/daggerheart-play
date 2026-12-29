/** @jsxImportSource preact */
import { useEffect, useState } from 'preact/hooks';
import { useStream } from '../../core/hooks/useStream';
import { formatDateTime } from '../../core/utils/date';
import { importExportService, persistenceService } from '../../services/serviceRegistry';
import { Button, Notice, SectionHeader, Surface, Toolbar } from '../components/common';
import styles from './WorldLibraryPanel.module.css';

export function LegacyDrafts() {
  const drafts = useStream(persistenceService.recoveryDrafts$);
  const failed = useStream(persistenceService.saveError$);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { void persistenceService.refreshRecoveryDrafts(); }, []);
  const run = async (act: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await act(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Не удалось выполнить действие.'); }
    finally { setBusy(false); }
  };
  if (!failed && !drafts.length && !error) return null;
  return <Surface padding="md" tone="subtle" className={styles.section}>
    {failed && <>
      <Notice tone="error">{failed}</Notice>
      <Toolbar className={styles.commands}>
        <Button size="sm" disabled={busy} onClick={() => void run(() => persistenceService.flushPersistNow())}>Повторить сохранение</Button>
        <Button size="sm" disabled={busy} onClick={() => void run(() => importExportService.downloadPendingGame())}>Скачать игру из этой вкладки</Button>
      </Toolbar>
    </>}
    {drafts.length > 0 && <SectionHeader title="Черновики прежней версии" subtitle="Содержат одну игру. Могут отличаться от сохранённого мира." />}
    {drafts.map(draft => <div key={draft.id}>
      <strong>{draft.document.manifest.name}</strong>
      <p className={styles.privacy}>Страх {draft.document.files['data/game.json'].fear} · Броски {draft.document.files['data/roll-log.json'].length} · {formatDateTime(draft.updatedAt)}</p>
      <Button size="sm" disabled={busy || !!failed} onClick={() => void run(async () => {
        if (!await persistenceService.restoreRecoveryDraft(draft.id)) throw new Error('Черновик сейчас недоступен.');
      })}>Открыть отдельным миром</Button>
    </div>)}
    {error && <Notice tone="error">{error}</Notice>}
  </Surface>;
}
