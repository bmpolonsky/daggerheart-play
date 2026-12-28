/** @jsxImportSource preact */
import { Plus, SlidersHorizontal } from 'lucide-react';
import { localPlayerMode } from '../../../../app/routing';
import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import type { ContentLibraryView } from '../../../../services/ContentService';
import type { LibraryRuleEntry } from '../../../../domain/content/types';
import { contentService } from '../../../../services/serviceRegistry';
import { Button } from '../../../components/common/Button';
import { SelectControl } from '../../../components/common/Field';
import { SearchField } from '../../../components/common/SearchField';
import { ViewModeSwitch } from '../../../components/common/ViewModeSwitch';
import { SegmentedControl } from '../../../components/common/SegmentedControl';
import { Toolbar, SectionHeader } from '../../../components/common';
import { compendiumCollectionLabel } from './compendiumCollections';
import { Notice } from '../../../components/common/Notice';
import type { CompendiumEditorTarget } from './CompendiumEntityEditor';
import { LibraryResults } from './LibraryResults';

export function SharedToolsLibraryTab({
  libraryView,
  copyEntrySlug,
  standalone = false,
  editable = false,
  onEditorDirtyChange,
  onCopyEntryConsumed,
  onEntrySelectionChange,
  selectedEntrySlug,
  targetCharacterId,
  targetRule
}: {
  libraryView: ContentLibraryView;
  copyEntrySlug?: string | null;
  standalone?: boolean;
  editable?: boolean;
  onEditorDirtyChange?: (dirty: boolean) => void;
  onCopyEntryConsumed?: () => void;
  onEntrySelectionChange?: (slug: string | null) => void;
  selectedEntrySlug?: string | null;
  targetCharacterId?: string | null;
  targetRule?: LibraryRuleEntry | null;
}) {
  const editableCollection = editable && libraryView.selectedCollection !== 'rules' ? libraryView.selectedCollection : null;
  const [editorTarget, setEditorTarget] = useState<CompendiumEditorTarget | null>(null);
  const [editorDirty, setEditorDirty] = useState(false);
  const [compact, setCompact] = useState(true);
  const [showFilters, setShowFilters] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const sourceOptions = useMemo(() => [
    { value: 'all', label: 'Все' },
    { value: 'core', label: 'Основная книга' },
    { value: 'hope-and-fear', label: 'Hope & Fear' },
    { value: 'void', label: 'The Void' },
    ...(standalone || localPlayerMode ? [] : [{ value: 'homebrew', label: 'Свои' }])
  ], [standalone]);
  useEffect(() => {
    setEditorTarget((current) => current && current.collection !== libraryView.selectedCollection ? null : current);
  }, [libraryView.selectedCollection]);
  const updateDirty = useCallback((dirty: boolean) => {
    setEditorDirty(dirty);
    onEditorDirtyChange?.(dirty);
  }, [onEditorDirtyChange]);
  const createEntry = () => {
    if (!editableCollection) return;
    if (editorDirty && typeof window !== 'undefined' && !window.confirm('Отменить несохранённые изменения?')) return;
    setEditorTarget({ collection: editableCollection, raw: contentService.createCustomCopy(editableCollection), persisted: false });
  };

  return (
    <section className={`player-tools-section player-library-section ${compact ? 'library-compact' : ''} ${showFilters ? 'library-filters-open' : ''} ${editableCollection ? 'player-library-section--has-actions' : ''} ${editorTarget ? 'player-library-section--editing' : ''} ${detailOpen ? 'player-library-section--detail-open' : ''}`.trim()}>
      <SectionHeader className="catalog-heading" title={compendiumCollectionLabel(libraryView.selectedCollection)}
        actions={<Toolbar aria-label="Действия справочника">
          {editableCollection && <Button size="action" iconBefore={<Plus size={17} aria-hidden="true" />} onClick={createEntry}>Создать</Button>}
        </Toolbar>} />
      <div className="player-library-controls">
        <SearchField
          className="player-library-search"
          aria-label="Поиск по справочнику"
          value={libraryView.searchTerm}
          onInput={(event) => {
            onEntrySelectionChange?.(null);
            contentService.setSearchTerm(event.currentTarget.value);
          }}
          placeholder="Поиск"
        />
        <Button className="catalog-filter-button" size="action" aria-expanded={showFilters}
          onClick={() => setShowFilters(!showFilters)} iconBefore={<SlidersHorizontal size={17} aria-hidden="true" />}>
          Фильтры{libraryView.sourceFilter !== 'all' || libraryView.tierFilter !== 'all' || libraryView.levelFilter !== 'all' ? ' ✓' : ''}
        </Button>
        <div className="catalog-filters">
          <SegmentedControl
            className="player-library-source-filter"
            label="Источник материалов"
            value={libraryView.sourceFilter}
            options={sourceOptions}
            onChange={(value) => {
              onEntrySelectionChange?.(null);
              contentService.setSourceFilter(value as ContentLibraryView['sourceFilter']);
            }}
          />
          {(libraryView.tierOptions.length > 0 || libraryView.levelOptions.length > 0) && (
            <Toolbar className="player-library-scope" aria-label="Дополнительные фильтры">
              {libraryView.tierOptions.length > 0 && (
                <SelectControl aria-label="Фильтр по рангу" value={String(libraryView.tierFilter)} onChange={(event) => contentService.setTierFilter(event.currentTarget.value === 'all' ? 'all' : Number(event.currentTarget.value))}>
                  <option value="all">Любой ранг</option>
                  {libraryView.tierOptions.map((tier) => <option key={tier} value={tier}>Ранг {tier}</option>)}
                </SelectControl>
              )}
              {libraryView.levelOptions.length > 0 && (
                <SelectControl aria-label="Фильтр по уровню" value={String(libraryView.levelFilter)} onChange={(event) => contentService.setLevelFilter(event.currentTarget.value === 'all' ? 'all' : Number(event.currentTarget.value))}>
                  <option value="all">Любой уровень</option>
                  {libraryView.levelOptions.map((level) => <option key={level} value={level}>Уровень {level}</option>)}
                </SelectControl>
              )}
            </Toolbar>
          )}
        </div>
        {libraryView.sourceFilter === 'hope-and-fear' && libraryView.selectedCollection === 'domainCards' && libraryView.genericItems.length === 0 && (
          <Notice className="player-library-source-notice">Карты домена Ужаса на сайте пока относятся к The Void и доступны под этим фильтром.</Notice>
        )}
      </div>

      <LibraryResults
          compact={compact}
          viewToggle={(
          <ViewModeSwitch label="Вид справочника" compact={compact} onChange={setCompact} />
          )}
          copyEntrySlug={copyEntrySlug}
          standalone={standalone}
          editable={editable}
          libraryView={libraryView}
          targetCharacterId={targetCharacterId}
          editorTarget={editorTarget}
          editorDirty={editorDirty}
          onEditorDirtyChange={updateDirty}
          onEditorTargetChange={setEditorTarget}
          onCopyEntryConsumed={onCopyEntryConsumed}
          onDetailOpenChange={setDetailOpen}
          onEntrySelectionChange={onEntrySelectionChange}
          selectedEntrySlug={selectedEntrySlug}
          targetRule={targetRule}
      />
    </section>
  );
}
