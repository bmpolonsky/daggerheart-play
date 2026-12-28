/** @jsxImportSource preact */
import { equipmentPickerImageBackdrop } from '../../../../domain/content/equipmentPresentation';
import { useMemo } from 'preact/hooks';
import { ChevronRight, Shield } from 'lucide-react';
import { AssetImage, ChoiceCard, SelectControl } from '../../../components/common';
import type { LibraryEntry } from './libraryDetailTypes';
import { catalogSections, equipmentLabels, metrics, visibleMetrics } from './catalog';

interface CatalogListProps {
  entries: LibraryEntry[];
  selectedId?: string;
  onSelect: (entry: LibraryEntry) => void;
}

function jumpToCategory(select: HTMLSelectElement) {
  const list = select.closest<HTMLElement>('.player-library-list');
  const destination = list?.querySelector<HTMLElement>(`[data-equipment="${select.value}"]`);
  select.value = select.closest<HTMLElement>('[data-equipment]')?.dataset.equipment ?? '';
  if (!list || !destination) return;
  list.scrollTop += destination.getBoundingClientRect().top - list.getBoundingClientRect().top;
  destination.querySelector<HTMLButtonElement>('.player-library-card')?.focus({ preventScroll: true });
}

export function CatalogList({ entries, selectedId, onSelect }: CatalogListProps) {
  const sections = useMemo(() => catalogSections(entries), [entries]);
  return (
    <>
      {sections.map(({ category, columns, mixed, rows }) => {
        const media = rows.some(row => row.imageUrl || row.adversary);
        const heading = category ? equipmentLabels[category] : 'Название';
        const tracks = columns.map(key => `${metrics[key][1]}px`).join(' ');
        return (
          <section key={category ?? 'entries'} data-equipment={category} aria-label={category ? heading : undefined}
            className={`catalog-group ${mixed ? 'catalog-mixed' : ''}`}
            style={{ '--catalog-tracks': tracks || 'auto' }}>
            {(category || columns.length > 0) && (
              <div className="catalog-columns">
                {category && sections.length > 1 ? (
                  <SelectControl aria-label="Категория снаряжения" value={category}
                    onChange={event => jumpToCategory(event.currentTarget)}>
                    {sections.map(group => group.category && (
                      <option key={group.category} value={group.category}>{equipmentLabels[group.category]}</option>
                    ))}
                  </SelectControl>
                ) : <span>{heading}</span>}
                {columns.map(key => <span key={key}>{metrics[key][0]}</span>)}
              </div>
            )}
            {rows.map(entry => {
              const data = entry.comparison;
              const keys = mixed && data ? visibleMetrics(data) : columns;
              const subtitle = category ? '' : data?.subtitle ?? entry.kicker;
              return (
                <ChoiceCard key={entry.id} className="player-library-card catalog-grid"
                  selected={selectedId === entry.id} aria-pressed={selectedId === entry.id}
                  onClick={() => onSelect(entry)}>
                  {media && (
                    <span className="catalog-art" aria-hidden="true">
                      {entry.imageUrl ? <AssetImage src={entry.imageUrl} alt="" data-art-backdrop={equipmentPickerImageBackdrop(entry.imageUrl)} /> : <Shield size={20} />}
                    </span>
                  )}
                  <span className="catalog-identity">
                    <strong>{entry.title}</strong>
                    {subtitle && <span className="player-library-card__kicker">{subtitle}</span>}
                  </span>
                  {keys.length > 0 && (
                    <span className="catalog-values">
                      {keys.map(key => (
                        <span key={key} className="catalog-cell">
                          <span className="catalog-label">{metrics[key][0]} </span>
                          <span>{data?.values[key] === '' ? '—' : data?.values[key] ?? '—'}</span>
                        </span>
                      ))}
                    </span>
                  )}
                  <ChevronRight className="catalog-arrow" size={16} aria-hidden="true" />
                </ChoiceCard>
              );
            })}
          </section>
        );
      })}
    </>
  );
}
