import type { ReactNode } from 'react';
import type { GenericLibraryItem } from '../../../domain/content/types';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Avatar, Button, ChoiceCard, Dialog, Notice, SearchField, SegmentedControl } from '../../components/common';
import { ancestrySelectionPresentation, filterAncestryOptions, type AncestryFeatureOption } from './ancestrySelectionPresentation';
import { ChoiceGallery } from './ChoiceGallery';
import { ChoiceDetails } from './ChoiceDetails';
import { initials } from './formatting';
import styles from './AncestrySelectionStep.module.css';

export interface AncestrySelectionStepProps {
  ancestries: GenericLibraryItem[];
  firstId: string;
  secondId?: string;
  onModeChange: (mixed: boolean) => void;
  onFirstChange: (id: string) => void;
  onSecondChange: (id: string) => void;
}

export function AncestrySelectionStep({ ancestries, firstId, secondId, onModeChange, onFirstChange, onSecondChange }: AncestrySelectionStepProps) {
  const view = ancestrySelectionPresentation(ancestries, firstId, secondId);
  const [singleQuery, setSingleQuery] = useState('');
  const step = useRef<HTMLElement>(null);
  const [inline, setInline] = useState(false);
  const [preview, setPreview] = useState<{ id: string; position: 0 | 1; trigger: HTMLButtonElement } | null>(null);
  const singleOptions = filterAncestryOptions(view.singleOptions, singleQuery);
  const feature = view.mixed && preview
    ? (preview.position ? view.secondOptions : view.firstOptions).find(item => item.id === preview.id) : null;

  useLayoutEffect(() => {
    const element = step.current!;
    const measure = () => setInline(element.clientWidth >= 816 && element.clientHeight >= 290);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [view.mixed]);

  useLayoutEffect(() => {
    if (!inline || !preview) return;
    const reader = step.current?.querySelector<HTMLElement>('[data-ancestry-reader]');
    if (reader) {
      reader.scrollTop = 0;
      reader.focus({ preventScroll: true });
    }
  }, [inline, preview]);

  const close = () => {
    setPreview(null);
    if (preview?.trigger.isConnected) preview.trigger.focus({ preventScroll: true });
    else step.current?.querySelector<HTMLInputElement>('input[type=search]')?.focus();
  };
  const show = (id: string, position: 0 | 1, trigger: HTMLButtonElement) => {
    if (preview?.id === id && preview.position === position) close();
    else setPreview({ id, position, trigger });
  };
  const choose = (id: string, position: 0 | 1) => {
    setPreview(null);
    (position ? onSecondChange : onFirstChange)(id);
  };
  const picked = [view.first, view.second];
  return (
    <section ref={step} className={styles.step} role="group" aria-label="Шаг: Родословная" onKeyDown={event => {
      if (inline && preview && event.key === 'Escape') {
        event.stopPropagation();
        event.preventDefault();
        close();
      }
    }}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <h3 className="cinematic-builder-title">Родословная</h3>
          <SegmentedControl label="Тип родословной" value={view.mixed ? 'mixed' : 'single'}
            options={[{ value: 'single', label: 'Одна родословная' }, { value: 'mixed', label: 'Смешанная' }]}
            onChange={mode => { setPreview(null); onModeChange(mode === 'mixed'); }} />
        </div>
        {!view.mixed && <SearchField size="sm" aria-label="Поиск родословной" placeholder="Найти родословную…" value={singleQuery} onInput={event => setSingleQuery(event.currentTarget.value)} />}
        {!view.mixed && view.issue && <Notice tone="error" role="alert">{view.issue}</Notice>}
        {view.mixed && !inline && <div className={styles.pair} role="status" aria-label="Выбранные свойства родословной">
          {view.pair.map((text, index) => <span key={index}>{index + 1}. {text}</span>)}
        </div>}
      </header>
      {view.mixed ? <div className={`${styles.body} ${inline ? styles.columns : ''} dh-scroll`} role="region" aria-label="Выбор свойств смешанной родословной" tabIndex={0}>
        {([0, 1] as const).map(position => <FeatureSelection key={position} inline={inline}
          title={position ? 'Второе свойство' : 'Первое свойство'}
          options={position ? view.secondOptions : view.firstOptions} selected={picked[position]}
          onChange={id => choose(id, position)} onRead={(id, trigger) => show(id, position, trigger)}
          reading={inline && preview?.position === position ? preview.id : undefined} />)}
        {inline && <section className={`${styles.singleDetail} ${styles.panel} dh-scroll`} tabIndex={0}
          aria-label="Описание свойств" data-ancestry-reader>
          {feature && <div className={styles.sample}>
            <PreviewHeading onClose={close} />
            <FeatureDescription feature={feature} position={preview?.position} />
          </div>}
          {view.issue && <Notice tone="error" role="alert">{view.issue}</Notice>}
          <div role="status" aria-label="Выбранные свойства родословной">
            <h4>Ваш выбор</h4>
            {picked.map((item, index) => <FeatureDescription key={index} feature={item} position={index} />)}
          </div>
        </section>}
        {!inline && feature && <AncestryPreview title={feature.title} onClose={close}>
          <FeatureDescription feature={feature} />
        </AncestryPreview>}
        {!inline && view.issue && <Notice tone="error" role="alert">{view.issue}</Notice>}
      </div> : <ChoiceGallery kind="ancestry" items={singleOptions}
        selected={[firstId]} choose={id => choose(id, 0)} />}
    </section>
  );
}

function AncestryPreview({ title, onClose, children }: {
  title: string; onClose: () => void; children: ReactNode;
}) {
  return <Dialog className={styles.preview} aria-label={title} title={<h3>{title}</h3>} onClose={onClose}
    actions={<Button type="button" onClick={onClose}>К списку</Button>}>
    <div className={`${styles.previewBody} dh-scroll`} tabIndex={0}>{children}</div>
  </Dialog>;
}

function PreviewHeading({ onClose, selected }: { onClose: () => void; selected?: string }) {
  return <div className={styles.previewHeading}>
    <strong>Просмотр</strong>
    <Button variant="ghost" size="sm" onClick={onClose} aria-label="Закрыть просмотр">Закрыть</Button>
    {selected && <span>Выбрано — {selected}</span>}
  </div>;
}

function FeatureDescription({ feature, position }: { feature: AncestryFeatureOption | null; position?: number }) {
  return <div className={styles.feature} aria-label={position === undefined ? 'Описание выбранного свойства' : position ? 'Описание второго свойства' : 'Описание первого свойства'}>
    {position !== undefined && <div className={styles.source}><b>{position + 1}</b>{feature?.title || (position ? 'Второе свойство' : 'Первое свойство')}</div>}
    {feature ? <><strong>{feature.subtitle}</strong><p>{feature.description || 'Описание свойства отсутствует.'}</p></>
      : <p className={styles.empty}>Свойство ещё не выбрано.</p>}
  </div>;
}

function FeatureSelection({ title, options, selected, onChange, onRead, reading, inline }: {
  title: string; inline: boolean; reading?: string; onRead: (id: string, trigger: HTMLButtonElement) => void;
  options: AncestryFeatureOption[]; selected: AncestryFeatureOption | null; onChange: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const label = title + ' родословной';
  const filtered = filterAncestryOptions(options, query);
  return <section className={styles.featureBlock} role="group" aria-label={label}>
    <h4>{title}</h4>
    <SearchField size="sm" aria-label={`Поиск: ${title}`} placeholder="Найти родословную или свойство…" value={query} onInput={event => setQuery(event.currentTarget.value)} />
    <div className={`${styles.options} dh-scroll`} role="region" aria-label={`Варианты: ${label}`} tabIndex={0}>
      {filtered.map(item => <div key={item.id} className={styles.row}>
        <ChoiceCard selectionMark="corner" className={styles.option} selected={item.id === selected?.id} aria-pressed={item.id === selected?.id}
          aria-label={`${item.title} — ${item.subtitle}`} data-ancestry-option onClick={event => {
            event.currentTarget.focus({ preventScroll: true });
            onChange(item.id);
          }}>
          <Avatar src={item.imageUrl ?? undefined} fallback={initials(item.title)} size="sm" />
          <span className={styles.optionCopy}><strong>{item.title}</strong><span>{item.subtitle}</span></span>
        </ChoiceCard>
        {(!inline || selected?.id !== item.id) && <ChoiceDetails viewing={reading === item.id} label={`о свойстве «${item.subtitle}» родословной «${item.title}»`} onOpen={trigger => onRead(item.id, trigger)} />}
      </div>)}
      {!filtered.length && <p className={styles.empty}>Свойства не найдены.</p>}
    </div>
    {!inline && <FeatureDescription feature={selected} />}
  </section>;
}
