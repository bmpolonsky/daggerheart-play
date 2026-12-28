/** @jsxImportSource preact */
import { Check, GalleryHorizontalEnd, GripVertical, ListFilter, Minus, Pencil, Plus } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { localAppStorageStore } from '../../../core/persistence/appBrowserStorage';
import { abilityHand, zoneNames, type HandEntry, type HandZone } from '../../../domain/tabletop/abilityHand';
import type { PlayerViewCharacterSummary } from '../../../domain/tabletop/playerView';
import { ActionMenu, ChoiceCard, DraggableSurface, IconButton, ListItem, type ActionMenuItem } from '../../components/common';
import { CharacterSheetDomainCards } from './CharacterSheetDomainCards';
import { SheetSection } from './PlayerSheetControls';
import { cardTraySize } from './cardTraySize';
import { CardReader, CardFront } from './CharacterCard';
import type { TableViewRole } from './types';
import styles from './AbilityHand.module.css';

type Deck = ReturnType<typeof abilityHand>;
type Filter = HandZone | 'all';
type Selection = { scope: string; key: string; pinned: boolean; fromSheet?: boolean };

interface Options {
  gameId: string;
  character: PlayerViewCharacterSummary | null;
  role: TableViewRole;
  showCoins: boolean;
  activityOpen: boolean;
  panelOpen: boolean;
  sheetVisible: boolean;
  showScene: () => void;
  sceneVisible: boolean;
  scope: string;
  hidden: boolean;
}

// Position against the actual rails, including their margins, even during their slide transition.
function useTableSpace(activity: boolean, panel: boolean) {
  const [space, setSpace] = useState({ left: 0, right: 0, width: window.innerWidth, height: window.innerHeight });
  useLayoutEffect(() => {
    const left = document.querySelector<HTMLElement>('.player-left-rail');
    const measure = () => {
      const width = window.innerWidth;
      const right = document.querySelector<HTMLElement>('.player-character-panel-shell');
      const desktop = width > 920;
      setSpace({
        width, height: window.innerHeight,
        left: desktop && activity && left ? left.offsetLeft + left.offsetWidth : 0,
        right: desktop && panel && right?.offsetWidth ? width - right.offsetLeft : 0
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (left) observer.observe(left);
    // GM navigation replaces the sheet shell. Observe its persistent parent viewport.
    observer.observe(document.documentElement);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [activity, panel]);
  return space;
}

export function useCharacterCards({ gameId, character, role, showCoins, activityOpen, panelOpen, sheetVisible, sceneVisible, showScene, scope, hidden }: Options) {
  const preference = role === 'gm' ? 'gmCardHand' : 'playerCardHand';
  const listPreference = role === 'gm' ? 'gmCardList' : 'playerCardList';
  const [preferences, setPreferences] = useState(() => localAppStorageStore.getState().preferences);
  // Opt-in comparison only. The ordinary dock and saved preferences stay unchanged.
  const [wrapLabels, setWrapLabels] = useState<boolean | null>(() => {
    // The lobby replaces the URL before lazily loading the game.
    if (typeof window === 'undefined') return null;
    const entryUrl = window.performance.getEntriesByType?.('navigation')[0]?.name ?? window.location.href;
    return new URL(entryUrl).searchParams.get('labels') === 'wrap' ? true : null;
  });
  const expanded = preferences?.[listPreference] ?? role === 'gm';
  // Personal view preference survives reconnects without entering the shared character or game history.
  const visibilityScope = JSON.stringify([gameId, role, character?.id]);
  const visibility = preferences?.gearCardVisibility?.[visibilityScope];
  const deck = useMemo(() => character && abilityHand(character, showCoins, visibility), [character, showCoins, visibility]);
  // Hidden shortcuts must still be reachable for editing. Wealth stays on the sheet.
  const available = Boolean(deck && (deck.hand.length || deck.features.length || deck.gear.some((item) => item.visibilityKey) || deck.vault.length));
  const open = available && (preferences?.[preference] ?? role === 'player');
  const origin = useRef<HTMLElement | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const space = useTableSpace(activityOpen, panelOpen && !!character);
  const selected = selection?.scope === scope && deck
    ? Object.values(deck).flat().find((entry) => entry.key === selection.key) : undefined;
  const close = () => {
    if (document.activeElement?.closest('article[data-hand]')) origin.current?.focus({ preventScroll: true });
    origin.current = null;
    setSelection(null);
  };
  const pinned = Boolean(selected && selection?.pinned);
  const dismissPreview = () => { if (!pinned) close(); };
  const readerVisible = !hidden && (sceneVisible || (selection?.fromSheet && sheetVisible));
  useEffect(close, [scope]);
  useEffect(() => {
    if (!readerVisible) dismissPreview();
  }, [readerVisible]);
  useEffect(() => {
    if (!selected || !readerVisible) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('.player-scene-stage, .player-view__scene-image, .player-view__scene-dim')) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[role="dialog"],[role="menu"],.mini-dice-launcher.dh-is-open')) return;
      close();
    };
    if (!pinned) document.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', escape);
    };
  }, [!!selected, pinned, readerVisible]);

  const togglePreference = (key: typeof preference | typeof listPreference, current: boolean) => {
    const next = localAppStorageStore.update((state) => ({ preferences: { ...state.preferences, [key]: !current } }));
    setPreferences(next.preferences);
  };
  const saveWidth = (cardTrayWidth?: number) => {
    const next = localAppStorageStore.update(({ preferences }) => ({ preferences: { ...preferences, cardTrayWidth } }));
    setPreferences(next.preferences);
  };
  const toggle = () => {
    dismissPreview();
    togglePreference(preference, open);
  };
  const label = !character ? 'Колода недоступна. Выберите персонажа'
    : !available ? 'Колода недоступна. Нет карт'
    : open ? 'Скрыть колоду' : 'Показать колоду';
  const handToggle = (
    <IconButton type="button" size="sm" variant={open ? 'secondary' : 'ghost'} disabled={!available}
      title={label} aria-label={label} aria-pressed={open} onClick={toggle}>
      <GalleryHorizontalEnd size={17} aria-hidden="true" />
    </IconButton>
  );
  if (!character || !deck) return { toggle: handToggle };
  const mobile = space.width <= 920;
  const shortcut = !available ? label : !open ? 'Открыть колоду' : mobile ? 'Перейти к колоде' : 'Свернуть колоду';
  const toggleShortcut = (entry: HandEntry) => {
    const key = entry.visibilityKey;
    if (!key) return;
    // Keep the existing per-game, role and character keys for earlier equipment choices.
    const next = localAppStorageStore.update(({ preferences }) => ({
      preferences: {
        ...preferences,
        gearCardVisibility: {
          ...preferences?.gearCardVisibility,
          [visibilityScope]: { ...preferences?.gearCardVisibility?.[visibilityScope], [key]: Boolean(entry.hiddenFromTray) }
        }
      }
    }));
    setPreferences(next.preferences);
  };
  const pin = (entry: HandEntry, fromSheet = false) => {
    setSelection({ scope, key: entry.key, pinned: true, fromSheet });
    const target = document.activeElement;
    if (target instanceof HTMLElement && target.matches('button:focus-visible') && !target.closest('article[data-hand]')) {
      origin.current = target;
      requestAnimationFrame(() => document.querySelector<HTMLElement>('article[data-hand] [tabindex="0"]')?.focus({ preventScroll: true }));
    }
  };
  const peek = (entry: HandEntry) => {
    if (!pinned) setSelection({ scope, key: entry.key, pinned: false });
  };
  return {
    toggle: handToggle,
    list: {
      mobile,
      deckButton: <IconButton size="sm" variant={open ? 'secondary' : 'ghost'} disabled={!available}
        aria-label={shortcut} title={shortcut} aria-pressed={mobile ? undefined : open} onClick={() => {
          if (!mobile || !open) toggle();
          if (mobile) showScene();
        }}>
        <GalleryHorizontalEnd size={16} aria-hidden="true" />
      </IconButton>,
      expanded,
      toggle: () => togglePreference(listPreference, expanded),
      content: <CardList deck={deck} pin={(entry) => pin(entry, true)} hero={character} expanded={expanded} />
    },
    hand: <>
      {/* Retain the dragged position while pinned, including collision handling. */}
      {sceneVisible && (open || pinned) && <CardTray visible={open} key={scope} deck={deck} limit={character.handLimit} space={space}
        toggleShortcut={toggleShortcut} preferredWidth={preferences?.cardTrayWidth} saveWidth={saveWidth}
        wrapLabels={wrapLabels} toggleLabels={() => setWrapLabels(!wrapLabels)}
        active={selected} peek={peek} pin={pin} clear={dismissPreview} />}
      {readerVisible && selected && <CardReader key={scope + selected.key} hero={character}
        entry={selected} pinned={pinned} pin={() => { if (!pinned) pin(selected); }} close={close} role={role}
        togglePin={() => setSelection((current) => current && { ...current, pinned: !current.pinned })}
        showCoins={showCoins} left={space.left} right={space.right} handOpen={open && sceneVisible} />}
    </>
  };
}

function CardList({ deck, pin, hero, expanded }: {
  deck: Deck;
  pin: (entry: HandEntry) => void;
  hero: PlayerViewCharacterSummary;
  expanded: boolean;
}) {
  const rows = (entries: HandEntry[]) => entries.map((entry) => (
    <ListItem key={entry.key} title={entry.source.name} aria-label={entry.source.name}
      subtitle={entry.detail}
      density="compact" lines={2} onClick={() => pin(entry)} />
  ));
  const items = deck.gear.filter((entry) => !entry.weapon);
  return <>
    <div id="player-sheet-card-list" className={styles.sheetList} hidden={!expanded}>
      {expanded && <>
        <SheetSection id="player-sheet-actions" title="Оружие" emptyLabel="Оружие не выбрано">
          {rows(deck.gear.filter((entry) => entry.weapon))}
        </SheetSection>
        <SheetSection id="player-sheet-features" title="Свойства" emptyLabel="Нет свойств">{rows(deck.features)}</SheetSection>
        <SheetSection id="player-sheet-domain-cards" title="Карты доменов">
          <CharacterSheetDomainCards cards={hero.domainCards} handLimit={hero.handLimit} onPreview={(id) => {
            const entry = [...deck.hand, ...deck.vault].find((item) => item.source.id === id);
            if (entry) pin(entry);
          }} />
        </SheetSection>
      </>}
    </div>
    <SheetSection id="player-sheet-gear" title="Инвентарь">{rows(items)}</SheetSection>
  </>;
}

function CardTray({ visible, toggleShortcut, preferredWidth, saveWidth, deck, limit, space, active, peek, pin, clear, wrapLabels, toggleLabels }: {
  toggleShortcut: (entry: HandEntry) => void;
  preferredWidth?: number; saveWidth: (width?: number) => void;
  visible: boolean; wrapLabels: boolean | null; toggleLabels: () => void;
  deck: Deck; limit: number; space: ReturnType<typeof useTableSpace>; active?: HandEntry;
  peek: (entry: HandEntry) => void; pin: (entry: HandEntry) => void; clear: () => void;
}) {
  const options = [...deck.features, ...deck.gear].filter((entry) => entry.visibilityKey);
  const [filter, setFilter] = useState<Filter>(() => deck.hand.length || options.length ? 'all' : 'vault');
  const [editing, setEditing] = useState(false);
  const editLabel = editing ? 'Завершить настройку колоды' : 'Настроить колоду';
  useEffect(() => { if (!visible) setEditing(false); }, [visible]);
  const [draft, setDraft] = useState<number>();
  const resize = useRef<{ x: number; width: number; scale: number }>();
  const moved = useRef(false);
  const strip = useRef<HTMLDivElement>(null);
  const shown = {
    ...deck,
    features: deck.features.filter((entry) => !entry.hiddenFromTray),
    gear: deck.gear.filter((entry) => entry.visibilityKey && !entry.hiddenFromTray)
  };
  const all = [...shown.hand, ...shown.features, ...shown.gear];
  const entries = editing ? options : filter === 'all' ? all : shown[filter];
  // On short landscape phones the reader and the deck sit side by side.
  const landscape = space.width >= 560 && space.width <= 920 && space.height <= 540;
  const left = landscape ? Math.min(308, space.width - 264) + 12 : space.left;
  const free = space.width - left - space.right;
  const { width, min, max, cardMin } = cardTraySize(entries.length, free, draft ?? preferredWidth);
  const clamp = (value: number) => Math.round(Math.max(min, Math.min(value, max)));
  useLayoutEffect(() => {
    const row = strip.current;
    if (!row) return;
    row.scrollLeft = 0;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)
        || row.scrollWidth <= row.clientWidth) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? row.clientWidth : 1;
      const before = row.scrollLeft;
      row.scrollLeft += event.deltaY * unit;
      if (row.scrollLeft !== before) event.preventDefault();
    };
    row.addEventListener('wheel', wheel, { passive: false });
    return () => row.removeEventListener('wheel', wheel);
  }, [filter, editing]);
  const bottom = space.width > 920 ? 97 : 155;
  const position = { x: left + (free - width) / 2, y: space.height - bottom - 104 };
  const filters: Filter[] = ['all', 'hand', 'features', 'gear', 'vault'];
  const items: ActionMenuItem[] = filters.map((id) => ({
    id,
    label: id === 'all' ? 'Активные' : zoneNames[id],
    count: id === 'all' ? all.length : id === 'hand' ? `${deck.hand.length}/${limit}` : shown[id].length,
    current: filter === id,
    icon: filter === id ? <Check size={15} /> : undefined,
    onSelect: () => { clear(); setFilter(id); }
  }));
  if (preferredWidth !== undefined) items.push({ id: 'reset-width', label: 'Автоширина', onSelect: () => saveWidth() });
  if (wrapLabels !== null) items.push({
    id: 'labels',
    label: wrapLabels ? 'Текст по вертикали' : 'Текст по горизонтали',
    onSelect: toggleLabels
  });
  const menu = <ActionMenu placement="top-end" ariaLabel="Набор карт" items={items}
    renderTrigger={(props) => <IconButton {...props} size="xs" variant={filter === 'all' ? 'ghost' : 'secondary'}
      title="Набор карт и Хранилище" aria-label="Набор карт и Хранилище"><ListFilter size={16} /></IconButton>}
  />;
  return (
    <div className={styles.anchor} data-card-tray onKeyDown={(event) => {
      if (editing && event.key === 'Escape') {
        event.preventDefault();
        setEditing(false);
        event.currentTarget.querySelector<HTMLButtonElement>('button[data-edit-tray]')?.focus();
      }
    }} aria-hidden={!visible} inert={!visible} style={{ '--tray-width': width + 'px', '--card-min': cardMin + 'px' }}>
      <DraggableSurface reclampOnContentResize onPointerMoveCapture={(event) => {
        if (event.currentTarget.querySelector('header')?.hasPointerCapture(event.pointerId)) moved.current = true;
      }} onPointerDownCapture={(event) => {
        if ((event.target as HTMLElement).closest('header')) clear();
      }} aria-label={visible ? 'Карты персонажа' : undefined} title={<GripVertical size={19} aria-label="Переместить карты" />}
        actions={<>
          {options.length > 0 && <IconButton size="xs" variant={editing ? 'primary' : 'ghost'} data-edit-tray
            aria-label={editLabel} aria-pressed={editing} title={editLabel} onClick={() => {
              clear();
              setEditing(!editing);
            }}>
            {editing ? <Check size={17} /> : <Pencil size={14} />}
          </IconButton>}
          {!editing && menu}
        </>} defaultPosition={position} followDefaultPosition className={styles.hand}>
        <div className={styles.row} data-wrap-labels={wrapLabels || undefined} ref={strip} onKeyDown={(event) => {
          const buttons = Array.from(strip.current?.querySelectorAll('button') ?? []);
          const i = buttons.indexOf(event.target as HTMLButtonElement);
          if (i < 0) return;
          const next = ({ ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: buttons.length - 1 } as Record<string, number>)[event.key];
          if (next == null) return;
          event.preventDefault();
          const target = Math.max(0, Math.min(next, buttons.length - 1));
          if (i !== target) {
            buttons[target]?.focus();
          }
        }}>
          {entries.map((entry) => (
            <ChoiceCard key={entry.key} className={styles.target} aria-label={entry.source.name} aria-description={editing ? 'Показывать в колоде' : entry.detail}
              selected={!editing && active?.key === entry.key} aria-pressed={editing ? !entry.hiddenFromTray : undefined}
              title={editing ? `${entry.hiddenFromTray ? 'Показать в колоде' : 'Скрыть из колоды'} — ${entry.source.name}` : undefined}
              onPointerEnter={(event) => { if (!editing && event.pointerType === 'mouse') peek(entry); }}
              onFocus={() => { if (!editing) peek(entry); }} onClick={() => editing ? toggleShortcut(entry) : pin(entry)}>
              <CardFront entry={entry} mini />
              <span aria-hidden="true" className={styles.spine}>{entry.source.name}</span>
              {editing && <span aria-hidden="true" className={styles.mark}>
                {entry.hiddenFromTray ? <Plus size={14} /> : <Minus size={14} />}
              </span>}
            </ChoiceCard>
          ))}
          {!entries.length && <span>Здесь пока нет карт</span>}
        </div>
        {max > min && <div className={styles.resize} role="slider" tabIndex={0} aria-label="Ширина колоды"
          title="Изменить ширину колоды. Двойной щелчок — автоширина"
          aria-valuemin={min} aria-valuemax={max} aria-valuenow={width} aria-valuetext={width + ' пикселей'}
          onDblClick={() => saveWidth()}
          onKeyDown={(event) => {
            const next = { ArrowLeft: width - 24, ArrowRight: width + 24, ArrowDown: width - 24,
              ArrowUp: width + 24, Home: min, End: max }[event.key];
            if (next == null) return;
            event.preventDefault();
            saveWidth(clamp(next));
          }}
          onPointerDown={(event) => {
            if (event.button !== 0 || resize.current) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            resize.current = { x: event.clientX, width, scale: moved.current ? 1 : 2 };
          }}
          onPointerMove={(event) => {
            const start = resize.current;
            if (start && event.currentTarget.hasPointerCapture(event.pointerId)) {
              setDraft(clamp(start.width + (event.clientX - start.x) * start.scale));
            }
          }}
          onPointerCancel={() => { resize.current = undefined; setDraft(undefined); }}
          onLostPointerCapture={() => {
            if (resize.current && draft !== undefined && draft !== resize.current.width) saveWidth(width);
            resize.current = undefined;
            setDraft(undefined);
          }}
        />}
      </DraggableSurface>
    </div>
  );
}
