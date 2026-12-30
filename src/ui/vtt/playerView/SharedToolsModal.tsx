/** @jsxImportSource preact */
import { useHeroCreationRoute } from '../../../app/useHeroCreationRoute';
import { wizardDraftKey } from '../../../services/WizardDraft';
import { localPlayerMode } from '../../../app/routing';
import { contentAccessForGame } from '../../../domain/content/access';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { Backpack, BookOpen, ExternalLink, GitBranch, House, Layers, PawPrint, Swords, Trees, User, Users, X } from 'lucide-react';
import { useStream } from '../../../core/hooks/useStream';
import type { Character, DaggerheartClass } from '../../../domain/rules/types';
import { characterService, contentService, gameService, persistenceService, sceneTableService, tabletopService } from '../../../services/serviceRegistry';
import { Dialog } from '../../components/common/Dialog';
import { IconButton } from '../../components/common/IconButton';
import { Button, WorkspaceNav } from '../../components/common';
import { openWorkspaceInNewTab, toolTabLabel } from './helpers';
import { compendiumCollectionsForRole, playerCompendium } from './library/compendiumCollections';
import { SharedToolsLibraryTab } from './library/SharedToolsLibraryTab';
import {
  normalizeSettingsSection,
  settingsIcons,
  settingsSectionLabel,
  settingsSectionsForRole,
  SharedToolsSettingsTab,
  type SettingsSectionId
} from './SharedToolsSettingsTab';
import { sharedToolsTabsForRole } from './routedUiState';
import {
  SharedToolsCharactersTab,
  SharedToolsHandoutsTab,
  SharedToolsNotesTab,
  SharedToolsScenesTab
} from './SharedToolsTabs';
import { SharedToolsCombatTab } from './sharedTools/SharedToolsCombatTab';
import { LocalPlayersPanel } from './LocalPlayerTools';
import type { SharedToolsTab, TableViewRole } from './types';
import type { ContentCollectionKey } from '../../../domain/content/types';
import './player-tools.css';
import './workspace.css';

export function SharedToolsModal({
  standalone = false,
  role,
  tab,
  targetCharacterId,
  onClose,
  onEditorDirtyChange,
  onLibraryCollectionChange,
  onLibraryCopyConsumed,
  onLibraryEntryChange,
  onSettingsSectionChange,
  routedLibraryEntrySlug,
  routedLibraryCopySlug,
  routedSettingsSection,
  routedHandoutId,
  onHandoutChange,
  onTabChange,
  onCreateLocalHero,
  onPlayLocalHero
}: {
  standalone?: boolean;
  role: TableViewRole;
  tab: SharedToolsTab;
  targetCharacterId?: string | null;
  onClose: () => void;
  onEditorDirtyChange?: (dirty: boolean) => void;
  onLibraryCollectionChange?: (collection: ContentCollectionKey) => void;
  onLibraryCopyConsumed?: () => void;
  onLibraryEntryChange?: (slug: string | null) => void;
  onSettingsSectionChange?: (section: SettingsSectionId) => void;
  routedLibraryEntrySlug?: string | null;
  routedLibraryCopySlug?: string | null;
  routedSettingsSection?: string | null;
  routedHandoutId?: string | null;
  onHandoutChange?: (handoutId: string) => void;
  onTabChange?: (tab: SharedToolsTab) => void;
  onCreateLocalHero?: () => void;
  onPlayLocalHero?: () => void;
}) {
  const tabs: SharedToolsTab[] = standalone ? ['library'] : sharedToolsTabsForRole(role).filter((item) => item !== 'npc' && item !== 'names');
  const catalog = useStream(contentService.content$);
  const game = useStream(gameService.game$);
  const content = role === 'player' ? playerCompendium(catalog, contentAccessForGame(game)) : catalog;
  const libraryView = contentService.buildLibraryView(content);
  const compendiumCollections = compendiumCollectionsForRole(role);
  const activeTab = tabs.includes(tab) ? tab : tabs[0];
  const [activeSettingsSection, setActiveSettingsSection] = useState<SettingsSectionId>(
    normalizeSettingsSection((routedSettingsSection as SettingsSectionId | null) ?? (role === 'gm' ? 'game' : 'connection'), role)
  );
  const [libraryEditorDirty, setLibraryEditorDirty] = useState(false);
  const settingsSections = settingsSectionsForRole(role);
  const normalizedSettingsSection = normalizeSettingsSection(activeSettingsSection, role);
  const targetedRule = libraryView.selectedCollection === 'rules' && routedLibraryEntrySlug
    ? content.rules.find((rule) => rule.slug === routedLibraryEntrySlug) ?? null
    : null;
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
  }, [activeTab, normalizedSettingsSection]);
  useEffect(() => () => onEditorDirtyChange?.(false), [onEditorDirtyChange]);

  const updateLibraryEditorDirty = useCallback((dirty: boolean) => {
    setLibraryEditorDirty(dirty);
    onEditorDirtyChange?.(dirty);
  }, [onEditorDirtyChange]);

  useEffect(() => {
    if (!standalone) contentService.applyGameSourceDefaults(game.id, contentAccessForGame(game));
  }, [standalone, game.id, contentAccessForGame(game)]);

  useEffect(() => {
    if (activeTab !== 'library') return;
    // A direct rule-article route is already authoritative. The parent will
    // synchronize the rules collection; applying the ordinary fallback here
    // would erase the targeted article slug during the first render.
    if (routedLibraryEntrySlug) return;
    if (compendiumCollections.some((collection) => collection.key === libraryView.selectedCollection)) return;
    const fallback = compendiumCollections[0];
    if (!fallback) return;
    contentService.setSelectedCollection(fallback.key);
    onLibraryCollectionChange?.(fallback.key);
  }, [activeTab, compendiumCollections, libraryView.selectedCollection, onLibraryCollectionChange, routedLibraryEntrySlug]);

  useEffect(() => {
    if (normalizedSettingsSection === activeSettingsSection) return;
    setActiveSettingsSection(normalizedSettingsSection);
  }, [activeSettingsSection, normalizedSettingsSection]);
  useEffect(() => {
    if (!routedSettingsSection) return;
    const nextSection = normalizeSettingsSection(routedSettingsSection as SettingsSectionId, role);
    if (nextSection !== activeSettingsSection) setActiveSettingsSection(nextSection);
  }, [activeSettingsSection, role, routedSettingsSection]);

  const changeSettingsSection = (section: SettingsSectionId) => {
    setActiveSettingsSection(section);
    if (onSettingsSectionChange) {
      onSettingsSectionChange(section);
    } else {
      onTabChange?.('settings');
    }
  };
  const changeLibraryCollection = (collection: ContentCollectionKey) => {
    if (libraryEditorDirty && typeof window !== 'undefined' && !window.confirm('Отменить несохранённые изменения?')) return;
    updateLibraryEditorDirty(false);
    contentService.setSelectedCollection(collection);
    if (onLibraryCollectionChange) {
      onLibraryCollectionChange(collection);
    } else {
      onTabChange?.('library');
    }
  };
  const changeTab = (nextTab: SharedToolsTab) => {
    if (libraryEditorDirty && typeof window !== 'undefined' && !window.confirm('Отменить несохранённые изменения?')) return;
    updateLibraryEditorDirty(false);
    onTabChange?.(nextTab);
  };
  const close = () => {
    if (libraryEditorDirty && typeof window !== 'undefined' && !window.confirm('Отменить несохранённые изменения?')) return;
    onClose();
  };

  return (
    <Dialog aria-label="Библиотека игры" className={`player-tools-modal__panel ${activeTab === 'settings' ? 'play-settings' : activeTab === 'library' ? 'play-catalog' : ''}`} onClose={close}>
        <header className={localPlayerMode ? 'player-tools-modal__header player-tools-modal__header--local' : 'player-tools-modal__header'}>
          {standalone ? <strong>Справочник</strong> : (
            <WorkspaceNav variant="primary" label="Разделы библиотеки" active={activeTab}
              items={tabs.map(item => ({ id: item, label: toolTabLabel(item), onSelect: () => changeTab(item) }))}
              action={role === 'gm' && (
                <Button size="sm" className="nav-cards" variant="ghost" title="Редактор карт" aria-label="Редактор карт" onClick={() => openWorkspaceInNewTab('cards')}>
                  <span>Редактор карт</span><ExternalLink size={17} aria-hidden="true" />
                </Button>
              )}
            />
          )}
          {localPlayerMode && <IconButton variant="ghost" title="Открыть в новой вкладке" aria-label="Открыть в новой вкладке"
            onClick={() => window.open(window.location.href, '_blank', 'noopener,noreferrer')}>
            <ExternalLink size={16} />
          </IconButton>}
          <IconButton autoFocus variant="ghost" type="button" title="Закрыть" aria-label="Закрыть библиотеку" onClick={close}>
            <X size={18} aria-hidden="true" />
          </IconButton>
        </header>

        {activeTab === 'library' && (
          <WorkspaceNav variant="rail" heading="Коллекции" label="Коллекции справочника" active={libraryView.selectedCollection}
            items={compendiumCollections.map(({ key, shortLabel }) => {
              const Icon = { rules: BookOpen, classes: User, subclasses: Users, ancestries: GitBranch,
                communities: House, domainCards: Layers, equipment: Backpack, adversaries: Swords,
                environments: Trees, beastforms: PawPrint }[key];
              return { id: key, label: shortLabel, icon: <Icon size={17} aria-hidden="true" />, onSelect: () => changeLibraryCollection(key) };
            })}
          />
        )}
        {activeTab === 'settings' && (
          <WorkspaceNav variant="rail" heading="Настройки" className="play-settings-nav" label="Разделы настроек" active={normalizedSettingsSection}
            items={settingsSections.map(section => {
              const Icon = settingsIcons[section];
              return { id: section, label: settingsSectionLabel(section), icon: <Icon size={17} aria-hidden="true" />, onSelect: () => changeSettingsSection(section) };
            })}
          />
        )}

        <div
          ref={bodyRef}
          className={`player-tools-modal__body ${activeTab === 'library' ? 'player-tools-modal__body--managed-scroll' : ''}`}
          role="region"
          aria-label="Содержимое библиотеки"
        >
          {activeTab === 'scenes' && (
            <SharedToolsScenesTabHost />
          )}
          {activeTab === 'characters' && role === 'gm' && (
            <SharedToolsCharactersTabHost />
          )}
          {activeTab === 'characters' && role === 'player' && (
            localPlayerMode && onCreateLocalHero ? <LocalPlayersPanel onCreate={onCreateLocalHero} onPlay={onPlayLocalHero ?? onClose} /> : <SharedToolsPlayerCharacterTabHost characterId={targetCharacterId ?? null} />
          )}
          {activeTab === 'combat' && role === 'gm' && (
            <SharedToolsCombatTab />
          )}
          {activeTab === 'library' && (
            <SharedToolsLibraryTab
              copyEntrySlug={role === 'gm' ? routedLibraryCopySlug : null}
              standalone={standalone}
              editable={!standalone && role === 'gm'}
              libraryView={libraryView}
              onEditorDirtyChange={updateLibraryEditorDirty}
              onCopyEntryConsumed={onLibraryCopyConsumed}
              onEntrySelectionChange={onLibraryEntryChange}
              selectedEntrySlug={routedLibraryEntrySlug}
              targetCharacterId={targetCharacterId}
              targetRule={targetedRule}
            />
          )}
          {activeTab === 'notes' && role === 'gm' && (
            <SharedToolsNotesTabHost />
          )}
          {activeTab === 'handouts' && (
            <SharedToolsHandoutsTabHost role={role} handoutId={routedHandoutId} onHandoutChange={onHandoutChange} />
          )}
          {activeTab === 'settings' && (
            <SharedToolsSettingsTabHost activeSection={normalizedSettingsSection} role={role} actorId={targetCharacterId} />
          )}
        </div>
    </Dialog>
  );
}

function SharedToolsPlayerCharacterTabHost({ characterId }: { characterId: string | null }) {
  const characters = useStream(characterService.characters$);
  const content = useStream(contentService.content$);
  const game = useStream(gameService.game$);
  const sceneTable = useStream(sceneTableService.sceneTable$);
  const playerSeats = Object.values(sceneTable.participants).filter(seat => seat.role === 'player');
  const allowed = new Set(playerSeats.flatMap(seat => seat.actorIds));
  if (characterId) allowed.add(characterId);
  const options = characterId ? [characterId, ...characters.order.filter(id => id !== characterId && allowed.has(id))].map(id => characters.entities[id]).filter(Boolean) : [];
  return <SharedToolsCharactersTab actor={{ id: characterId ?? 'player', name: characters.entities[characterId ?? '']?.playerName || 'Игрок', role: 'player' }} characterOptions={options}
    content={content} includePlaytest={contentAccessForGame(game)} playerSeats={playerSeats} sceneTable={sceneTable} playerCharacterId={characterId} />;
}

function SharedToolsScenesTabHost() {
  const sceneTable = useStream(sceneTableService.sceneTable$);
  return <SharedToolsScenesTab sceneTable={sceneTable} />;
}

function SharedToolsCharactersTabHost() {
  const characters = useStream(characterService.characters$);
  const content = useStream(contentService.content$);
  const game = useStream(gameService.game$);
  const sceneTable = useStream(sceneTableService.sceneTable$);
  const characterOptions = characters.order.map((id) => characters.entities[id]).filter(Boolean);
  const playerSeats = Object.values(sceneTable.participants).filter((participant) => participant.role === 'player');
  const actor = { id: 'local-gm', name: game.gmName || 'Мастер', role: 'gm' as const };
  const ensureDraft = useCallback(() => persistenceService.ensureGameForDraft(), []);
  const creation = useHeroCreationRoute('roster', wizardDraftKey(game.id, actor), 'direct', ensureDraft);
  const createCharacterFromBuilder = (input: Partial<Character> & { className?: DaggerheartClass }) => {
    const { character } = tabletopService.createCharacterOnActiveScene(input);
    sceneTableService.createPlayerSeat({
      name: character.name,
      characterId: character.id
    });
    creation.close();
    return character.id;
  };

  return (
    <SharedToolsCharactersTab
      actor={actor}
      characterBuilderOpen={creation.open}
      characterOptions={characterOptions}
      content={content}
      includePlaytest={contentAccessForGame(game)}
      onCharacterBuilderClose={() => creation.close()}
      onCharacterBuilderCreate={createCharacterFromBuilder}
      onCharacterBuilderOpen={creation.show}
      playerSeats={playerSeats}
      sceneTable={sceneTable}
    />
  );
}

function SharedToolsNotesTabHost() {
  const game = useStream(gameService.game$);
  return <SharedToolsNotesTab game={game} />;
}

function SharedToolsHandoutsTabHost({ role, handoutId, onHandoutChange }: { role: TableViewRole; handoutId?: string | null; onHandoutChange?: (handoutId: string) => void }) {
  const game = useStream(gameService.game$);
  return <SharedToolsHandoutsTab game={game} role={role} initialHandoutId={handoutId} onHandoutChange={onHandoutChange} />;
}

function SharedToolsSettingsTabHost({
  activeSection,
  actorId,
  role
}: {
  activeSection: SettingsSectionId;
  actorId?: string | null;
  role: TableViewRole;
}) {
  const game = useStream(gameService.game$);
  const characters = useStream(characterService.characters$);
  const sceneTable = useStream(sceneTableService.sceneTable$);
  const characterOptions = characters.order.map((id) => characters.entities[id]).filter(Boolean);
  const playerSeats = Object.values(sceneTable.participants).filter((participant) => participant.role === 'player');

  return (
    <SharedToolsSettingsTab
      activeSection={activeSection}
      assets={sceneTable.assets}
      game={game}
      characterOptions={characterOptions}
      playerSeats={playerSeats}
      actorId={actorId}
      role={role}
    />
  );
}
