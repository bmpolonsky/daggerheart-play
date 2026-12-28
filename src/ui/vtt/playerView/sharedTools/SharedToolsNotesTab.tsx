/** @jsxImportSource preact */
import { Pencil, Search, X, BookOpen } from 'lucide-react';
import type { GameState } from '../../../../domain/rules/types';
import { gameService } from '../../../../services/serviceRegistry';
import { useRef, useState } from 'preact/hooks';
import { Button, IconButton, Toolbar, SearchField, SectionHeader, TextAreaControl } from '../../../components/common';

export function SharedToolsNotesTab({ game }: { game: GameState }) {
  const [editing, setEditing] = useState(!game.tableNotes.trim());
  const [search, setSearch] = useState(false);
  const [query, setQuery] = useState('');
  const surface = useRef<HTMLDivElement>(null);
  const term = query.toLocaleLowerCase('ru');
  const text = game.tableNotes.toLocaleLowerCase('ru');
  const found = text.includes(term);
  const next = () => {
    const field = surface.current?.querySelector('textarea');
    if (!field || !query.trim()) return;
    let index = text.indexOf(term, field.selectionEnd);
    if (index < 0) index = text.indexOf(term);
    if (index < 0) return;
    field.focus();
    field.setSelectionRange(index, index + term.length);
    // Use the actual wrapped line height without changing the stored text.
    const copy = field.cloneNode() as HTMLTextAreaElement;
    Object.assign(copy.style, { position: 'absolute', visibility: 'hidden', width: field.clientWidth + 'px',
      minHeight: '0', height: '0', paddingBlock: '0', overflow: 'hidden' });
    copy.value = field.value.slice(0, index + term.length);
    field.parentElement?.append(copy);
    field.scrollTop = Math.max(0, copy.scrollHeight - field.clientHeight / 2);
    copy.remove();
  };
  return (
    <section className="player-tools-section player-tools-notes-section">
      <div className="player-tools-notes-workspace" ref={surface}>
        <SectionHeader title="Заметки" subtitle={game.name} actions={<Toolbar aria-label="Действия с заметками">
          <IconButton title={editing ? 'Читать' : 'Править'} aria-label={editing ? 'Читать' : 'Править'}
            onClick={() => { setEditing(!editing); setSearch(false); if (!editing) requestAnimationFrame(() => surface.current?.querySelector('textarea')?.focus()); }}>
            {editing ? <BookOpen size={18}/> : <Pencil size={18}/>}
          </IconButton>
          {search ? <IconButton aria-label="Закрыть поиск" onClick={() => setSearch(false)}><X size={18}/></IconButton> :
            <Button size="action" iconBefore={<Search size={16}/>} onClick={() => { setEditing(true); setSearch(true); requestAnimationFrame(() => surface.current?.querySelector('input')?.focus()); }}>Найти</Button>}
        </Toolbar>}/>
        {search && <div className="notes-search">
          <SearchField aria-label="Найти в заметках" placeholder="Найти в заметках" value={query}
            onInput={e => setQuery(e.currentTarget.value)} onKeyDown={e => { if (e.key === 'Enter') next(); }} />
          <Button onClick={next} disabled={!query.trim() || !found}>
            {query && !found ? 'Не найдено' : 'Найти'}
          </Button>
        </div>}
        {editing ? <TextAreaControl
          className="player-tools-notes-editor"
          aria-label="Заметки кампании"
          value={game.tableNotes}
          onInput={(event) => gameService.updateGame({ tableNotes: event.currentTarget.value })}
          placeholder={'Незакрытые линии\n\nЧто изменилось после последней сцены?\n\nКого и что вернуть в историю?'}
        /> : <article className="notes-reading" tabIndex={0} aria-label="Заметки кампании">
          {game.tableNotes.split(/\n\s*\n/).map((block, i) => {
            const lines = block.split('\n');
            const first = lines[0];
            const heading = /^#{1,3}\s/.test(first) || (first.length <= 58 && !/^[—*-]|[.!?]$/.test(first));
            return <section key={i}>
              {heading && <h3>{first.replace(/^#{1,3}\s+/, '')}</h3>}
              {lines.slice(heading ? 1 : 0).map((line, j) => <p key={j}>{line}</p>)}
            </section>;
          })}
        </article>}
      </div>
    </section>
  );
}
