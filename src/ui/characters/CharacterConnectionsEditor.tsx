import { useLayoutEffect, useRef, useState } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import type { Character, CharacterConnection } from '../../domain/rules/types';
import { createId } from '../../core/utils/id';
import { characterService } from '../../services/serviceRegistry';
import { Button } from '../components/common/Button';
import { TextAreaField, TextField } from '../components/common/Field';
import { IconButton } from '../components/common/IconButton';
import styles from './CharacterEditor.module.css';

function connectionRows(character: Character, questions: string[]): CharacterConnection[] {
  if (character.connections?.length) return character.connections.map(connection => ({ ...connection }));
  return questions.map((prompt, index) => ({ id: `connection-${index + 1}`, prompt, answer: '' }));
}

export function CharacterConnectionsEditor({ character, questions }: { character: Character; questions: string[] }) {
  const source = connectionRows(character, questions);
  const sourceKey = JSON.stringify(source);
  const [draft, setDraft] = useState(source);
  const [editingFrom, setEditingFrom] = useState(sourceKey);
  const dirty = JSON.stringify(draft) !== editingFrom;
  const draftDirty = useRef(false);
  const changeDraft = (update: (current: CharacterConnection[]) => CharacterConnection[]) => {
    draftDirty.current = true;
    setDraft(update);
  };
  // A new canonical snapshot may update another part of the sheet during typing.
  // Refresh only when the player has no unsaved text.
  useLayoutEffect(() => {
    if (draftDirty.current) return;
    setDraft(source);
    setEditingFrom(sourceKey);
  }, [sourceKey]);
  const edit = (id: string, patch: Partial<CharacterConnection>) => changeDraft(current =>
    current.map(connection => connection.id === id ? { ...connection, ...patch } : connection));
  const save = () => {
    characterService.updateConnections(character.id, draft);
    const normalized = draft.map(({ id, prompt, answer, targetName }) => ({
      id, prompt: prompt.trim(), answer: answer.trim(), targetName: targetName?.trim() || undefined
    }));
    draftDirty.current = false;
    setDraft(normalized);
    setEditingFrom(JSON.stringify(normalized));
  };
  return (
    <section className="character-editor-section" aria-label="Связи персонажа">
      <p className="muted-text">Договоритесь, как ваши герои связаны друг с другом. Связи можно дополнить в любой момент игры.</p>
      <div className={styles.connectionRows}>
        {draft.map((connection, index) => (
          <section key={connection.id} className={styles.connectionRow} aria-label={`Связь ${index + 1}`}>
            <header>
              <strong>Связь {index + 1}</strong>
              {!/^connection-\d+$/.test(connection.id) && <IconButton variant="ghost" tone="danger" size="sm" aria-label={`Удалить связь ${index + 1}`} title="Удалить связь"
                onClick={() => changeDraft(current => current.filter(item => item.id !== connection.id))}><Trash2 size={15} aria-hidden="true" /></IconButton>}
            </header>
            <TextField label="Вопрос / связь" value={connection.prompt} onInput={event => edit(connection.id, { prompt: event.currentTarget.value })} />
            <TextField label="Персонаж" value={connection.targetName ?? ''} onInput={event => edit(connection.id, { targetName: event.currentTarget.value })} />
            <TextAreaField label="Ответ" rows={3} value={connection.answer} onInput={event => edit(connection.id, { answer: event.currentTarget.value })} />
          </section>
        ))}
      </div>
      <div className={styles.connectionActions}>
        <Button variant="secondary" iconBefore={<Plus size={15} aria-hidden="true" />} onClick={() => changeDraft(current => [...current, { id: createId('connection'), prompt: '', answer: '' }])}>Добавить связь</Button>
        <Button variant="primary" iconBefore={<Check size={15} aria-hidden="true" />} disabled={!dirty} onClick={save}>Сохранить связи</Button>
      </div>
    </section>
  );
}
