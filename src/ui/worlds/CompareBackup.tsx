/** @jsxImportSource preact */
import { useState } from 'preact/hooks';
import { Archive, Monitor, X } from 'lucide-react';
import type { BackupPreview } from '../../services/BackupComparisonService';
import type { WorldSide } from '../../domain/game/worldComparison';
import { formatDateTime } from '../../core/utils/date';
import { Badge, Button, ConfirmDialog, Dialog, IconButton, Notice, SelectField, Toolbar } from '../components/common';
import styles from './CompareBackup.module.css';

const stats = [
  ['rolls', 'Броски'], ['feed', 'Записи в ленте'], ['history', 'Правки героев'],
  ['games', 'Игры'], ['characters', 'Герои'], ['scenes', 'Сцены'], ['assets', 'Файлы']
] as const;

function Side({ side, label, here }: { side?: WorldSide; label: string; here?: boolean }) {
  return <div className={styles.side}>
    <span>{here ? <Monitor size={16} /> : <Archive size={16} />}{label}</span>
    <strong>{side?.name || '—'}</strong>
    {side && <small>{formatDateTime(side.date)} · {side.fingerprint.slice(0, 8)}</small>}
  </div>;
}

export function CompareBackup({ preview, busy, error, cancel, select, apply }: {
  preview: BackupPreview; busy: boolean; error?: string; cancel(): void; select(id?: string): void; apply(): void;
}) {
  const [confirm, setConfirm] = useState(false);
  const { local, backup, same, onlyHere, onlyThere, rows, groups, counts } = preview.comparison;
  const close = busy ? undefined : cancel;
  const replace = preview.replace;
  return <Dialog className={styles.dialog} aria-label="Сравнение копии" title={<strong>Сравнение копии</strong>}
    actions={<IconButton size="sm" variant="ghost" aria-label="Закрыть сравнение" disabled={busy} onClick={close}><X size={18} /></IconButton>}
    onClose={close}>
    <div className={styles.scroll}>
      <div><Badge tone={same ? 'success' : 'gold'}>{same ? 'Содержимое совпадает' : local ? 'Есть различия' : 'Нет точного совпадения'}</Badge></div>
      {backup.issues.length > 0
        ? <Notice tone="error" role="alert">Копия неполная. {backup.issues.join(' ')}</Notice>
        : <small>Структура архива проверена. Пробное восстановление не выполнялось.</small>}
      {!!local?.issues.length && <Notice tone="error">На устройстве. {local.issues.join(' ')}</Notice>}
      {preview.choices.length > 1 && !replace && <SelectField label="Сравнить с миром" disabled={busy} value={preview.localId ?? ''}
        onChange={event => select(event.currentTarget.value)}>
        {!local && <option value="">Выберите локальную версию</option>}
        {preview.choices.map((w, i) => <option key={w.id} value={w.id}>{i + 1}. {w.name}{w.active ? ' · текущий' : ''}</option>)}
      </SelectField>}
      {!local && <Notice>{preview.choices.length ? 'Есть несколько связанных миров.' : 'Связанный мир на устройстве не найден. По одному названию определить его нельзя.'}</Notice>}
      {local && !preview.exact && <Notice>Сравниваем с импортированной копией. Игры могли развиваться независимо.</Notice>}
      <div className={styles.sides}>
        <Side label="На устройстве" side={local} here />
        <Side label={preview.source} side={backup} />
      </div>
      {groups.length > 0 && <section className={styles.groups} aria-label="Состав мира">
        <div className={styles.totals}>
          <span>Только здесь <b>{counts.here}</b></span><span>Только в копии <b>{counts.there}</b></span><span>Изменены <b>{counts.changed}</b></span>
        </div>
        {groups.map(group => <details key={group.category}>
          <summary>{group.category} <span>{group.left} здесь · {group.right} в копии</span></summary>
          <table className={styles.stats} aria-label={group.category}>
            <thead><tr><th>Здесь</th><th>В копии</th></tr></thead>
            <tbody>{group.rows.map((item, i) => <tr key={i}>
              <td>{item.here || '—'}{item.here && item.there && <small> · изменено</small>}</td>
              <td>{item.there || '—'}</td>
            </tr>)}</tbody>
          </table>
        </details>)}
      </section>}
      <table className={styles.stats} aria-label="Различия игровых данных">
        <thead><tr><th>Показатель</th><th>Здесь</th><th>В копии</th></tr></thead>
        <tbody>
          {rows.map((row, i) => <tr key={i} className={styles.diff}><th>{row.label}</th><td>{row.here}</td><td>{row.there}</td></tr>)}
          {stats.map(([key, text]) => <tr key={key} className={local && local[key] !== backup[key] ? styles.diff : ''}>
            <th>{text}</th><td>{local?.[key] ?? '—'}</td><td>{backup[key]}</td>
          </tr>)}
        </tbody>
      </table>
      {(onlyHere.length > 0 || onlyThere.length > 0) && <div className={styles.sides}>
        {[onlyHere, onlyThere].map((events, i) => <div key={i} className={styles.events}>
          <strong>{i ? 'Только в копии' : 'Только здесь'} · {events.length}</strong>
          {events.slice(0, 4).map((label, n) => <span key={n}>{label}</span>)}
          {events.length > 4 && <details>
            <summary>Ещё {events.length - 4}</summary>
            {events.slice(4).map((label, n) => <p key={n}>{label}</p>)}
          </details>}
        </div>)}
      </div>}
      {local && !same && <p>Журналы могут быть неполными. По ним нельзя определить, какую версию продолжать.</p>}
      {error && <Notice tone="error" role="alert">{error} <Button disabled={busy} size="xs" onClick={() => select(preview.localId)}>Обновить сравнение</Button></Notice>}
    </div>
    <footer className={styles.footer}>
      <p>{replace ? 'Старая облачная копия будет заменена.' : 'Копия откроется отдельно. Локальные миры сохранятся.'}</p>
      <Toolbar className={styles.actions}>
        <Button disabled={busy} size="sm" onClick={cancel}>Назад</Button>
        <Button disabled={busy || !!error || (!!replace && (!local || same || local.issues.length > 0))} size="sm" variant="primary"
          onClick={() => replace ? setConfirm(true) : apply()}>{busy ? 'Подождите…' : replace ? 'Заменить в облаке' : backup.issues.length ? 'Открыть без недостающих файлов' : 'Открыть отдельным миром'}</Button>
      </Toolbar>
    </footer>
    {confirm && replace && <ConfirmDialog title={'Заменить копию «' + backup.name + '»?'}
      body="Вернуть предыдущую облачную копию после замены не получится." confirmLabel="Заменить" onCancel={() => setConfirm(false)}
      onConfirm={() => { setConfirm(false); apply(); }} />}
  </Dialog>;
}
