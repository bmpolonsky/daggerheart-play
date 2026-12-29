import type { ReactNode } from 'react';
import type { GenericLibraryItem } from '../../../domain/content/types';
import { useState } from 'preact/hooks';
import { ChevronRight } from 'lucide-react';
import { AssetImage, Avatar, Button, ChoiceCard, Dialog, Notice, SearchField, SegmentedControl } from '../../components/common';
import { ancestrySelectionPresentation, filterAncestryOptions, type AncestryFeatureOption } from './ancestrySelectionPresentation';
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
  const [previewId, setPreviewId] = useState('');
  const singleOptions = filterAncestryOptions(view.singleOptions, singleQuery);
  return (
    <section className={styles.step} role="group" aria-label="Шаг: Родословная">
      <header className={styles.header}>
        <div className={styles.heading}>
          <h3 className="cinematic-builder-title">Родословная</h3>
          <SegmentedControl label="Тип родословной" value={view.mixed ? 'mixed' : 'single'}
            options={[{ value: 'single', label: 'Одна родословная' }, { value: 'mixed', label: 'Смешанная' }]}
            onChange={mode => onModeChange(mode === 'mixed')} />
        </div>
        {view.mixed && <div className={styles.pair} role="status" aria-label="Выбранные свойства родословной">
          {view.pair.map((text, index) => <span key={index}>{index + 1}. {text}</span>)}
        </div>}
        {view.issue && <Notice tone="error" role="alert">{view.issue}</Notice>}
      </header>
      {view.mixed ? <div className={`${styles.body} dh-scroll`} role="region" aria-label="Выбор свойств смешанной родословной" tabIndex={0}>
        <FeatureSelection title="Первое свойство" label="Первое свойство родословной" options={view.firstOptions} selected={view.first} onChange={onFirstChange} />
        <FeatureSelection title="Второе свойство" label="Второе свойство родословной" options={view.secondOptions} selected={view.second} onChange={onSecondChange} />
      </div> : <div className={`${styles.body} ${styles.singleBody} dh-scroll`} role="region" aria-label="Выбор родословной">
        <div className={`${styles.featureBlock} ${styles.singleList}`}>
          <SearchField size="sm" aria-label="Поиск родословной" placeholder="Найти родословную…" value={singleQuery} onInput={event => setSingleQuery(event.currentTarget.value)} />
          <div className={`${styles.options} dh-scroll`} role="region" aria-label="Родословные" tabIndex={0}>
            {singleOptions.map(item => <div key={item.id} className={styles.row}>
              <ChoiceCard selectionMark="corner" className={styles.option} selected={item.id === firstId} aria-pressed={item.id === firstId}
                data-ancestry-option onClick={event => {
                  // WebKit can leave focus on the detail being replaced instead of the clicked option.
                  event.currentTarget.focus({ preventScroll: true });
                  onFirstChange(item.id);
                }}>
                <Avatar src={item.imageUrl ?? undefined} fallback={initials(item.name)} size="sm" />
                <span className={styles.optionCopy}><strong>{item.name}</strong><span>{item.featureNames}</span></span>
              </ChoiceCard>
              <ChoiceDetails label={`о родословной «${item.name}»`} onOpen={() => setPreviewId(item.id)} />
            </div>)}
            {!singleOptions.length && <p className={styles.empty}>Родословные не найдены.</p>}
          </div>
        </div>
        <SingleAncestryDetail view={view} />
        {previewId && <SingleAncestryDetail view={ancestrySelectionPresentation(ancestries, previewId)}
          onClose={() => setPreviewId('')} />}
      </div>}
    </section>
  );
}

// A new selection must not inherit a native keyboard scroll animation still
// targeting the old detail element. Keep disclosure state outside that keyed
// element so comparing ancestries does not unexpectedly close their descriptions.
// Leaving single-ancestry mode still unmounts this component and resets it.
function SingleAncestryDetail({ view, onClose }: {
  view: ReturnType<typeof ancestrySelectionPresentation>; onClose?: () => void;
}) {
  const [descriptionOpen, setDescriptionOpen] = useState(false);
  const item = view.firstAncestry;
  const features = view.singleFeatures.map(feature => <div className={styles.feature} key={feature.id}>
    <strong>{feature.name}</strong><p>{feature.description}</p>
  </div>);
  const description = item && (view.singleDescription || item.imageUrl) ? <>
    {item.imageUrl && <AssetImage src={item.imageUrl} className={styles.ancestryArt} alt={item.name} />}
    {view.singleDescription && <p>{view.singleDescription}</p>}
  </> : null;
  if (onClose && item) return <AncestryPreview title={item.name} onClose={onClose}>
    {features}
    <div className={styles.description}>{description}</div>
  </AncestryPreview>;
  return (
    <section key={item?.id ?? 'empty'} className={`${styles.singleDetail} dh-scroll`} aria-label="Свойства выбранной родословной" tabIndex={0}>
      {item ? <>
        <h4>{item.name}</h4>
        {features}
        {description && <details className={styles.description} open={descriptionOpen} onToggle={event => setDescriptionOpen(event.currentTarget.open)}>
          <summary><ChevronRight className={styles.descriptionChevron} size={16} aria-hidden="true" /><span>Описание родословной</span></summary>
          {description}
        </details>}
      </> : <p className={styles.empty}>Родословная ещё не выбрана.</p>}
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

function FeatureSelection({ title, label, options, selected, onChange }: {
  title: string; label: string; options: AncestryFeatureOption[]; selected: AncestryFeatureOption | null; onChange: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [preview, setPreview] = useState<AncestryFeatureOption | null>(null);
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
        <ChoiceDetails label={`о свойстве «${item.subtitle}» родословной «${item.title}»`} onOpen={() => setPreview(item)} />
      </div>)}
      {!filtered.length && <p className={styles.empty}>Свойства не найдены.</p>}
    </div>
    {preview && <AncestryPreview title={preview.title} onClose={() => setPreview(null)}>
      <div className={styles.feature}>
        <strong>{preview.subtitle}</strong><p>{preview.description || 'Описание свойства отсутствует.'}</p>
      </div>
    </AncestryPreview>}
    <div className={styles.feature} aria-label="Описание выбранного свойства">
      {selected ? <><strong>{selected.subtitle}</strong><p>{selected.description || 'Описание свойства отсутствует.'}</p></>
        : <p className={styles.empty}>Свойство ещё не выбрано.</p>}
    </div>
  </section>;
}
