import { hashRouteLocation, localPlayerLocation, localPlayerMode, localPlayerTarget, isLocalPlayerPath } from '../../../app/routing';
import type { SharedToolsTab, TableViewRole } from './types';
import { contentAccessForGame } from '../../../domain/content/access';
import type { GameState } from '../../../domain/rules/types';
import type { ContentState } from '../../../domain/content/types';
import { playerCollection, playerCompendium } from './library/compendiumCollections';
import type { ContentCollectionKey } from '../../../domain/content/types';

export type RoutedPlayerViewState = {
  toolsOpen: boolean;
  toolsTab: SharedToolsTab;
  libraryCollection: ContentCollectionKey | null;
  libraryEntrySlug: string | null;
  settingsSection: string | null;
  handoutId: string | null;
};

const LIBRARY_PATH_PREFIX = '/library';

const COLLECTION_SLUGS: Record<ContentCollectionKey, string> = {
  adversaries: 'adversaries',
  ancestries: 'ancestries',
  beastforms: 'beastforms',
  classes: 'classes',
  communities: 'communities',
  domainCards: 'domain-cards',
  environments: 'environments',
  equipment: 'equipment',
  rules: 'rules',
  subclasses: 'subclasses'
};

const COLLECTION_BY_SLUG = Object.fromEntries(
  Object.entries(COLLECTION_SLUGS).flatMap(([key, slug]) => [
    [slug, key],
    [key, key]
  ])
) as Record<string, ContentCollectionKey | undefined>;

export const PLAYER_SETTINGS_SECTIONS = ['connection', 'diagnostics', 'about'] as const;

const SETTINGS_SLUGS: Record<string, string> = {
  backups: 'backups',
  experiments: 'experiments',
  connection: 'connection',
  diagnostics: 'diagnostics',
  about: 'about',
  files: 'files',
  game: 'game',
  players: 'players',
  projectGames: 'project-games'
};

const SETTINGS_BY_SLUG = Object.fromEntries(
  Object.entries(SETTINGS_SLUGS).flatMap(([key, slug]) => [
    [slug, key],
    [key, key]
  ])
) as Record<string, string | undefined>;

export function sharedToolsTabsForRole(role: TableViewRole): SharedToolsTab[] {
  return role === 'gm'
    ? ['scenes', 'characters', 'combat', 'library', 'notes', 'handouts', 'names', 'npc', 'settings']
    : ['characters', 'handouts', 'library', 'settings'];
}

export function defaultSharedToolsTab(role: TableViewRole): SharedToolsTab {
  return sharedToolsTabsForRole(role)[0] ?? 'handouts';
}

export function normalizeSharedToolsTab(tab: string | null | undefined, role: TableViewRole): SharedToolsTab {
  if (tab === 'generators') tab = 'npc'; // Older links still open the NPC tool.
  const tabs = sharedToolsTabsForRole(role);
  return tabs.includes(tab as SharedToolsTab) ? tab as SharedToolsTab : defaultSharedToolsTab(role);
}

export function parseRoutedPlayerViewState(pathname: string, role: TableViewRole): RoutedPlayerViewState {
  if (isLocalPlayerPath(pathname)) pathname = localPlayerTarget(pathname).path;
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (normalized !== LIBRARY_PATH_PREFIX && !normalized.startsWith(`${LIBRARY_PATH_PREFIX}/`)) {
    return emptyRoutedPlayerViewState(role);
  }

  const [section, subsection, entrySlug] = normalized
    .slice(LIBRARY_PATH_PREFIX.length)
    .split('/')
    .filter(Boolean)
    .map((segment) => {
      try { return decodeURIComponent(segment); } catch { return ''; }
    });

  if (role === 'player' && section === 'custom') return { ...emptyRoutedPlayerViewState(role),
    toolsOpen: true, toolsTab: 'library', libraryCollection: 'rules' };
  if (role === 'player' && section && section !== 'compendium' && !sharedToolsTabsForRole(role).includes(section as SharedToolsTab)) {
    return emptyRoutedPlayerViewState(role);
  }
  if (!section || section === 'compendium') {
    const requested = collectionFromSlug(subsection);
    const collection = role === 'player' ? playerCollection(requested) : requested;
    return {
      toolsOpen: true,
      toolsTab: 'library',
      libraryCollection: collection,
      libraryEntrySlug: collection === requested ? entrySlug ?? null : null,
      settingsSection: null,
      handoutId: null
    };
  }
  if (section === 'custom') {
    return {
      toolsOpen: true,
      toolsTab: 'library',
      libraryCollection: 'adversaries',
      libraryEntrySlug: null,
      settingsSection: null,
      handoutId: null
    };
  }
  if (section === 'settings') {
    const requested = SETTINGS_BY_SLUG[subsection ?? ''] ?? null;
    const allowed = PLAYER_SETTINGS_SECTIONS.find(section => section === requested);
    return {
      toolsOpen: true,
      toolsTab: 'settings',
      libraryCollection: null,
      libraryEntrySlug: null,
      settingsSection: role === 'player' && subsection ? allowed ?? 'connection' : requested,
      handoutId: null
    };
  }

  return {
    toolsOpen: true,
    toolsTab: normalizeSharedToolsTab(section, role),
    libraryCollection: null,
    libraryEntrySlug: null,
    settingsSection: null,
    handoutId: section === 'handouts' ? subsection ?? null : null
  };
}

// Wait for the appropriate source before rejecting deep links on reconnect.
export function resolvePlayerLibraryTarget(route: RoutedPlayerViewState, content: ContentState, game: GameState, hasSnapshot: boolean) {
  const next = { ...route };
  if (next.libraryEntrySlug && next.libraryCollection && content.lastLoadedAt && hasSnapshot) {
    const view = playerCompendium(content, contentAccessForGame(game));
    const key = next.libraryCollection;
    const items = key === 'ancestries' || key === 'communities' || key === 'subclasses' || key === 'domainCards'
      ? view.generic[key] : view[key];
    if (!items.some(item => item.slug === next.libraryEntrySlug)) next.libraryEntrySlug = null;
  }
  if (next.handoutId && hasSnapshot && !game.handouts.some(h => h.id === next.handoutId && h.visibleToPlayers)) next.handoutId = null;
  return next;
}

export function buildRoutedPlayerViewLocation(
  role: TableViewRole,
  next: {
    toolsOpen: boolean;
    toolsTab?: SharedToolsTab;
    libraryCollection?: ContentCollectionKey | null;
    libraryEntrySlug?: string | null;
    settingsSection?: string | null;
    handoutId?: string | null;
  }
): { pathname: string; search: string; hash: string; routePath: string; url: string } {
  const routePath = next.toolsOpen ? pathForToolsTab(normalizeSharedToolsTab(next.toolsTab, role), next) : '/game';
  return localPlayerMode ? localPlayerLocation(localPlayerTarget().id, routePath) : hashRouteLocation(routePath);
}

function emptyRoutedPlayerViewState(role: TableViewRole): RoutedPlayerViewState {
  return {
    toolsOpen: false,
    toolsTab: defaultSharedToolsTab(role),
    libraryCollection: null,
    libraryEntrySlug: null,
    settingsSection: null,
    handoutId: null
  };
}

function pathForToolsTab(tab: SharedToolsTab, next: { libraryCollection?: ContentCollectionKey | null; libraryEntrySlug?: string | null; settingsSection?: string | null; handoutId?: string | null }): string {
  if (tab === 'library') {
    const collectionSlug = next.libraryCollection ? COLLECTION_SLUGS[next.libraryCollection] : '';
    if (!collectionSlug) return `${LIBRARY_PATH_PREFIX}/compendium`;
    const entrySlug = next.libraryEntrySlug
      ? `/${encodeURIComponent(next.libraryEntrySlug)}`
      : '';
    return `${LIBRARY_PATH_PREFIX}/compendium/${collectionSlug}${entrySlug}`;
  }
  if (tab === 'settings') {
    const sectionSlug = next.settingsSection ? SETTINGS_SLUGS[next.settingsSection] : '';
    return sectionSlug ? `${LIBRARY_PATH_PREFIX}/settings/${sectionSlug}` : `${LIBRARY_PATH_PREFIX}/settings`;
  }
  if (tab === 'handouts' && next.handoutId) return `${LIBRARY_PATH_PREFIX}/handouts/${encodeURIComponent(next.handoutId)}`;
  return `${LIBRARY_PATH_PREFIX}/${tab}`;
}

export function navigateToRuleArticle(ruleSlug: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('daggerheart-play:open-rule-article', {
    detail: { ruleSlug }
  }));
}

function collectionFromSlug(value: string | null | undefined): ContentCollectionKey | null {
  if (!value) return null;
  return Object.hasOwn(COLLECTION_BY_SLUG, value) ? COLLECTION_BY_SLUG[value] ?? null : null;
}
