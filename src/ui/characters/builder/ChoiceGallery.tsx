import { ChevronRight, LayoutGrid, List, X } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { useId, useState } from 'preact/hooks';
import { cleanMarkdownText } from '../../../core/utils/markdownText';
import type { GenericLibraryItem } from '../../../domain/content/types';
import { AssetImage, Button, ChoiceCard, Dialog, IconButton } from '../../components/common';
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
  return <div className={styles.gallery + ' dh-scroll'} role="region" aria-label={labels[kind]} data-gallery={kind}>
    <Suspense fallback={<p role="status">Загружаем карты…</p>}>
      {items.map(item => <GalleryChoice key={item.id} kind={kind} item={item} selected={selected.includes(item.id)} choose={choose} />)}
    </Suspense>
    {!items.length && <p>{kind === 'ancestry' ? 'Родословные не найдены.' : 'Нет доступных вариантов.'}</p>}
  </div>;
}

function GalleryChoice({ kind, item, selected, choose }: {
  kind: GalleryKind; item: GenericLibraryItem; selected: boolean; choose: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const category = kind === 'cards' ? 'domain-card' : kind;
  const close = () => setOpen(false);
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
    <Button className={styles.more} type="button" size="sm" variant="ghost" aria-haspopup="dialog"
      aria-expanded={open} aria-label={'Подробнее о «' + item.name + '»'}
      iconAfter={<ChevronRight size={15} aria-hidden="true" />}
      onClick={event => { event.currentTarget.focus({ preventScroll: true }); setOpen(true); }}>Подробнее</Button>
    {open && <Dialog className={styles.reader} aria-label={item.name} onClose={close}
      title={<h3>{item.name}</h3>} actions={<IconButton aria-label="Закрыть карту" variant="ghost" onClick={close}><X size={19} /></IconButton>}>
      <div className={styles.full + ' dh-scroll'} tabIndex={0}>
        <EditorCard category={category} item={item} />
        {kind === 'ancestry' && (item.imageUrl || item.body) && <details className={styles.lore}>
          <summary>Описание родословной</summary>
          {item.imageUrl && <AssetImage src={item.imageUrl} alt={item.name} />}
          {cleanMarkdownText(item.body, { stripEmphasis: true })}
        </details>}
      </div>
    </Dialog>}
  </article>;
}
