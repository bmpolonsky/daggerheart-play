import { buildPresentedHandoutOverlay, type PresentedHandoutOverlay } from '../rules/handouts';
import { cleanMarkdownText } from '../../core/utils/markdownText';
import { buildEffectiveCharacterStats } from '../rules/effects';
import { scaleWeaponFormulaByProficiency } from '../rules/diceFormula';
import { resolveDomainCardTokenMax, type DomainCardTextMacro } from '../rules/domainCards';
import { contextualFeatureOrigin, parseContextualDiceMacros } from '../rules/contextualDiceBindings';
import { actionOutcomeLabel, formatDualityBreakdown, formatDualityResult } from '../rules/rollPresentation';
import { characterSheetCardSourceLabel, isCharacterFeatureSheetCard, subclassFeatureTierLabel } from '../rules/sidecar';
import type { Adversary, GameState, Character, CharacterBeastformState, CharacterCompanionState, CharacterInventoryItem, CharacterScar, CharactersState, EncounterEnvironment, EncounterState, FeedEntry, RollLogEntry, TraitId, CharacterWealth } from '../rules/types';
import { TRAIT_LABELS, adversaryTypeLabel, characterClassLabel, domainLabel, rangeLabel } from '../rules/constants';
import { normalizeStatusTag } from '../rules/statuses';
import { isCustomCondition } from '../rules/customConditions';
import { buildHandoutFeedItem, buildTableFeedFromEntries, createFeedEntriesFromRollLog, type TableFeedItem } from './feed';
import { canViewFeedEntry, latestVisibleRollLogEntry } from './rollPublication';
import { defaultCharacterPortraitUrl, defaultSceneImageUrl } from './defaultArt';
import { normalizeSceneBackgroundFraming } from './sceneBackground';
import { characterHandSize } from '../rules/characterRuleModifiers';
import type { MapAsset, TableParticipant, TableScene, TokenState } from './types';

export interface PlayerViewToken {
  id: string;
  actorId: string;
  kind: 'character' | 'adversary' | 'environment' | 'companion';
  name: string;
  subtitle: string;
  imageUrl: string;
  x: number;
  y: number;
  width: number;
  height: number;
  tint?: string;
  aura?: string;
  hidden?: boolean;
  visibility?: 'public' | 'gm';
  statuses?: string[];
}

export interface PlayerViewCharacterSummary {
  id: string;
  name: string;
  subtitle: string;
  portraitUrl: string;
  level: number;
  proficiency: number;
  className: string;
  spellcastTrait: TraitId | null;
  hope: { value: number; max: number };
  hp: { marked: number; max: number };
  stress: { marked: number; max: number };
  evasion: number;
  thresholds: { major: number; severe: number };
  armor: { name: string; score: number; marked: number; feature: string; equipped: boolean };
  activeBeastform: CharacterBeastformState | null;
  rangerMark: Character['rangerMark'];
  companion: CharacterCompanionState | null;
  traits: Array<{ id: TraitId; label: string; value: number }>;
  experiences: Array<{ id: string; name: string; modifier: number }>;
  weapons: Array<{ id: string; sourceId?: string | number; sourceSlug?: string; featureText?: string; notes?: string; name: string; trait: TraitId; traitLabel: string; range: string; damage: string; damageFormula: string; damageType: Character['weapons'][number]['damageType'] }>;
  domainCards: PlayerViewDomainCardSummary[];
  loadoutCards: PlayerViewDomainCardSummary[];
  handLimit: number;
  usageTrackers: NonNullable<Character['usageTrackers']>;
  features: Array<{ id: string; name: string; imageUrl?: string; originName?: string; subtitle: string; sourceLabel: string; text: string; sourceId?: string | number; featureId?: string | number; collection?: string; slug?: string }>;
  inventory: CharacterInventoryItem[];
  wealth: CharacterWealth;
  conditions: Array<{ id: string; name: string; notes: string; removalCondition?: string }>;
  scars: CharacterScar[];
}

export interface PlayerViewFeatureGroup {
  id: 'class' | 'subclass' | 'ancestry' | 'community' | 'other';
  label: string;
  features: PlayerViewCharacterSummary['features'];
}

const PLAYER_VIEW_FEATURE_GROUPS: Array<Omit<PlayerViewFeatureGroup, 'features'> & { source: string }> = [
  { id: 'class', label: 'Класс', source: 'Класс' },
  { id: 'subclass', label: 'Подкласс', source: 'Подкласс' },
  { id: 'ancestry', label: 'Родословная', source: 'Родословная' },
  { id: 'community', label: 'Сообщество', source: 'Сообщество' },
  { id: 'other', label: 'Остальное', source: '' }
];

export function groupPlayerViewFeatures(features: PlayerViewCharacterSummary['features']): PlayerViewFeatureGroup[] {
  return PLAYER_VIEW_FEATURE_GROUPS.map((group) => ({
    id: group.id,
    label: group.label,
    features: features.filter((feature) => group.source
      ? feature.sourceLabel.split(' — ')[0] === group.source
      : !PLAYER_VIEW_FEATURE_GROUPS.slice(0, -1).some((known) => feature.sourceLabel.split(' — ')[0] === known.source))
  })).filter((group) => group.features.length > 0);
}

export interface PlayerViewDomainCardSummary {
  id: string;
  sourceId?: string | number;
  featureId?: string | number;
  collection?: string;
  slug?: string;
  weaponFormula?: string;
  name: string;
  domain: string;
  domainLabel: string;
  cardType?: string;
  level: number;
  cost: string;
  recallCost: string;
  text: string;
  imageUrl: string;
  inHand: boolean;
  permanentlyVaulted: boolean;
  tokens: { value: number; max: number };
  macros: DomainCardTextMacro[];
}

export interface PlayerViewAdversarySummary {
  id: string;
  sourceId?: string | number;
  sourceSlug?: string;
  name: string;
  subtitle: string;
  portraitUrl: string;
  tier: number;
  type: string;
  difficulty: number;
  attackModifier: number;
  thresholds: { major: number; severe: number };
  hp: { marked: number; max: number };
  stress: { marked: number; max: number };
  standardAttack: { name: string; range: string; damage: string; damageType: string };
  hordePerHp: number | null;
  experiences: Array<{ id: string; name: string; modifier: number }>;
  features: Array<{ id: string; name: string; kind: string; cost: string; text: string }>;
  conditions: Array<{ id: string; name: string; notes: string }>;
  notes: string;
}

export interface PlayerViewEmptyCharacterState {
  title: string;
  description: string;
  actionLabel: string;
}

export interface PlayerViewRollSummary {
  id: string;
  kind: string;
  title: string;
  detail: string;
  tone: 'hope' | 'fear' | 'damage' | 'neutral';
  total: number | null;
}

export interface PlayerViewScene {
  id: string;
  name: string;
  subtitle: string;
  imageUrl: string;
  backgroundFraming: TableScene['backgroundFraming'];
  weather?: TableScene['weather'];
  mode: TableScene['mode'];
  allowTokenOverflow: boolean;
  music: TableScene['music'];
}

export interface PlayerViewModel {
  gameName: string;
  sessionTitle: string;
  sceneTitle: string;
  spotlightLabel: string;
  fear: { value: number; max: number };
  scene: PlayerViewScene;
  tokens: PlayerViewToken[];
  handout: PresentedHandoutOverlay | null;
  activity: TableFeedItem[];
  latestRoll: PlayerViewRollSummary | null;
  character: PlayerViewCharacterSummary | null;
  adversaries: Record<string, PlayerViewAdversarySummary>;
  emptyCharacterState: PlayerViewEmptyCharacterState;
}

export interface PlayerViewInput {
  game: GameState;
  characters: CharactersState;
  encounter: EncounterState;
  liveScene: TableScene;
  assets: Record<string, MapAsset>;
  participants?: Record<string, TableParticipant>;
  assetUrls: Record<string, string>;
  rollLog: RollLogEntry[];
  feed?: FeedEntry[];
  playerCharacterId?: string | null;
  role?: 'player' | 'gm';
}

export function buildPlayerViewModel(input: PlayerViewInput): PlayerViewModel {
  const selectedCharacter = selectPlayerCharacter(input.characters, input.playerCharacterId);
  const handout = buildPresentedHandoutOverlay(input.game);
  const role = input.role ?? 'player';
  const actorId = selectedCharacter?.id ?? input.playerCharacterId ?? null;
  const activity = buildPlayerActivity(input.feed ?? createFeedEntriesFromRollLog(input.rollLog), handout, role, actorId, input.characters.entities, input.participants);
  const latestRoll = latestVisibleRollLogEntry(input.rollLog, { role, actorId });
  return {
    gameName: input.game.name,
    sessionTitle: input.game.sessionTitle,
    sceneTitle: input.game.sceneTitle,
    spotlightLabel: input.game.spotlight === 'players' ? 'Игроки' : 'Мастер',
    fear: { value: input.game.fear, max: input.game.maxFear },
    scene: {
      id: input.liveScene.id,
      name: input.liveScene.name,
      subtitle: input.liveScene.subtitle,
      imageUrl: resolveSceneImageUrl(input.liveScene, input.assets, input.assetUrls),
      backgroundFraming: normalizeSceneBackgroundFraming(input.liveScene.backgroundFraming),
      weather: input.liveScene.weather,
      mode: input.liveScene.mode,
      allowTokenOverflow: input.liveScene.allowTokenOverflow ?? false,
      music: input.liveScene.music
    },
    tokens: buildPlayerTokens(input.liveScene.tokens, input.characters.entities, input.encounter, role, input.participants),
    handout,
    activity,
    latestRoll: buildPlayerRollSummary(latestRoll),
    character: selectedCharacter ? buildCharacterSummary(selectedCharacter) : null,
    adversaries: role === 'gm' ? buildAdversarySummaries(input.encounter) : {},
    emptyCharacterState: buildPlayerViewEmptyCharacterState()
  };
}

function buildPlayerActivity(feed: FeedEntry[], handout: PresentedHandoutOverlay | null, role: 'player' | 'gm', actorId: string | null,
  characters: Record<string, Character>, participants: Record<string, TableParticipant> = {}): TableFeedItem[] {
  const hasPresentedHandoutFeed = handout
    ? feed.some((entry) => entry.type === 'handout' && entry.handout.id === handout.id && canViewFeedEntry(entry, { role, actorId }))
    : false;
  const items = buildTableFeedFromEntries({ feed, role, actorId }).map(item => {
    const character = item.roll?.actorId ? characters[item.roll.actorId] : undefined;
    if (!character) return item;
    const playerName = characterPlayerName(character, participants);
    return playerName && playerName !== item.authorName ? { ...item, playerName } : item;
  });
  if (!handout || hasPresentedHandoutFeed) return items;
  return [
    buildHandoutFeedItem({
      id: handout.id,
      title: handout.title,
      body: handout.hasBody ? handout.body : 'Материал показан игрокам.',
      imageUrl: handout.imageUrl
    }),
    ...items
  ];
}

export function buildPlayerViewEmptyCharacterState(): PlayerViewEmptyCharacterState {
  return {
    title: 'Персонаж не назначен',
    description: 'Создайте героя, и он появится у мастера после завершения визарда.',
    actionLabel: 'Создать персонажа'
  };
}

export function resolveSceneImageUrl(scene: TableScene, assets: Record<string, Pick<MapAsset, 'storage' | 'url'>>, assetUrls: Record<string, string>): string {
  if (scene.backgroundAssetId) {
    const asset = assets[scene.backgroundAssetId];
    const url = asset?.storage === 'indexeddb' ? assetUrls[scene.backgroundAssetId] : asset?.url;
    if (url) return url;
    if (asset) return scene.backgroundUrl;
  }
  return scene.backgroundUrl || defaultSceneImageUrl(scene);
}

export function buildPlayerRollSummary(entry: RollLogEntry | undefined): PlayerViewRollSummary | null {
  if (!entry) return null;
  if (entry.type === 'action') {
    return {
      id: entry.id,
      kind: entry.difficulty > 0 ? actionOutcomeLabel(entry.outcome) : 'Бросок действия',
      title: `${entry.actorName}: ${formatDualityResult(entry)}`,
      detail: formatDualityBreakdown(entry),
      tone: entry.difficulty > 0 ? (entry.success ? 'hope' : 'fear') : (entry.hopeDie >= entry.fearDie ? 'hope' : 'fear'),
      total: entry.total
    };
  }
  if (entry.type === 'damage') {
    return {
      id: entry.id,
      kind: 'Урон',
      title: `${entry.actorName}: ${entry.total}`,
      detail: entry.formula,
      tone: 'damage',
      total: entry.total
    };
  }
  if (entry.type === 'reaction') {
    return {
      id: entry.id,
      kind: entry.success ? 'Реакция успешна' : 'Реакция провалена',
      title: `${entry.actorName}: ${entry.total}`,
      detail: `Надежда ${entry.hopeDie} / Страх ${entry.fearDie} / без генерации ресурсов`,
      tone: entry.success ? 'hope' : 'fear',
      total: entry.total
    };
  }
  return {
    id: entry.id,
    kind: 'Запись',
    title: entry.title,
    detail: entry.text,
    tone: 'neutral',
    total: null
  };
}

export function characterPlayerName(character: Character, participants: Record<string, TableParticipant>): string {
  const assigned = Object.values(participants).filter(seat => seat.role === 'player' && seat.actorIds.includes(character.id));
  return (assigned.find(seat => seat.connected) ?? assigned[0])?.name?.trim() || character.playerName?.trim() || '';
}

export function buildPlayerTokens(tokens: TokenState[], characters: Record<string, Character>, encounter: EncounterState, role: 'player' | 'gm', participants: Record<string, TableParticipant> = {}): PlayerViewToken[] {
  const visibleTokens: PlayerViewToken[] = [];
  tokens.forEach((token) => {
    if (role !== 'gm' && (token.hidden || token.ownership.visibility !== 'public')) return;
    if (token.actor.kind === 'character') {
      const character = characters[token.actor.id];
      if (!character) return;
      const conditions = statusConditions(character.conditions);
      const playerName = characterPlayerName(character, participants);
      visibleTokens.push({
        id: token.id,
        actorId: character.id,
        kind: 'character',
        name: character.name,
        subtitle: playerName,
        imageUrl: defaultCharacterPortraitUrl(character),
        x: token.x,
        y: token.y,
        width: token.width,
        height: token.height,
        tint: token.tint,
        aura: token.aura,
        hidden: token.hidden,
        visibility: token.ownership.visibility,
        statuses: conditions.map((condition) => condition.name)
      });
      return;
    }
    if (token.actor.kind === 'companion') {
      const character = characters[token.actor.id];
      const companion = character?.companion;
      if (!character || !companion) return;
      visibleTokens.push({
        id: token.id,
        actorId: character.id,
        kind: 'companion',
        name: companion.name,
        subtitle: `Компаньон ${character.name}`,
        imageUrl: companion.imageUrl ?? '',
        x: token.x,
        y: token.y,
        width: token.width,
        height: token.height,
        tint: token.tint,
        aura: token.aura,
        hidden: token.hidden,
        visibility: token.ownership.visibility
      });
      return;
    }
    if (token.actor.kind === 'adversary') {
      const adversary = encounter.adversaries[token.actor.id];
      if (!adversary) return;
      const conditions = statusConditions(adversary.conditions ?? []);
      visibleTokens.push({
        id: token.id,
        actorId: adversary.id,
        kind: 'adversary',
        name: adversary.name,
        subtitle: role === 'gm' ? adversarySubtitle(adversary) : '',
        imageUrl: adversary.imageUrl ?? '',
        x: token.x,
        y: token.y,
        width: token.width,
        height: token.height,
        tint: token.tint,
        aura: token.aura,
        hidden: token.hidden,
        visibility: token.ownership.visibility,
        statuses: conditions.map((condition) => condition.name)
      });
      return;
    }
    if (token.actor.kind === 'environment') {
      const environment = encounter.environments[token.actor.id];
      if (!environment) return;
      visibleTokens.push({
        id: token.id,
        actorId: environment.id,
        kind: 'environment',
        name: environment.name,
        subtitle: '',
        imageUrl: environment.imageUrl ?? '',
        x: token.x,
        y: token.y,
        width: token.width,
        height: token.height,
        tint: token.tint,
        aura: token.aura,
        hidden: token.hidden,
        visibility: token.ownership.visibility
      });
    }
  });
  return visibleTokens;
}

function selectPlayerCharacter(characters: CharactersState, playerCharacterId?: string | null): Character | null {
  if (playerCharacterId && characters.entities[playerCharacterId]) return characters.entities[playerCharacterId];
  return null;
}

function adversarySubtitle(adversary: Pick<Adversary, 'tier' | 'type'>): string {
  return `Ранг ${adversary.tier} / ${adversaryTypeLabel(adversary.type)}`;
}

function beastformAttackSummary(form: CharacterBeastformState, proficiency: number): PlayerViewCharacterSummary['weapons'][number] {
  return {
    id: `beastform:${form.slug}:attack`,
    sourceId: form.sourceId,
    sourceSlug: form.slug,
    featureText: form.featureText,
    name: `${form.name}: атака`,
    trait: form.attackTrait,
    traitLabel: TRAIT_LABELS[form.attackTrait],
    range: rangeLabel(form.attackRange),
    damage: scaleWeaponFormulaByProficiency(form.attackFormula, proficiency),
    damageFormula: form.attackFormula,
    damageType: form.attackDamageType
  };
}

export function buildCharacterSummary(character: Character): PlayerViewCharacterSummary {
  const effective = buildEffectiveCharacterStats(character);
  const domainCards: PlayerViewDomainCardSummary[] = character.domainCards.map((card) => {
    const tokenMax = resolveDomainCardTokenMax(card, effective.traits, character.spellcastTrait);
    const macroText = cleanMarkdownText(card.text, { stripEmphasis: true, stripCodeTicks: true });
    return {
      id: card.id,
      sourceId: card.sourceId,
      name: card.name,
      domain: card.domain,
      domainLabel: domainLabel(card.domain),
      cardType: card.cardType,
      level: card.level,
      cost: card.cost?.trim() ?? '',
      recallCost: card.recallCost?.trim() ?? '',
      text: cleanMarkdownText(card.text, { emphasizeLinks: true }),
      imageUrl: card.imageUrl ?? '',
      inHand: Boolean(card.inLoadout) && !card.permanentlyVaulted,
      permanentlyVaulted: Boolean(card.permanentlyVaulted),
      tokens: {
        value: Math.min(card.tokens.value, tokenMax),
        max: tokenMax
      },
      macros: parseContextualDiceMacros({ cardId: card.id, sourceId: card.sourceId, collection: 'domain-cards', text: macroText }, { ...character, traits: effective.traits })
    };
  });
  return {
    id: character.id,
    name: character.name,
    subtitle: [character.ancestry, character.community, characterClassLabel(character)].filter(Boolean).join(' / '),
    portraitUrl: defaultCharacterPortraitUrl(character),
    level: character.level,
    proficiency: character.proficiency,
    className: character.className,
    spellcastTrait: character.spellcastTrait ?? null,
    hope: { ...effective.hope },
    hp: { ...effective.hp },
    stress: { ...effective.stress },
    evasion: effective.evasion,
    thresholds: { ...effective.thresholds },
    armor: {
      equipped: character.armor.equipped !== false,
      name: character.armor.name,
      score: effective.armorScore,
      marked: Math.min(character.armor.markedSlots, effective.armorScore),
      feature: cleanMarkdownText(character.armor.feature?.trim() ?? '', { emphasizeLinks: true })
    },
    activeBeastform: character.activeBeastform ? { ...character.activeBeastform } : null,
    rangerMark: character.rangerMark ? { ...character.rangerMark } : null,
    companion: character.companion ? { ...character.companion, stress: { ...character.companion.stress }, experiences: character.companion.experiences.map((experience) => ({ ...experience })) } : null,
    traits: Object.entries(effective.traits).map(([id, value]) => ({
      id: id as TraitId,
      label: TRAIT_LABELS[id as TraitId],
      value
    })),
    experiences: character.experiences.map((experience) => ({
      id: experience.id,
      name: experience.name,
      modifier: experience.modifier
    })),
    weapons: (character.activeBeastform ? [beastformAttackSummary(character.activeBeastform, character.proficiency)] : character.weapons.map((weapon) => ({
      id: weapon.id,
      sourceId: weapon.sourceId,
      sourceSlug: weapon.sourceSlug,
      featureText: weapon.featureText,
      notes: weapon.notes,
      name: weapon.name,
      trait: weapon.trait,
      traitLabel: TRAIT_LABELS[weapon.trait],
      range: rangeLabel(weapon.range),
      damage: scaleWeaponFormulaByProficiency(weapon.damageFormula, character.proficiency),
      damageFormula: weapon.damageFormula,
      damageType: weapon.damageType
    }))),
    domainCards,
    loadoutCards: domainCards.filter((card) => card.inHand),
    handLimit: characterHandSize(character.ruleModifiers),
    usageTrackers: (character.usageTrackers ?? []).map((tracker) => ({ ...tracker })),
    features: character.sheetCards
      .filter(isCharacterFeatureSheetCard)
      .map((card) => {
        const parent = card.sourceId != null
          ? character.sheetCards.find((item) => item.sourceId === card.sourceId && card.kind === `${item.kind}Feature`)
          : undefined;
        return {
          id: card.id,
          ...contextualFeatureOrigin(card),
          imageUrl: card.imageUrl || parent?.imageUrl || undefined,
          originName: parent?.name || (card.kind === 'classFeature' ? characterClassLabel(character) : undefined),
          name: card.name,
          subtitle: characterSheetCardSubtitle(card),
          sourceLabel: characterSheetCardSourceLabel(card),
          text: cleanMarkdownText(card.text ?? '', { emphasizeLinks: true })
        };
      }),
    inventory: character.inventory.map((item) => ({
      ...item,
      text: cleanMarkdownText(item.text ?? '', { emphasizeLinks: true }),
      uses: item.uses ? { ...item.uses } : undefined
    })),
    wealth: { ...character.wealth },
    conditions: statusConditions(character.conditions).map((condition) => ({
      id: condition.id,
      name: condition.name,
      notes: condition.notes ?? '',
      removalCondition: condition.removalCondition
    })),
    scars: (character.scars ?? []).map((scar) => ({ ...scar }))
  };
}

function buildAdversarySummaries(encounter: EncounterState): Record<string, PlayerViewAdversarySummary> {
  return Object.fromEntries(Object.values(encounter.adversaries).map((adversary) => [adversary.id, buildAdversarySummary(adversary)]));
}

function characterSheetCardSubtitle(card: Pick<Character['sheetCards'][number], 'subtitle' | 'subclassTier'>): string {
  if (card.subclassTier) return subclassFeatureTierLabel(card.subclassTier);
  return subclassFeatureTierLabel(card.subtitle);
}

export function buildAdversarySummary(adversary: Adversary): PlayerViewAdversarySummary {
  const conditions = statusConditions(adversary.conditions ?? []);
  return {
    id: adversary.id,
    sourceId: adversary.sourceId,
    sourceSlug: adversary.sourceSlug,
    name: adversary.name,
    subtitle: adversarySubtitle(adversary),
    portraitUrl: adversary.imageUrl ?? '',
    tier: adversary.tier,
    type: adversary.type,
    difficulty: adversary.difficulty,
    attackModifier: adversary.attackModifier,
    thresholds: { ...adversary.thresholds },
    hp: { ...adversary.hp },
    stress: { ...adversary.stress },
    standardAttack: {
      name: adversary.standardAttack.name,
      range: rangeLabel(adversary.standardAttack.range),
      damage: adversary.standardAttack.damageFormula,
      damageType: adversary.standardAttack.damageType
    },
    hordePerHp: adversary.hordePerHp ?? null,
    experiences: adversary.experiences.map((experience) => ({
      id: experience.id,
      name: experience.name,
      modifier: experience.modifier
    })),
    features: adversary.features.map((feature) => ({
      id: feature.id,
      name: feature.name,
      kind: feature.kind,
      cost: feature.cost?.trim() ?? '',
      text: cleanAdversaryRulesText(feature.text)
    })),
    conditions: conditions.map((condition) => ({
      id: condition.id,
      name: condition.name,
      notes: condition.notes ?? ''
    })),
    notes: cleanAdversaryRulesText(adversaryDescriptionText(adversary))
  };
}

function statusConditions(conditions: Character['conditions']): Character['conditions'] {
  return conditions
    .map((condition) => ({ ...condition, name: isCustomCondition(condition) ? condition.name.trim() : normalizeStatusTag(condition.name) }))
    .filter((condition) => condition.name);
}

function cleanAdversaryRulesText(value: string): string {
  return cleanMarkdownText(value, { emphasizeLinks: true });
}

function adversaryDescriptionText(adversary: Pick<Adversary, 'summary' | 'motives' | 'mainBody'>): string {
  return [
    adversary.summary,
    adversary.motives ? `Мотивы: ${adversary.motives}` : '',
    adversary.mainBody
  ].filter(Boolean).join('\n\n');
}
