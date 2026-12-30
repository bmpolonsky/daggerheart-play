import { DEFAULT_TRAITS } from './constants';
import { createCharacter } from './factories';
import { exportHero, HERO_FILE_LIMIT, importHero } from './localHeroFile';
import type { Character, SceneTableState, CharactersState } from './types';
import type { ContentAccess } from '../content/access';
import { isRecord } from '../../core/utils/guards';

export interface TransferHero { character: Character; access: ContentAccess }
export interface PreparedHero extends TransferHero { gameId: string; file: string }

export const TRANSFER_LIMIT = 150_000;
export const invalidHero = 'Нужен JSON одного героя Daggerheart Play до 8 МБ.';
export const largeSheet = 'Лист слишком большой для сетевой передачи. Экспортируйте JSON и передайте его мастеру файлом.';
export const privacy = 'Мастер получит полный лист, включая портрет, предысторию, связи и заметки. Листы доступны участникам игры; личный журнал бросков не передаётся.';

// Preserve the source key for duplicate detection, never for assignment. Keep
// the personal backup format readable by the existing local player.
export function tableFile(hero: TransferHero): string {
  const character = createCharacter({
    ...hero.character, playerName: '', rangerMark: null, changeHistory: [], playerSyncRevision: undefined
  });
  return exportHero({ ...hero, character });
}

export async function prepareHero(text: string, gameId: string, mode: 'room' | 'file' = 'room'): Promise<PreparedHero> {
  if (text.length > HERO_FILE_LIMIT) throw Error(invalidHero);
  const imported = importHero(text);
  const raw = JSON.parse(text).character;
  const sourceId: unknown = raw.id;
  const c = imported.character;
  if (typeof sourceId !== 'string' || !/^pc_[\w-]{1,128}$/.test(sourceId)
      || !c.name.trim() || c.name.length > 150
      || [c.classDisplayName, c.classSlug, c.subclassSlug].some(v => v != null && typeof v !== 'string')
      || c.scars.some(s => typeof s.description !== 'string' || typeof s.id !== 'string')
      || c.experiences.some(e => typeof e.modifier !== 'number')
      || c.sheetCards.some(card => typeof card.kind !== 'string')
      || c.inventory.some(item => item.weapon && (typeof item.weapon.damageFormula !== 'string'
        || !Object.hasOwn(DEFAULT_TRAITS, item.weapon.trait) || typeof item.weapon.name !== 'string'))
      || (c.activeBeastform && !Object.hasOwn(DEFAULT_TRAITS, c.activeBeastform.attackTrait))
      || [raw.hp.max, raw.stress.max, raw.hope.max, raw.armor.score].some(n => !Number.isInteger(n) || n < 0 || n > 100)
      || [c.armor.feature, c.armor.featureText, c.armor.sourceSlug].some(v => v != null && typeof v !== 'string')
      || c.domains.some(domain => !domain || domain.length > 100)) throw Error(invalidHero);
  const file = tableFile({ ...imported, character: { ...c, id: sourceId } });
  // A local file may carry embedded art; the GM stores it as an asset before
  // adding the character. The network offer still has an explicit size limit.
  const size = mode === 'file' ? JSON.stringify(JSON.parse(file), (key, value) =>
    /url$/i.test(key) && typeof value === 'string' && value.startsWith('data:image/') ? '' : value) : file;
  if (new TextEncoder().encode(size).length > TRANSFER_LIMIT) throw Error(largeSheet);
  // A stable, game-specific receipt covers file + room + a replay after GM reload.
  // Neither a name nor an ID from the input can select a character to update.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([gameId, sourceId])));
  const id = 'pc_guest_' + Array.from(new Uint8Array(digest).slice(0, 16), b => b.toString(16).padStart(2, '0')).join('');
  const clean = importHero(file);
  return { ...clean, gameId, file, character: { ...clean.character, id } };
}

export function transferPreview(hero: PreparedHero, gameId: string, participants: SceneTableState['participants'],
  entities: CharactersState['entities'], seatId: string) {
  const free = Object.values(participants).filter(s => s.role === 'player' && s.actorIds.length === 0);
  const conflict = entities[hero.character.id] ? 'Этот герой уже есть в игре. Вторую копию добавлять не нужно.'
    : seatId && !free.some(s => s.id === seatId) ? 'Это место больше не свободно.'
    : gameId !== hero.gameId ? 'Игра изменилась. Откройте героя заново.' : '';
  const namesake = Object.values(entities).some(other =>
    other.name.trim().toLowerCase() === hero.character.name.trim().toLowerCase());
  return { free, conflict, namesake };
}

interface Scope { gameId: string; roomId: string; participantId: string; requestId: string }
export type HeroOffer = Scope & { type: 'heroOffer'; file: string };
export type HeroAnswer = Scope & { type: 'heroAnswer'; decision: 'pending' | 'declined' | 'occupied' | 'duplicate' | 'invalid' | 'accepted' };
export type HeroTransfer = HeroOffer | HeroAnswer;

export function isHeroTransfer(value: unknown): value is HeroTransfer {
  if (!isRecord(value) || ![value.gameId, value.roomId, value.participantId, value.requestId]
      .every(v => typeof v === 'string' && v.length > 0 && v.length <= 160)) return false;
  if (value.type === 'heroOffer') return typeof value.file === 'string' && value.file.length <= TRANSFER_LIMIT;
  return value.type === 'heroAnswer' && typeof value.decision === 'string'
    && ['pending', 'declined', 'occupied', 'duplicate', 'invalid', 'accepted'].includes(value.decision);
}
