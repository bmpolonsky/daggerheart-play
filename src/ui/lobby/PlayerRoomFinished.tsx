/** @jsxImportSource preact */
import { useState } from 'preact/hooks';
import { appBasePath, localPlayerLocation } from '../../app/routing';
import type { LocalHero } from '../../services/LocalPlayerService';
import { localPlayers } from '../../services/serviceRegistry';
import { Button, Checkbox, Dialog } from '../components/common';
import { LobbyArtwork } from './LobbyArtwork';
import styles from '../vtt/playerView/LocalPlayerTools.module.css';

export function PlayerRoomFinished({ hero }: { hero: LocalHero | null }) {
  const [saving, setSaving] = useState(false);
  const [includeNotes, setIncludeNotes] = useState(false);
  const [failed, setFailed] = useState(false);
  const save = async () => {
    if (!hero || saving) return;
    setSaving(true);
    try {
      const id = await localPlayers.copyFromRoom(hero, includeNotes);
      window.location.replace(localPlayerLocation(id).url);
    } catch {
      setFailed(true);
      setSaving(false);
    }
  };
  return <section className="role-entry">
    <LobbyArtwork basePath={appBasePath()} />
    <Dialog aria-label="Игра завершена" title={<strong>Игра завершена</strong>} priority>
      <div className={styles.body}>
        {hero ? <>
          <p>Сохранить персонажа «{hero.character.name}» в этом браузере? Вы сможете подготовиться к следующей игре. Изменения останутся у вас.</p>
          {hero.character.notes?.trim() && <Checkbox label="Сохранить заметки из листа персонажа" wrapLabel boxPosition="start"
            checked={includeNotes} disabled={saving} onChange={event => setIncludeNotes(event.currentTarget.checked)} />}
          <small>В копию не войдут связи, история, файлы комнаты и чат.</small>
          {failed && <p role="alert">Сохранить копию не удалось. Проверьте доступное место в браузере и попробуйте снова.</p>}
          <Button variant="primary" disabled={saving} onClick={save}>{saving ? 'Сохранение…' : 'Сохранить и открыть копию'}</Button>
        </> : <p>Мастер закрыл комнату. В лобби можно подключиться к другой игре или создать своего персонажа.</p>}
        <Button disabled={saving} onClick={() => window.location.reload()}>В лобби</Button>
      </div>
    </Dialog>
  </section>;
}
