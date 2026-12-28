import { domainCardRecallStressCost } from '../rules/cardLoadout';
import { CLASS_DOMAINS, DOMAIN_NAMES, DAMAGE_TYPE_LABELS } from '../rules/constants';
import { analyzeFeatureRules } from '../rules/featureEffects';
import { parseContextualDiceMacros } from '../rules/contextualDiceBindings';
import { isStoredWeapon } from '../rules/weaponInventory';
import { storedWeaponPresentation } from '../rules/storedWeaponPresentation';
import { formatWealthSummary } from '../rules/wealthPresentation';
import type { TableFeedFeaturePreview } from './feed';
import { groupPlayerViewFeatures, type PlayerViewCharacterSummary as Hero, type PlayerViewDomainCardSummary } from './playerView';

export type HandZone = 'hand' | 'features' | 'gear' | 'vault';
export interface HandEntry {
  key: string;
  zone: HandZone;
  label: string;
  detail: string;
  image?: string;
  layout?: 'class' | 'subclass' | 'community' | 'ancestry' | 'other';
  ornament?: string;
  darkText?: boolean;
  recallCost?: number;
  source: PlayerViewDomainCardSummary | TableFeedFeaturePreview;
  weapon?: Hero['weapons'][number];
  inventory?: Hero['inventory'][number];
  visibilityKey?: string;
  hiddenFromTray?: boolean;
  special?: 'armor' | 'wealth' | 'beastform';
}

export const zoneNames = {
  hand: 'Рука', features: 'Свойства', gear: 'Предметы', vault: 'Хранилище'
};

export function recallLabel(cost: number): string {
  return `Призыв в приключении (Стресс ${cost})`;
}

// Use the same rules and macro parsers as the reader. Descriptive text alone
// (e.g. a letter or starting supplies) does not make an item actionable.
function hasGameEffect(owner: Hero, item: Hero['inventory'][number]): boolean {
  if (item.kind === 'consumable' || item.uses || isStoredWeapon(item.weapon)) return true;
  if (owner.usageTrackers.some((t) => t.targetKind === 'inventory' && t.targetId === item.id)) return true;
  if (!item.text) return false;
  const { text, effects } = analyzeFeatureRules(item.text);
  return effects.length > 0 || parseContextualDiceMacros({
    cardId: item.id, sourceId: item.sourceId, slug: item.sourceSlug, collection: 'equipment', text
  }).some((macro) => macro.kind !== 'reference');
}

export function abilityHand(owner: Hero, showCoins = false, visibility: Readonly<Record<string, boolean>> = {}) {
  // This is the complete sheet. Personal shortcuts never change the hand, vault or inventory.
  const deck: Record<HandZone, HandEntry[]> = { hand: [], features: [], gear: [], vault: [] };
  for (const card of owner.domainCards) {
    const zone = card.inHand && !card.permanentlyVaulted ? 'hand' : 'vault';
    const domain = DOMAIN_NAMES.find((key) => key !== 'Custom' && key === card.domain);
    const recallCost = domainCardRecallStressCost(card);
    const recall = card.permanentlyVaulted ? 'В Хранилище навсегда'
      : recallLabel(recallCost);
    deck[zone].push({
      key: `domain/${card.id}`, zone, source: card,
      image: card.imageUrl || owner.portraitUrl,
      ornament: domain && `domain/${domain.toLowerCase()}`,
      darkText: domain === 'Splendor' || domain === 'Bone',
      recallCost: card.permanentlyVaulted || !card.recallCost ? undefined : recallCost,
      label: card.domainLabel,
      detail: [`${card.domainLabel} ${card.level}`, card.cost, zone === 'vault' && recall].filter(Boolean).join(', ')
    });
  }
  const heroClass = Object.keys(CLASS_DOMAINS).find((key) => key !== 'Custom' && key === owner.className);
  const ornament = heroClass && `class/${heroClass.toLowerCase()}`;
  const beastform = owner.className === 'Druid' || owner.features.some((feature) => /зверин|beastform|beast form/i.test(`${feature.name}\n${feature.text}`));
  if (beastform) deck.features.push({
    key: 'beastform', zone: 'features', special: 'beastform', label: 'Класс', layout: 'class', ornament,
    image: owner.portraitUrl, detail: owner.activeBeastform?.name ?? 'Не активна',
    source: { id: 'beastform', name: 'Звериная форма', text: '' }
  });
  for (const group of groupPlayerViewFeatures(owner.features)) {
    for (const feature of group.features) {
      deck.features.push({
        key: `feature/${feature.id}`, zone: 'features', source: feature,
        image: feature.imageUrl || owner.portraitUrl, layout: group.id,
        ornament: group.id === 'class' || group.id === 'subclass' ? ornament : undefined,
        label: group.id === 'other' ? feature.sourceLabel : group.label,
        detail: [feature.originName ?? feature.sourceLabel, feature.subtitle].filter(Boolean).join(', ')
      });
    }
  }
  for (const weapon of owner.weapons) {
    deck.gear.push({
      key: `weapon/${weapon.id}`, zone: 'gear', label: 'Оружие', weapon,
      detail: `${weapon.traitLabel}, ${weapon.range}, ${weapon.damage} ${DAMAGE_TYPE_LABELS[weapon.damageType]}`,
      source: {
        id: weapon.id, sourceId: weapon.sourceId, slug: weapon.sourceSlug,
        collection: weapon.id.startsWith('beastform:') ? 'beastform' : 'equipment',
        weaponFormula: weapon.damageFormula, name: weapon.name, sourceLabel: 'Оружие',
        text: [...new Set([weapon.featureText, weapon.notes].filter(Boolean))].join('\n\n')
      }
    });
  }
  deck.gear.push({
    key: 'armor', zone: 'gear', special: 'armor', label: 'Броня',
    detail: owner.armor.equipped ? `Пороги ${owner.thresholds.major} / ${owner.thresholds.severe}, броня ${owner.armor.score}` : 'Не надета',
    source: { id: 'armor', name: owner.armor.name || 'Броня', text: owner.armor.feature, sourceLabel: 'Броня' }
  });
  deck.gear.unshift({
    key: 'wealth', zone: 'gear', special: 'wealth', label: 'Богатство',
    detail: formatWealthSummary(owner.wealth, { showCoins }),
    source: { id: 'wealth', name: 'Деньги', text: '' }
  });
  for (const item of owner.inventory) {
    const stored = storedWeaponPresentation(item);
    const detail = item.weapon !== undefined && !stored ? 'Данные оружия неполны. Надеть его нельзя.'
      : [`×${item.quantity}`, item.uses && `Осталось ${item.uses.current}/${item.uses.max}`, stored && 'Снятое оружие'].filter(Boolean).join(', ');
    deck.gear.push({
      // Equipping a stored weapon changes its inventory row id, but not the weapon id.
      visibilityKey: isStoredWeapon(item.weapon) ? `weapon/${item.weapon.id}` : `item/${item.id}`,
      key: `item/${item.id}`, zone: 'gear', inventory: item, detail,
      label: item.kind === 'consumable' ? 'Расходник' : 'Инвентарь', image: item.imageUrl || undefined,
      source: {
        id: item.id, name: item.name, sourceLabel: 'Инвентарь',
        sourceId: stored?.sourceId ?? item.sourceId, slug: stored?.sourceSlug ?? item.sourceSlug,
        collection: 'equipment', weaponFormula: stored?.baseDamageFormula,
        text: stored?.description || item.text || ''
      }
    });
  }
  for (const entry of [...deck.features, ...deck.gear]) {
    if (entry.special === 'wealth') continue;
    entry.visibilityKey ??= entry.key;
    const show = visibility[entry.visibilityKey] ?? (!entry.inventory || hasGameEffect(owner, entry.inventory));
    entry.hiddenFromTray = !show;
  }
  return deck;
}
