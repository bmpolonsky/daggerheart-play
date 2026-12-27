import { contentSourceAllowed, type ContentAccess } from '../../../domain/content/access';
import { rankContentSearch } from '../../../domain/content/search';
import type { ContentCollectionKey, ContentState } from '../../../domain/content/types';
import { assetReference } from '../../../domain/game/assetReferences';
import type { GameHandout, SceneTableState } from '../../../domain/rules/types';
import { resolveSceneImageUrl, type PlayerViewToken } from '../../../domain/tabletop/playerView';
import { toolTabLabel } from './helpers';
import { compendiumCollectionsForRole } from './library/compendiumCollections';
import { sharedToolsTabsForRole } from './routedUiState';
import type { PlayerViewedActor, SharedToolsTab, TableViewRole } from './types';

export type TableDestination =
  | { kind: 'tool'; tab: SharedToolsTab }
  | { kind: 'scene'; id: string }
  | { kind: 'actor'; actor: PlayerViewedActor }
  | { kind: 'handout'; handout: GameHandout }
  | { kind: 'entry'; collection: ContentCollectionKey; slug: string };

export interface TableLink {
  title: string;
  section: string;
  image?: string | null;
  target: TableDestination;
}

export function sceneChoices(table: SceneTableState) {
  return table.sceneOrder.flatMap((id) => {
    const scene = table.scenes[id];
    if (!scene) return [];
    const key = scene.backgroundAssetId;
    const assetUrls = key ? { [key]: assetReference(key) } : {};
    return [{
      id, title: scene.name.trim() || 'Без названия',
      image: resolveSceneImageUrl(scene, table.assets, assetUrls),
      live: id === table.liveSceneId
    }];
  });
}

export function tableLinks(input: {
  role: TableViewRole;
  table: SceneTableState;
  tokens: PlayerViewToken[];
  characterId?: string;
  characterName?: string;
  handouts: GameHandout[];
  content: ContentState;
  access: ContentAccess;
}): TableLink[] {
  const { role, content } = input;
  const links: TableLink[] = [];
  if (role === 'gm') {
    for (const scene of sceneChoices(input.table)) {
      links.push({
        title: scene.title, image: scene.image, section: scene.live ? 'Сцена у игроков' : 'Сцена — предпросмотр',
        target: { kind: 'scene', id: scene.id }
      });
    }
  }
  for (const token of input.tokens) {
    if (token.kind === 'companion') continue;
    if (role === 'player' && (token.kind !== 'character' || token.actorId !== input.characterId)) continue;
    links.push({
      title: token.name, section: 'На сцене', image: token.imageUrl,
      target: { kind: 'actor', actor: { kind: token.kind, actorId: token.actorId } }
    });
  }
  if (role === 'player' && input.characterId && input.characterName && !links.some(link => link.target.kind === 'actor')) {
    links.push({ title: input.characterName, section: 'Мой персонаж',
      target: { kind: 'actor', actor: { kind: 'character', actorId: input.characterId } } });
  }
  for (const handout of input.handouts) {
    if (role === 'player' && !handout.visibleToPlayers) continue;
    links.push({
      title: handout.title || 'Без названия', section: handout.visibleToPlayers ? 'Раздатка' : 'Раздатка — черновик',
      image: handout.imageUrl, target: { kind: 'handout', handout }
    });
  }
  for (const tab of sharedToolsTabsForRole(role)) {
    links.push({ title: toolTabLabel(tab), section: 'Инструменты', target: { kind: 'tool', tab } });
  }
  for (const { key, shortLabel } of compendiumCollectionsForRole(role)) {
    const records = key === 'ancestries' || key === 'communities' || key === 'subclasses' || key === 'domainCards'
      ? content.generic[key] : content[key];
    for (const item of records) {
      if (!item.slug || ('hidden' in item && item.hidden)) continue;
      if (!contentSourceAllowed(item.raw.source_slugs, input.access)) continue;
      links.push({
        title: item.name, section: shortLabel, image: 'imageUrl' in item ? item.imageUrl : null,
        target: { kind: 'entry', collection: key, slug: item.slug }
      });
    }
  }
  return links;
}

export function searchTableLinks(links: TableLink[], query: string): TableLink[] {
  if (!query.trim()) return links.filter(({ target }) => target.kind !== 'entry');
  return rankContentSearch(links, query, (link) => ({ title: link.title, metadata: [link.section] }))
    .slice(0, 60).map(({ item }) => item);
}
