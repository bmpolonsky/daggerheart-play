import { contentSourceAllowed, type ContentAccess } from '../../../../domain/content/access';
import type { ContentCollectionKey, ContentState } from '../../../../domain/content/types';

export type CompendiumCollectionOption = {
  key: ContentCollectionKey;
  label: string;
  shortLabel: string;
};

export const COMPENDIUM_COLLECTIONS: CompendiumCollectionOption[] = [
  { key: 'rules', label: 'Правила', shortLabel: 'Правила' },
  { key: 'classes', label: 'Классы', shortLabel: 'Классы' },
  { key: 'subclasses', label: 'Подклассы', shortLabel: 'Подклассы' },
  { key: 'ancestries', label: 'Родословные', shortLabel: 'Родословные' },
  { key: 'communities', label: 'Сообщества', shortLabel: 'Сообщества' },
  { key: 'domainCards', label: 'Карты доменов', shortLabel: 'Домены' },
  { key: 'equipment', label: 'Снаряжение', shortLabel: 'Снаряжение' },
  { key: 'adversaries', label: 'Противники', shortLabel: 'Противники' },
  { key: 'environments', label: 'Окружения', shortLabel: 'Окружения' },
  { key: 'beastforms', label: 'Звероформы', shortLabel: 'Звероформы' }
];

export function compendiumCollectionLabel(key: ContentCollectionKey): string {
  return COMPENDIUM_COLLECTIONS.find((collection) => collection.key === key)?.label ?? 'Компендиум';
}

const PLAYER_KEYS = new Set<ContentCollectionKey>([
  'rules', 'classes', 'subclasses', 'ancestries', 'communities', 'domainCards', 'equipment', 'beastforms'
]);
const PLAYER_COLLECTIONS = COMPENDIUM_COLLECTIONS.filter(({ key }) => PLAYER_KEYS.has(key));

export function playerCollection(key: ContentCollectionKey | null): ContentCollectionKey {
  return key && PLAYER_KEYS.has(key) ? key : 'rules';
}

// Apply the same sources and article visibility as quick navigation before
// building cards, including the first render before the route effect runs.
export function playerCompendium(content: ContentState, access: ContentAccess): ContentState {
  const allowed = (item: { raw: { source_slugs?: string[] } }) => contentSourceAllowed(item.raw.source_slugs, access);
  const { generic } = content;
  return {
    ...content, selectedCollection: playerCollection(content.selectedCollection),
    adversaries: [], environments: [],
    rules: content.rules.filter(item => !item.hidden && allowed(item)),
    classes: content.classes.filter(allowed), equipment: content.equipment.filter(allowed),
    beastforms: content.beastforms.filter(allowed),
    generic: {
      ancestries: generic.ancestries.filter(allowed), communities: generic.communities.filter(allowed),
      subclasses: generic.subclasses.filter(allowed), domainCards: generic.domainCards.filter(allowed)
    }
  };
}

export function compendiumCollectionsForRole(role: 'gm' | 'player') {
  return role === 'gm' ? COMPENDIUM_COLLECTIONS : PLAYER_COLLECTIONS;
}
