/** @jsxImportSource preact */
import { BookOpen, CornerDownLeft, FileText, LayoutGrid, X } from 'lucide-react';
import { contentAccessForGame } from '../../../domain/content/access';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useStream } from '../../../core/hooks/useStream';
import type { PlayerViewModel } from '../../../domain/tabletop/playerView';
import { contentService, gameService, sceneTableService } from '../../../services/serviceRegistry';
import { AssetImage, Dialog, EmptyState, IconButton, ListItem, SearchField } from '../../components/common';
import { searchTableLinks, tableLinks, type TableDestination } from './tableNavigation';
import type { TableViewRole } from './types';
import styles from './TableNavigator.module.css';

export function TableNavigator({ model, role, onChoose, onClose }: {
  model: PlayerViewModel;
  role: TableViewRole;
  onChoose: (target: TableDestination) => void;
  onClose: () => void;
}) {
  const table = useStream(sceneTableService.sceneTable$);
  const game = useStream(gameService.game$);
  const content = useStream(contentService.content$);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const host = useRef<HTMLDivElement>(null);
  const links = useMemo(() => tableLinks({
    role, table, tokens: model.tokens, characterId: model.character?.id, characterName: model.character?.name,
    handouts: game.handouts, content, access: contentAccessForGame(game)
  }), [role, table, model.tokens, model.character?.id, model.character?.name, game.handouts, game.contentAccess, game.includeVoidContent, content]);
  const results = useMemo(() => searchTableLinks(links, query), [links, query]);
  const selected = Math.min(index, results.length - 1);

  useEffect(() => {
    host.current?.children[selected]?.scrollIntoView({ block: 'nearest' });
  }, [selected, query]);

  return (
    <Dialog aria-label="Быстрый переход" className={styles.navigator} onClose={onClose}>
      <div className={styles.search}>
        <SearchField
          data-dialog-autofocus aria-label="Поиск по игре и справочнику" placeholder="Поиск по игре и справочнику"
          role="combobox" aria-controls="table-results" aria-expanded="true"
          aria-activedescendant={selected >= 0 ? `table-option-${selected}` : undefined}
          value={query} onInput={(event) => { setQuery(event.currentTarget.value); setIndex(0); }}
          onKeyDown={(event) => {
            if (event.nativeEvent?.isComposing || !results.length) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              onChoose(results[selected].target);
            }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setIndex((selected + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
            }
          }}
        />
        <IconButton title="Закрыть" aria-label="Закрыть поиск" variant="ghost" onClick={onClose}><X size={18} /></IconButton>
      </div>
      <div className={styles.results} ref={host} id="table-results" role="listbox" aria-label="Быстрый переход">
        {results.map((link, i) => (
          <ListItem key={i} id={`table-option-${i}`} role="option" aria-selected={selected === i} tabIndex={-1}
            tooltip={link.title} title={link.title} subtitle={link.section} density="compact"
            leftAccessory={link.image ? <AssetImage src={link.image} alt="" /> : link.target.kind === 'tool'
              ? <LayoutGrid size={18} /> : link.target.kind === 'handout' ? <FileText size={18} /> : <BookOpen size={18} />}
            onClick={() => onChoose(link.target)}
          />
        ))}
      </div>
      {!results.length && <EmptyState size="sm" title="Ничего не найдено" body="Попробуйте другое название." />}
      <footer className={styles.hint}><span>↑ ↓ &nbsp; Выбрать</span><span><CornerDownLeft size={13} /> Открыть</span><span>Esc &nbsp; Закрыть</span></footer>
    </Dialog>
  );
}
