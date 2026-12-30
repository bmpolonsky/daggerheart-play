import { ChevronRight, LayoutGrid, List, X } from 'lucide-react';
import { lazy, Suspense, type ReactNode } from 'react';
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { cleanMarkdownText } from '../../../core/utils/markdownText';
import type { GenericLibraryItem } from '../../../domain/content/types';
import { Button, ChoiceCard, IconButton, ListDetailLayout, Surface } from '../../components/common';
import type { ClassGalleryItem } from './EditorCard';
import styles from './ChoiceGallery.module.css';

const EditorCard = lazy(() => import('./EditorCard'));
const EditorClassCard = lazy(() => import('./EditorCard').then(module => ({ default: module.EditorClassCard })));
type GalleryKind = 'ancestry' | 'subclass' | 'community' | 'cards';

export interface GalleryView {
  cards: boolean;
  change: (cards: boolean) => void;
}

export function GallerySwitch({ view }: { view: GalleryView }) {
  const Icon = view.cards ? List : LayoutGrid;
  return <Button type="button" className={styles.switcher} size="action"
    iconBefore={<Icon size={17} aria-hidden="true" />} onClick={() => view.change(!view.cards)}>
    {view.cards ? 'Списком' : 'Картами'}
  </Button>;
}

const labels = { ancestry: 'Родословные', community: 'Сообщества', subclass: 'Подклассы', cards: 'Карты доменов' };

// Only show prose that adds information beyond the printed properties/prelude.
function ancestryLore(item: GenericLibraryItem) {
  const description = item.raw.main_body ?? item.raw.mainBody ?? item.raw.description ?? '';
  return cleanMarkdownText(description, { stripEmphasis: true }).replace(/\n(?:[ \t]*\n){2,}/g, '\n\n').trim();
}

export function ChoiceGallery({ kind, items, selected, choose }: {
  kind: GalleryKind;
  items: GenericLibraryItem[];
  selected: string[];
  choose: (id: string) => void;
}) {
  const [hidden, setHidden] = useState<string | null>(null);
  const [narrowDetailOpen, setNarrowDetailOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const reader = useRef<HTMLElement | null>(null);
  const item = kind === 'ancestry' && selected[0] !== hidden ? items.find(item => item.id === selected[0]) : undefined;
  const lore = item && ancestryLore(item);
  const close = () => {
    setHidden(selected[0]);
    setNarrowDetailOpen(false);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  };
  useLayoutEffect(() => {
    if (item && narrowDetailOpen && window.matchMedia('(max-width: 1120px)').matches) {
      reader.current?.focus({ preventScroll: true });
    }
  }, [item?.id, narrowDetailOpen]);
  const category = kind === 'cards' ? 'domain-card' : kind;
  return <ListDetailLayout className={styles.workspace} narrowDetailOpen={narrowDetailOpen}
    onKeyDown={event => {
      if (lore && event.key === 'Escape') {
        event.stopPropagation();
        event.preventDefault();
        close();
      }
    }}
    list={<div className={styles.gallery + ' dh-scroll'} role="region" aria-label={labels[kind]} data-gallery={kind}>
      <Suspense fallback={<p role="status">Загружаем карты…</p>}>
        {items.map(item => <GalleryChoice key={item.id} name={item.name} ancestry={kind === 'ancestry'} selected={selected.includes(item.id)}
          choose={button => {
            trigger.current = button;
            choose(item.id);
            if (kind === 'ancestry') {
              setHidden(null);
              setNarrowDetailOpen(true);
            }
          }}>
          <EditorCard category={category} item={item} />
        </GalleryChoice>)}
      </Suspense>
      {!items.length && <p>{kind === 'ancestry' ? 'Родословные не найдены.' : 'Нет доступных вариантов.'}</p>}
    </div>}
    detail={item && lore && <Surface className={styles.reader} tone="solid" padding="sm" role="region" aria-label={item.name} tabIndex={-1} elementRef={reader}>
      <header className={styles.readerHeader}>
        <h3>{item.name}</h3>
        <IconButton aria-label="Закрыть описание" variant="ghost" onClick={close}><X size={19} /></IconButton>
      </header>
      <div key={item.id} className={styles.full + ' dh-scroll'} tabIndex={0}>
        <div className={styles.lore}>{lore}</div>
      </div>
    </Surface>} />;
}

export function ClassChoiceGallery({ items, selected, choose, read }: {
  items: ClassGalleryItem[]; selected?: string;
  choose: (id: string, name: string) => void;
  read: (id: string, button: HTMLButtonElement) => void;
}) {
  return <div className={styles.gallery + ' ' + styles.classGallery + ' dh-scroll'} role="region" aria-label="Классы" data-gallery="class">
    <Suspense fallback={<p role="status">Загружаем карты…</p>}>
      {items.map(item => <GalleryChoice key={item.id} name={item.name} selected={selected === item.id}
        choose={() => choose(item.id, item.name)} extra={<Button className={styles.mobileDetails} type="button" size="sm" variant="ghost"
          aria-label={'Описание класса «' + item.name + '»'} iconAfter={<ChevronRight size={15} />}
          onClick={event => read(item.id, event.currentTarget)}>Описание</Button>}>
        <EditorClassCard item={item} />
      </GalleryChoice>)}
    </Suspense>
    {!items.length && <p>Класс не найден. Попробуйте другое название или домен.</p>}
  </div>;
}

function GalleryChoice({ name, ancestry, selected, choose, children, extra }: {
  name: string; ancestry?: boolean; selected: boolean; choose: (button: HTMLButtonElement) => void; children: ReactNode; extra?: ReactNode;
}) {
  const id = useId();
  return <article className={styles.item}>
    <div className={styles.slot}>
      <div id={id}>{children}</div>
      <ChoiceCard className={styles.pick} selectionMark="corner" selected={selected}
        data-ancestry-option={ancestry || undefined}
        aria-label={name} aria-describedby={id}
        onClick={event => { event.currentTarget.focus({ preventScroll: true }); choose(event.currentTarget); }}>
        <span className={styles.hidden}>{name}</span>
      </ChoiceCard>
    </div>
    {extra}
  </article>;
}
