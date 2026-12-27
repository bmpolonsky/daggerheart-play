/** @jsxImportSource preact */
import { useState } from 'preact/hooks';
import { Button, Dialog, Notice, TextField, Toolbar } from '../components/common';
import styles from './WorldLibraryPanel.module.css';

export function RenameDialog({ kind, name, busy, error, onCancel, onRename }: {
  kind: 'world' | 'game';
  name: string;
  busy: boolean;
  error?: string;
  onCancel: () => void;
  onRename: (name: string) => void;
}) {
  const [draft, setDraft] = useState(name);
  const title = kind === 'game' ? 'Переименовать игру' : 'Переименовать мир';
  const trimmedName = draft.trim();

  return (
    <Dialog aria-label={title} title={<strong>{title}</strong>} onClose={busy ? undefined : onCancel}>
      <form className={styles.renameForm} onSubmit={(event) => {
        event.preventDefault();
        if (!busy && trimmedName) onRename(trimmedName);
      }}>
        <TextField
          label={kind === 'game' ? 'Название игры' : 'Название мира'}
          data-dialog-autofocus
          value={draft}
          disabled={busy}
          onInput={(event) => setDraft(event.currentTarget.value)}
        />
        {error && <Notice tone="error">{error}</Notice>}
        <Toolbar>
          <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>Отмена</Button>
          <Button type="submit" variant="primary" disabled={busy || !trimmedName}>Сохранить</Button>
        </Toolbar>
      </form>
    </Dialog>
  );
}
