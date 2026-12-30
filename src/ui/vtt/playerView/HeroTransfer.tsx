/** @jsxImportSource preact */
import { ArrowUpFromLine, Check, FileUp, Send, ShieldCheck, UserRoundPlus, X } from 'lucide-react';
import { useRef, useState } from 'preact/hooks';
import { useStream } from '../../../core/hooks/useStream';
import { contentAccessForGame, type ContentAccess } from '../../../domain/content/access';
import { characterClassLabel } from '../../../domain/rules/constants';
import { HERO_FILE_LIMIT, exportHero } from '../../../domain/rules/localHeroFile';
import { invalidHero, largeSheet, prepareHero, privacy, transferPreview, type PreparedHero, type TransferHero } from '../../../domain/rules/heroTransfer';
import type { IncomingHero } from '../../../services/HeroTransferService';
import { assetReference } from '../../../domain/game/assetReferences';
import type { Character } from '../../../domain/rules/types';
import { assetService, characterService, gameService, localPlayers, p2pSessionService, persistenceService, sceneTableService } from '../../../services/serviceRegistry';
import { toastService } from '../../../services/ToastService';
import { Button, Dialog, IconButton, ListItem, SelectField } from '../../components/common';
import styles from './HeroTransfer.module.css';

const sources: Record<ContentAccess, string> = { core: 'Corebook', 'hope-and-fear': 'Corebook + Hope & Fear', all: 'Все материалы' };
const transfers = p2pSessionService.transfers;

function showFileError(error: unknown) {
  toastService.show(error instanceof Error && error.message === largeSheet ? largeSheet : invalidHero, 'error');
}

function TransferFile({ onRead, compact, localImport }: { onRead(hero: PreparedHero): void; compact?: boolean; localImport?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  async function read(file: File) {
    setBusy(true);
    try {
      if (file.size > HERO_FILE_LIMIT) throw Error();
      const gameId = gameService.game$.get().id;
      onRead(await prepareHero(await file.text(), gameId, localImport ? 'file' : 'room'));
    } catch (error) { showFileError(error); }
    finally { setBusy(false); }
  }
  return <>
    <input type="file" hidden accept=".json,application/json" aria-label="Файл героя для игры" ref={input} onChange={event => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = '';
      if (file) void read(file);
    }} />
    {compact
      ? <IconButton title="Импорт персонажа" aria-label="Импорт персонажа" disabled={busy} onClick={() => input.current?.click()}><FileUp size={17} /></IconButton>
      : <Button iconBefore={<FileUp size={16} />} disabled={busy} onClick={() => input.current?.click()}>Выбрать файл героя</Button>}
  </>;
}

async function storeHeroArt(hero: PreparedHero): Promise<Character> {
  const current = () => gameService.game$.get().id === hero.gameId;
  const embedded = new Set<string>();
  const isImage = (key: string, value: unknown): value is string =>
    /url$/i.test(key) && typeof value === 'string' && value.startsWith('data:image/');
  JSON.stringify(hero.character, (key, value) => {
    if (isImage(key, value)) embedded.add(value);
    return value;
  });
  if (!embedded.size) return hero.character;
  const references = new Map<string, string>();
  for (const url of embedded) {
    if (!current()) throw Error('Игра изменилась. Откройте персонажа снова.');
    const blob = await (await fetch(url)).blob();
    if (!blob.size || !blob.type.startsWith('image/')) throw Error('Не удалось прочитать изображение героя.');
    const ext = blob.type.split('/')[1];
    const asset = await assetService.saveFile(new File([blob], `${hero.character.name}.${ext}`, { type: blob.type }), {
      reuseIdentical: true, isCurrent: current
    });
    references.set(url, assetReference(asset.id));
  }
  return JSON.parse(JSON.stringify(hero.character, (key, value) =>
    isImage(key, value) ? references.get(value) ?? value : value));
}

export function ImportHero({ onAdded }: { onAdded(id: string): void }) {
  const [hero, setHero] = useState<PreparedHero | null>(null);
  return <>
    <TransferFile compact localImport onRead={setHero} />
    {hero && <Review hero={hero} onClose={() => setHero(null)} onAdded={onAdded} />}
  </>;
}

function Close({ onClick }: { onClick(): void }) {
  return <IconButton variant="ghost" size="sm" aria-label="Закрыть" onClick={onClick}><X size={16} /></IconButton>;
}

function Review({ hero, item, player, onClose, onAdded }: {
  hero: PreparedHero; item?: IncomingHero; player?: boolean; onClose(): void; onAdded?(id: string): void;
}) {
  const { character: c, access } = hero;
  const { participants } = useStream(sceneTableService.sceneTable$);
  const { entities } = useStream(characterService.characters$);
  const game = useStream(gameService.game$);
  const [seatId, setSeatId] = useState(item?.offer.participantId ?? '');
  const seat = participants[seatId];
  const { free, conflict, namesake } = transferPreview(hero, game.id, participants, entities, seatId);
  const title = player ? 'Передать героя' : item ? 'Герой от игрока' : 'Импорт персонажа';
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    if (saving) return;
    try {
      if (player) transfers.offer(hero);
      else {
        setSaving(true);
        const character = await storeHeroArt(hero);
        if (item && transfers.review(item, true, character) !== 'accepted') return onClose();
        const id = item ? c.id : transfers.importCopy({ ...hero, character }, seatId || undefined);
        try {
          await persistenceService.flushPersistNow();
          toastService.confirm('Герой добавлен в игру.');
        } catch {
          toastService.show('Герой добавлен, но сохранить игру не удалось. Оставьте вкладку открытой.', 'error');
        }
        onAdded?.(id);
      }
      onClose();
    } catch (error) { toastService.show(error instanceof Error ? error.message : invalidHero, 'error'); }
    finally { setSaving(false); }
  };
  return <Dialog aria-label={title} title={<strong>{title}</strong>} actions={!saving && <Close onClick={onClose} />}
    className={styles.dialog} onClose={() => { if (!saving) onClose(); }}>
    <div className={styles.body}>
      <div className={styles.summary}>
        <div className={styles.level}><strong>{c.level}</strong>ур.</div>
        <div><strong>{c.name}</strong><div>{[characterClassLabel(c), c.subclassName].filter(Boolean).join(' — ')}</div>
          <small>{[c.ancestry, c.community].filter(Boolean).join(' / ')}</small></div>
      </div>
      <dl className={styles.detail}>
        <dt>Карты доменов</dt><dd>{c.domainCards.map(card => card.name).join(', ') || 'Нет'}</dd>
        <dt>Снаряжение</dt><dd>{[...c.weapons, c.armor, ...c.inventory].map(i => i.name).filter(Boolean).join(', ') || 'Нет'}</dd>
        <dt>Материалы</dt><dd>{sources[access]}</dd>
      </dl>
      {contentAccessForGame(game) !== access && <small>Набор материалов отличается. Проверьте карты с мастером. Настройки игры сохранятся.</small>}
      {item ? <strong>Место игрока — {seat?.name || 'удалено'}</strong> : !player && <SelectField label="Назначить герою место"
        value={seatId} onChange={event => setSeatId(event.currentTarget.value)}>
        <option value="">Новое место</option>
        {free.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </SelectField>}
      <div className={styles.privacy}><ShieldCheck size={19} /><small>{privacy}</small></div>
      {conflict ? <strong role="alert">{conflict}</strong> : namesake && <strong>В игре уже есть тёзка. Будет создан отдельный герой.</strong>}
    </div>
    <div className={styles.actions}>
      <Button variant="ghost" disabled={saving} onClick={() => { if (item) transfers.review(item, false); onClose(); }}>{item ? 'Отклонить' : 'Отмена'}</Button>
      <Button variant="primary" disabled={saving || !!conflict} iconBefore={player ? <Send size={15} /> : <Check size={16} />} onClick={submit}>
        {saving ? 'Сохраняем…' : player ? 'Отправить мастеру' : item ? 'Принять и назначить' : 'Добавить в игру'}
      </Button>
    </div>
  </Dialog>;
}

export function HeroInbox() {
  const queue = useStream(transfers.queue$);
  const [open, setOpen] = useState<IncomingHero['offer'] | null>(null);
  const item = queue[0];
  if (!item) return null;
  return <>
    <div className={styles.inbox} role="status">
      <Button variant="primary" iconBefore={<UserRoundPlus size={16} />} onClick={() => setOpen(item.offer)}>
        {queue.length > 1 ? 'Заявки героев (' + queue.length + ')' : 'Посмотреть заявку героя'}
      </Button>
    </div>
    {open === item.offer && <Review key={item.offer.requestId} hero={item.hero} item={item}
      onClose={() => setOpen(current => current === item.offer ? null : current)} />}
  </>;
}

const messages = {
  declined: 'Мастер отклонил заявку. Можно выбрать другого героя или отправить снова.',
  occupied: 'Место уже занято. Выберите другое место.',
  duplicate: 'Герой уже есть в игре. Попросите мастера проверить назначение.',
  invalid: 'Заявка не принята. Проверьте героя или передайте мастеру файл.',
  sending: 'Отправляем заявку мастеру…',
  pending: 'Мастер получил заявку. Ждём решения.',
  accepted: 'Герой принят. Получаем лист…'
};

export function ChooseHero() {
  const [choices, setChoices] = useState<TransferHero[] | null>(null);
  const [hero, setHero] = useState<PreparedHero | null>(null);
  const status = useStream(transfers.status$);
  const creation = useStream(p2pSessionService.playerCreation$);
  if (status === 'unavailable' || creation) return null;
  const wait = status === 'pending' || status === 'sending' || status === 'accepted';
  const choose = async () => {
    try { setChoices(await localPlayers.listForTransfer()); }
    catch { setChoices([]); }
  };
  const preview = async (row: TransferHero) => {
    try { setHero(await prepareHero(exportHero(row), gameService.game$.get().id)); }
    catch (error) { showFileError(error); }
  };
  const close = () => { setChoices(null); setHero(null); };
  return <>
    {status !== 'ready' && <small role="status">{messages[status]}</small>}
    {!wait && <Button onClick={choose} iconBefore={<ArrowUpFromLine size={16} />}>Выбрать своего героя</Button>}
    {choices && !hero && <Dialog aria-label="Выбрать своего героя" title={<strong>Выбрать своего героя</strong>}
      className={styles.dialog} actions={<Close onClick={close} />} onClose={close}>
      <div className={styles.body}>
        <small>{choices.length ? 'Из этого браузера. Оригинал останется у вас.' : 'В этом браузере нет героев. Выберите JSON с другого устройства.'}</small>
        {choices.map(row => <ListItem key={row.character.id} title={row.character.name}
          subtitle={characterClassLabel(row.character) + ' — ур. ' + row.character.level} onClick={() => void preview(row)} />)}
        <TransferFile onRead={setHero} />
      </div>
    </Dialog>}
    {hero && <Review player hero={hero} onClose={close} />}
  </>;
}
