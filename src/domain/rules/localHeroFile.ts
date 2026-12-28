import { createId } from '../../core/utils/id';
import type { ContentAccess } from '../content/access';
import { CLASS_STARTING_STATS, DEFAULT_TRAITS } from './constants';
import { createCharacter } from './factories';
import type { Character } from './types';

export const HERO_FILE_LIMIT = 8_000_000;
const kind = 'daggerheart-hero';

export function exportHero({ character, access }: { character: Character; access: ContentAccess }) {
  const { changeHistory, playerSyncRevision, ...sheet } = character;
  return JSON.stringify({ kind, version: 1, access, character: sheet }, null, 2);
}

// One standalone sheet only. Never restore workspace ids, participants, history or sync metadata.
export function importHero(text: string): { character: Character; access: ContentAccess } {
  const invalid = () => new Error('Выберите файл героя Daggerheart Play версии 1.');
  if (text.length > HERO_FILE_LIMIT) throw invalid();
  const file = JSON.parse(text, (key, value) => {
    if (['__proto__', 'constructor', 'prototype'].includes(key)) throw invalid();
    if (typeof value === 'number' && (!Number.isFinite(value) || Math.abs(value) > 1e12)) throw invalid();
    if (/url$/i.test(key) && value && (typeof value !== 'string' ||
        !/^(?:data:image\/(?:png|webp|jpeg);base64,[a-z0-9+/=]+|\.?\/image\/(?!.*\.\.)[^\\]+)$/i.test(value))) throw invalid();
    return value;
  });
  const c = file?.character;
  if (file?.kind !== kind || file.version !== 1 || !['core', 'hope-and-fear', 'all'].includes(file.access)
    || !c || typeof c.className !== 'string' || !Object.hasOwn(CLASS_STARTING_STATS, c.className)
    || !Number.isInteger(c.proficiency) || c.proficiency < 0 || c.proficiency > 100
    || !Number.isInteger(c.level) || c.level < 1 || c.level > 10) throw invalid();
  const template = createCharacter();
  for (const [key, sample] of Object.entries(template)) {
    if (key === 'changeHistory' || key === 'playerSyncRevision' || sample == null) continue;
    const value = c[key];
    if (Array.isArray(sample)) {
      if (!Array.isArray(value) || value.length > 1000 || value.some(item => key === 'domains'
        ? typeof item !== 'string' : !item || typeof item !== 'object' || Array.isArray(item))) throw invalid();
    } else if (typeof sample === 'object') {
      if (!value || Object.entries(sample).some(([field, base]) => base != null && typeof value[field] !== typeof base)) throw invalid();
    } else if (typeof value !== typeof sample) throw invalid();
  }
  const strings = (item: Record<string, unknown>, ...fields: string[]) =>
    fields.every(field => typeof item[field] === 'string');
  for (const item of [...c.domainCards, ...c.weapons, ...c.experiences, ...c.inventory, ...c.conditions, ...c.sheetCards]) {
    if (!strings(item, 'id', 'name')) throw invalid();
    for (const field of ['text', 'notes', 'featureText', 'subtitle', 'sourceSlug', 'removalCondition']) {
      if (item[field] != null && typeof item[field] !== 'string') throw invalid();
    }
  }
  for (const weapon of c.weapons) {
    if (!strings(weapon, 'damageFormula', 'range', 'trait', 'damageType') || !Object.hasOwn(DEFAULT_TRAITS, weapon.trait)) throw invalid();
  }
  for (const card of c.domainCards) {
    if (!strings(card, 'text', 'domain') || !Number.isInteger(card.level)) throw invalid();
  }
  if (Object.keys(c.traits).length !== Object.keys(DEFAULT_TRAITS).length
    || (c.spellcastTrait != null && !Object.hasOwn(DEFAULT_TRAITS, c.spellcastTrait))
    || (c.activeBeastform && !strings(c.activeBeastform, 'slug', 'name', 'attackRange', 'attackFormula', 'featureText'))
    || (c.description && !strings(c.description, 'appearance', 'demeanor', 'backstory'))) throw invalid();
  const character = createCharacter({ ...c, id: createId('pc'), changeHistory: [], playerSyncRevision: undefined });
  return { character, access: file.access };
}

// Only portable fields from the assigned sheet. Drop room-scoped asset links,
// audit records, seat names and links to actors that only exist at that table.
export function roomHeroCopy(hero: { character: Character; access: ContentAccess }, includeSheetNotes = false) {
  const sheet = createCharacter({
    ...hero.character, playerName: '', changeHistory: [], playerSyncRevision: undefined,
    rangerMark: null, notes: '', connections: [],
    sheetCards: hero.character.sheetCards.filter(card => card.kind !== 'note')
  });
  const copy = importHero(JSON.stringify({ kind, version: 1, access: hero.access, character: sheet }, (key, value) => {
    if (/url$/i.test(key) && typeof value === 'string' && !/^\.?\/image\//.test(value)) return '';
    if (key === 'notes') return '';
    if (['assetId', 'participantId', 'peerId', 'roomId', 'actorId', 'worldId', 'gmNotes', 'changeHistory', 'playerSyncRevision'].includes(key)) return undefined;
    return value;
  }));
  // Only this top-level field is shown on the player's own Notes tab.
  if (includeSheetNotes && typeof hero.character.notes === 'string') copy.character.notes = hero.character.notes;
  return copy;
}
