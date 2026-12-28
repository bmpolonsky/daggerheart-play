/** @jsxImportSource preact */
import { tableFile } from '../../../domain/rules/heroTransfer';
import { Check, Download, LogOut, FileUp, Trash2, Users, X } from 'lucide-react';
import { openPlayerLobby, localPlayerTarget } from '../../../app/routing';
import { useStream } from '../../../core/hooks/useStream';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Store } from '../../../core/store/Store';
import { contentAccessForGame, normalizeContentAccess } from '../../../domain/content/access';
import { exportHero, HERO_FILE_LIMIT, importHero } from '../../../domain/rules/localHeroFile';
import type { LocalHero } from '../../../services/LocalPlayerService';
import { localPlayers, characterService, gameService } from '../../../services/serviceRegistry';
import { toastService } from '../../../services/ToastService';
import { Button, ConfirmDialog, Dialog, IconButton, ListItem, SelectField } from '../../components/common';
import styles from './LocalPlayerTools.module.css';

const opened = new Store(false);
const visible = opened.toStream();
const close = () => opened.set(false);
const open = () => opened.set(true);

export function LocalPlayerButton({ sheet, text }: { sheet?: boolean; text?: boolean }) {
  if (text) return <Button onClick={open}>Выбрать или импортировать</Button>;
  return <IconButton className={sheet ? 'player-character-panel__back' : undefined}
    variant="ghost" size="sm" title="Мои персонажи" aria-label="Мои персонажи" onClick={open}>
    <Users size={17} />
  </IconButton>;
}

export function LocalLobbyButton() {
  const [busy, setBusy] = useState(false);
  const leave = async () => {
    setBusy(true);
    if (await localPlayers.finishSaving()) {
      close();
      openPlayerLobby();
    } else {
      setBusy(false);
      toastService.show('Не удалось сохранить изменения. Скачайте копию героя перед выходом.', 'error');
    }
  };
  return <Button size="xs" variant="ghost" iconBefore={<LogOut size={15} />} disabled={busy} onClick={leave}>
    {busy ? 'Сохранение…' : 'В лобби'}
  </Button>;
}

export function LocalSources() {
  const game = useStream(gameService.game$);
  return <SelectField label="Доступные материалы" hint="Для выбранного героя и новых персонажей. The Void — тестовые материалы."
    value={contentAccessForGame(game)}
    onChange={event => localPlayers.setAccess(normalizeContentAccess(event.currentTarget.value))}>
    <option value="core">Только Corebook</option>
    <option value="hope-and-fear">Corebook + Hope &amp; Fear</option>
    <option value="all">Все материалы, включая The Void</option>
  </SelectField>;
}

function download(id: string, forTable = false) {
  const hero = localPlayers.hero(id);
  const blob = new Blob([forTable ? tableFile(hero) : exportHero(hero)], { type: 'application/json' });
  const link = document.createElement('a');
  link.download = (forTable ? 'daggerheart-table-' : 'daggerheart-') + id + '.json';
  link.href = URL.createObjectURL(blob);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function LocalPlayersDialog({ onCreate, onSelected }: { onCreate(): void; onSelected(): void }) {
  const upload = useRef<HTMLInputElement>(null);
  const [deleting, setDeleting] = useState<LocalHero | null>(null);
  const show = useStream(visible);
  const error = useStream(localPlayers.error$);
  const { entities, order, selectedId } = useStream(characterService.characters$);
  useEffect(() => {
    if (selectedId || localPlayerTarget().path !== '/game') return;
    if (order.length) open();
    else close();
  }, [selectedId, order.length]);
  useEffect(() => {
    if (deleting && !entities[deleting.character.id]) setDeleting(null);
  }, [entities, deleting]);
  async function load(file: File) {
    try {
      if (file.size > HERO_FILE_LIMIT) throw new Error();
      const hero = importHero(await file.text());
      localPlayers.add(hero.character, hero.access);
      close();
      onSelected();
    } catch {
      toastService.show('Не удалось открыть героя. Нужен файл JSON одного персонажа до 8 МБ.', 'error');
    }
  }
  return <>
    {error && <strong role="alert" className={styles.error}>{error}</strong>}
    {show && <Dialog className={styles.compact} aria-label="Мои персонажи" title={<strong>Мои персонажи</strong>} onClose={close}
      actions={<IconButton variant="ghost" aria-label="Закрыть" onClick={close}><X size={16} /></IconButton>}>
      <div className={styles.body}>
        <small>Герои хранятся в этом браузере. Кнопка скачивания у имени сохраняет лист с личными заметками. При импорте создаётся копия.</small>
        {order.map(id => <div key={id} className={styles.row}>
          <ListItem title={entities[id].name} subtitle={`${entities[id].classDisplayName || entities[id].className} — ур. ${entities[id].level}`}
            rightAccessory={selectedId === id && <Check size={16} />}
            onClick={() => { localPlayers.select(id); close(); onSelected(); }} />
          <IconButton variant="ghost" title="Личная копия с заметками и связями" aria-label={'Скачать ' + entities[id].name}
            onClick={() => download(id)}><Download size={16} /></IconButton>
          <IconButton variant="danger" size="sm" title="Удалить персонажа" aria-label={'Удалить персонажа ' + entities[id].name}
            onClick={() => setDeleting(localPlayers.hero(id))}><Trash2 size={16} /></IconButton>
        </div>)}
        {selectedId && <>
          <Button iconBefore={<Download size={16} />} onClick={() => download(selectedId, true)}>Файл для мастера</Button>
          <small>Выбранный герой без личных заметок, связей, предыстории, портрета и журнала.</small>
        </>}
        <Button variant="primary" onClick={() => { close(); onCreate(); }}>Создать персонажа</Button>
        <Button iconBefore={<FileUp size={15} />} onClick={() => upload.current?.click()}>Импорт персонажа</Button>
        <input ref={upload} aria-label="Файл персонажа" hidden type="file" accept=".json,application/json" onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void load(file);
        }} />
        <LocalSources />
        <LocalLobbyButton />
      </div>
    </Dialog>}
    {deleting && <ConfirmDialog
      className={styles.compact}
      title={`Удалить персонажа «${deleting.character.name}»?`}
      body="Из этого браузера будут удалены лист персонажа и его личный журнал. Отменить удаление нельзя. Скачанные файлы останутся у вас."
      onCancel={() => setDeleting(null)}
      onConfirm={() => {
        setDeleting(null);
        void localPlayers.deleteHero(deleting);
      }}
    />}
  </>;
}
