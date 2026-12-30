import { ChevronRight, LayoutGrid, List, X } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { cleanMarkdownText } from '../../../core/utils/markdownText';
import type { GenericLibraryItem } from '../../../domain/content/types';
import { AssetImage, Button, ChoiceCard, IconButton, ListDetailLayout, Surface } from '../../components/common';
import styles from './ChoiceGallery.module.css';

const EditorCard = lazy(() => import('./EditorCard'));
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

export function ChoiceGallery({ kind, items, selected, choose }: {
  kind: GalleryKind;
  items: GenericLibraryItem[];
  selected: string[];
  choose: (id: string) => void;
}) {
  const [reading, setReading] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const reader = useRef<HTMLElement | null>(null);
  const item = items.find(item => item.id === reading);
  const close = () => {
    setReading(null);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  };
  useLayoutEffect(() => {
    if (item) reader.current?.focus({ preventScroll: true });
  }, [item?.id]);
  const category = kind === 'cards' ? 'domain-card' : kind;
  return <ListDetailLayout className={styles.workspace}
    onKeyDown={event => {
      if (item && event.key === 'Escape') {
        event.stopPropagation();
        event.preventDefault();
        close();
      }
    }}
    list={<div className={styles.gallery + ' dh-scroll'} role="region" aria-label={labels[kind]} data-gallery={kind}>
      <Suspense fallback={<p role="status">Загружаем карты…</p>}>
        {items.map(item => <GalleryChoice key={item.id} kind={kind} item={item} selected={selected.includes(item.id)} choose={choose}
          open={reading === item.id} onRead={button => { trigger.current = button; setReading(item.id); }} />)}
      </Suspense>
      {!items.length && <p>{kind === 'ancestry' ? 'Родословные не найдены.' : 'Нет доступных вариантов.'}</p>}
    </div>}
    detail={item && <Surface className={styles.reader} tone="solid" padding="sm" role="region" aria-label={item.name} tabIndex={-1} elementRef={reader}>
      <header className={styles.readerHeader}>
        <h3>{item.name}</h3>
        <IconButton aria-label="Закрыть карту" variant="ghost" onClick={close}><X size={19} /></IconButton>
      </header>
      <div key={item.id} className={styles.full + ' dh-scroll'} tabIndex={0}>
        <Suspense fallback={<p role="status">Загружаем карту…</p>}><EditorCard category={category} item={item} /></Suspense>
        {kind === 'ancestry' && (item.imageUrl || item.body) && <details className={styles.lore}>
          <summary>Описание родословной</summary>
          {item.imageUrl && <AssetImage src={item.imageUrl} alt={item.name} />}
          {cleanMarkdownText(item.body, { stripEmphasis: true })}
        </details>}
      </div>
    </Surface>} />;
}

function GalleryChoice({ kind, item, selected, choose, open, onRead }: {
  kind: GalleryKind; item: GenericLibraryItem; selected: boolean; choose: (id: string) => void;
  open: boolean; onRead: (button: HTMLButtonElement) => void;
}) {
  const id = useId();
  const category = kind === 'cards' ? 'domain-card' : kind;
  return <article className={styles.item}>
    <div className={styles.slot}>
      <div id={id}><EditorCard category={category} item={item} /></div>
      <ChoiceCard className={styles.pick} selectionMark="corner" selected={selected}
        data-ancestry-option={kind === 'ancestry' || undefined}
        aria-label={item.name} aria-describedby={id}
        onClick={event => { event.currentTarget.focus({ preventScroll: true }); choose(item.id); }}>
        <span className={styles.hidden}>{item.name}</span>
      </ChoiceCard>
    </div>
    <Button className={styles.more} type="button" size="sm" variant="ghost"
      aria-expanded={open} aria-label={'Подробнее о «' + item.name + '»'}
      iconAfter={<ChevronRight size={15} aria-hidden="true" />}
      onClick={event => onRead(event.currentTarget)}>Подробнее</Button>
  </article>;
}
