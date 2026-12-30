/** @jsxImportSource preact */
import { Download, LogOut, FileUp, Trash2, Users, Plus } from 'lucide-react';
import { openPlayerLobby, localPlayerTarget, localPlayerLocation, currentHeroCreation } from '../../../app/routing';
import { useStream } from '../../../core/hooks/useStream';
import { useEffect, useRef, useState } from 'preact/hooks';
import { contentAccessForGame, normalizeContentAccess } from '../../../domain/content/access';
import { exportHero, HERO_FILE_LIMIT, importHero } from '../../../domain/rules/localHeroFile';
import type { LocalHero } from '../../../services/LocalPlayerService';
import { localPlayers, characterService, contentService, gameService, sceneTableService } from '../../../services/serviceRegistry';
import { toastService } from '../../../services/ToastService';
import { Button, ConfirmDialog, IconButton, SelectField, EmptyState, Toolbar } from '../../components/common';
import styles from './LocalPlayerTools.module.css';
import { SharedToolsCharactersTab } from './sharedTools/SharedToolsCharactersTab';

export function openLocalHeroes() {
  window.location.hash = localPlayerLocation(characterService.characters$.get().selectedId, '/library/characters').hash;
}

export function LocalPlayerButton({ sheet, text }: { sheet?: boolean; text?: boolean }) {
  if (text) return <Button onClick={openLocalHeroes}>Мои персонажи</Button>;
  return <IconButton className={sheet ? 'player-character-panel__back' : undefined}
    variant="ghost" size="sm" title="Мои персонажи" aria-label="Мои персонажи" onClick={openLocalHeroes}>
    <Users size={17} />
  </IconButton>;
}

export function LocalLobbyButton() {
  const [busy, setBusy] = useState(false);
  const leave = async () => {
    setBusy(true);
    if (await localPlayers.finishSaving()) {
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
    <option value="all">Все материалы</option>
  </SelectField>;
}

function download(id: string) {
  const hero = localPlayers.hero(id);
  const blob = new Blob([exportHero(hero)], { type: 'application/json' });
  const link = document.createElement('a');
  link.download = 'daggerheart-' + id + '.json';
  link.href = URL.createObjectURL(blob);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function LocalPlayerStatus() {
  const error = useStream(localPlayers.error$);
  const { selectedId, order } = useStream(characterService.characters$);
  useEffect(() => {
    if (!selectedId && order.length && localPlayerTarget().path === '/game' && !currentHeroCreation()) openLocalHeroes();
  }, [selectedId, order.length]);
  return error ? <strong role="alert" className={styles.error}>{error}</strong> : null;
}

export function LocalPlayersPanel({ onCreate, onPlay }: { onCreate(): void; onPlay(): void }) {
  const upload = useRef<HTMLInputElement>(null);
  const [deleting, setDeleting] = useState<LocalHero | null>(null);
  const [detailRequest, setDetailRequest] = useState(0);
  const { entities, order, selectedId } = useStream(characterService.characters$);
  const content = useStream(contentService.content$);
  const sceneTable = useStream(sceneTableService.sceneTable$);
  const game = useStream(gameService.game$);
  const select = (id: string) => {
    localPlayers.select(id, '/library/characters');
  };
  useEffect(() => {
    if (deleting && !entities[deleting.character.id]) setDeleting(null);
  }, [entities, deleting]);
  async function load(file: File) {
    try {
      if (file.size > HERO_FILE_LIMIT) throw new Error();
      const hero = importHero(await file.text());
      localPlayers.add(hero.character, hero.access, '/library/characters');
      setDetailRequest(n => n + 1);
    } catch {
      toastService.show('Не удалось открыть героя. Нужен файл JSON одного персонажа до 8 МБ.', 'error');
    }
  }
  const actions = <>
    <Button variant="primary" onClick={onCreate}>Создать персонажа</Button>
    <Button iconBefore={<FileUp size={15} />} onClick={() => upload.current?.click()}>Импорт персонажа</Button>
  </>;
  return <>
    <section aria-label="Мои персонажи" className={order.length ? styles.sharedWorkspace : `player-tools-section player-tools-characters-section ${styles.emptyWorkspace}`}>
      <input ref={upload} aria-label="Файл персонажа" hidden type="file" accept=".json,application/json" onChange={event => {
        const file = event.currentTarget.files?.[0]; event.currentTarget.value = '';
        if (file) void load(file);
      }} />
      {!order.length ? <div className={styles.emptyContent}>
        <EmptyState tone="transparent" size="lg" icon={<Users size={25} />} title="Персонажей пока нет"
          body="Создайте героя или импортируйте готового. Персонажи сохраняются в этом браузере." actions={actions} />
        <div className={styles.emptySources}><LocalSources /></div>
        <div className={styles.mobileLobby}><LocalLobbyButton /></div>
      </div> : <>
      <SharedToolsCharactersTab actor={{ id: 'local-player', name: 'Игрок', role: 'player' }} characterOptions={order.map(id => entities[id]).filter(Boolean)}
        content={content} includePlaytest={contentAccessForGame(game)} playerSeats={[]} sceneTable={sceneTable}
        local={{ selectedId, onSelect: select, onPlay, detailRequest,
          headerActions: <Toolbar aria-label="Действия с персонажами">
            <IconButton size="action" aria-label="Импорт персонажа" title="Импорт персонажа" onClick={() => upload.current?.click()}><FileUp size={15} /></IconButton>
            <IconButton size="action" aria-label="Создать персонажа" title="Создать персонажа" onClick={onCreate}><Plus size={15} /></IconButton>
          </Toolbar>,
          afterList: <><div className={styles.localSources}><LocalSources /></div><small className={styles.localHint}>Герои хранятся в браузере. При импорте создаётся копия.</small><div className={styles.mobileLobby}><LocalLobbyButton /></div></>,
          rowActions: hero => <div className={styles.heroActions}>
            <IconButton size="xs" variant="ghost" title="Скачать полный JSON" aria-label={'Скачать ' + hero.name} onClick={() => download(hero.id)}><Download size={15} /></IconButton>
            <IconButton variant="danger" size="xs" title="Удалить персонажа" aria-label={'Удалить персонажа ' + hero.name} onClick={() => setDeleting(localPlayers.hero(hero.id))}><Trash2 size={15} /></IconButton>
          </div>
        }} />
      </>}
    </section>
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
