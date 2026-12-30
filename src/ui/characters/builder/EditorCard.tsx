import { useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import type { ComponentType, ReactNode } from 'react';
import { CardPreview as PrintPreview } from '@cards/components/workspace/CardPreview';
import { mapTemplateItem, type TemplateCategoryId } from '@cards/lib/api';
import { buildCardFieldsFromTemplate } from '@cards/lib/cardBuilder';
import { CARD_TYPE_CONFIG, createEmptyCardFields } from '@cards/lib/cardTypes';
import { renderMarkdown } from '@cards/lib/markdown';
import { applyDomainAssets } from '@cards/lib/templateAssets';
import { domainService } from '@cards/services/domainService';
import '@cards/App.css';
import '@cards/index.css';
import '@cards/card-site-base.css';
import '@cards/card-source.css';
import { useStream } from '../../../core/hooks/useStream';
import type { GenericLibraryItem, RawAdversaryFeature } from '../../../domain/content/types';
import { printSourceFor } from '../../../domain/content/mappers';
import { useAssetUrl } from '../../components/common/useAssetUrl';
import styles from './ChoiceGallery.module.css';
import { domainLabel } from './formatting';
import { cleanMarkdownText } from '../../../core/utils/markdownText';

// The tool uses Preact JSX directly, while the wizard is typed against React compat.
const CardPreview = PrintPreview as unknown as ComponentType<Parameters<typeof PrintPreview>[0]>;

// Keep the print styling without adding navigation targets inside a choice.
function printText(value: string) {
  return renderMarkdown(value).replace(/<a [^>]*>/g, '<roll>').replaceAll('</a>', '</roll>');
}

function features(list?: RawAdversaryFeature[]) {
  return list?.map((f, index) => ({ id: f.id ?? index, name: f.name ?? '', main_body: f.main_body ?? f.text ?? '' }));
}

function templateFor(category: TemplateCategoryId, item: GenericLibraryItem) {
  const raw = printSourceFor(item);
  return mapTemplateItem(category, {
    ...raw, slug: item.slug, name: item.name, level: item.level ?? (Number(raw.level) || null),
    description: raw.description ?? undefined, short_description: raw.short_description ?? undefined,
    main_body: raw.main_body ?? raw.mainBody ?? undefined,
    features: features(raw.features), foundation_features: features(raw.foundation_features),
    // Only the foundation is available at the initial subclass choice.
    specialization_features: undefined, mastery_features: undefined,
  });
}

// Render the original editor canvas at its native size and scale the whole result.
// Container queries inside the print template must never see the thumbnail width.
export default function EditorCard({ category, item }: { category: TemplateCategoryId; item: GenericLibraryItem }) {
  const domains = useStream(domainService.domains$);
  useLayoutEffect(() => {
    if (category === 'subclass' || category === 'domain-card') domainService.ensureLoaded();
  }, [category]);
  const template = useMemo(() => templateFor(category, item), [item, category]);
  const image = useAssetUrl(item.imageUrl || template.image || '');
  const fields = useMemo(() => applyDomainAssets(buildCardFieldsFromTemplate(template).cardFields, category),
    [template, category, domains]);
  const config = CARD_TYPE_CONFIG[category];
  return <EditorFrame>
    <CardPreview cardFields={fields} typeConfig={config} cardLabel={fields.label || config.cardLabel}
      cardImage={image || template.image} customImage={null} selectedCard={template}
      preludeHtml={printText(fields.prelude)} descriptionHtml={printText(fields.description)}
      spellcastHtml={printText(fields.spellcast).replace(/^<p>/, '').replace(/<\/p>$/, '')} />
  </EditorFrame>;
}

export interface ClassGalleryItem {
  id: string;
  name: string;
  className: string;
  domains: string[];
  imageUrl: string | null;
  body: string;
  featureNames: string[];
  evasion?: number;
  hp?: number;
}

// A class is a UI summary, not a new printable resource. Keep the subclass
// illustration/frame and domain flag, but label it honestly and show only facts.
export function EditorClassCard({ item }: { item: ClassGalleryItem }) {
  const domains = useStream(domainService.domains$);
  useLayoutEffect(() => { domainService.ensureLoaded(); }, []);
  const image = useAssetUrl(item.imageUrl || '/image/wip.webp');
  const fields = useMemo(() => {
    const summary = cleanMarkdownText(item.body, { stripEmphasis: true }).split(/\n\s*\n/)[0].trim();
    const stats = [
      item.evasion != null ? `**Уклонение: ${item.evasion}**` : '',
      item.hp != null ? `**Раны: ${item.hp}**` : ''
    ].filter(Boolean).join('　');
    const features = item.featureNames.length ? "**Свойства:** " + item.featureNames.join(", ") : "";
    return applyDomainAssets({
      ...createEmptyCardFields(), slug: item.id, customClasses: 'class-choice-print',
      title: item.name, label: 'Класс', domainPrimary: item.domains[0]?.toLowerCase() || '',
      domainSecondary: item.domains[1]?.toLowerCase() || '',
      spellcast: item.domains.map(domainLabel).join(' + '),
      description: [stats, summary, features].filter(Boolean).join('\n\n')
    }, 'subclass');
  }, [item, domains]);
  return <EditorFrame>
    <CardPreview cardFields={fields} typeConfig={CARD_TYPE_CONFIG.subclass} cardLabel="Класс"
      cardImage={image || null} customImage={null} selectedCard={null}
      preludeHtml="" descriptionHtml={printText(fields.description)}
      spellcastHtml={printText(fields.spellcast).replace(/^<p>/, '').replace(/<\/p>$/, '')} />
  </EditorFrame>;
}

function EditorFrame({ children }: { children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = frame.current!;
    const scale = () => root.style.setProperty('--preview-scale', String(root.getBoundingClientRect().width / root.firstElementChild!.clientWidth));
    const observer = new ResizeObserver(scale);
    observer.observe(root);
    scale();
    return () => observer.disconnect();
  }, []);
  return <div ref={frame} className={styles.frame}>
    <div className={styles.canvas + ' tool-viewport--cards'}>
      <div className="russian">{children}</div>
    </div>
  </div>;
}
