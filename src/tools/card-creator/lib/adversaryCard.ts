import { createCustomContentDraft, cleanCustomContentDraft, validateCustomContentDraft, type CustomContentDraft } from '../../../domain/content/customContentDraft';
import { mapRawAdversary } from '../../../domain/content/mappers';
import type { RawAdversary } from '../../../domain/content/types';
import { adversaryTypeLabel, DAMAGE_TYPE_LABELS, rangeLabel } from '../../../domain/rules/constants';

export const cardFormat = 'daggerheart-play/adversary-card-v1';

export function cardDraft(raw: RawAdversary = {}) {
  return createCustomContentDraft('adversaries', { attack_range: 'melee', ...raw });
}

export function printableAdversary(draft: CustomContentDraft) {
  const data = mapRawAdversary(cleanCustomContentDraft(draft) as RawAdversary);
  const limits = draft.damage_thresholds;
  const damage = Number(draft.damage_die_size) === 0 ? String(draft.damage_bonus ?? 0) : data.damageFormula;
  return {
    ...data,
    role: adversaryTypeLabel(data.type),
    thresholdsText: Array.isArray(limits) && limits.some(Number) ? limits.join(' / ') : '—',
    attack: `${data.attackModifier >= 0 ? '+' : ''}${data.attackModifier} · ${data.weaponName} · ${rangeLabel(data.attackRange)}`,
    damage: `${damage} ${draft.damage_type === 'any' ? 'Любой' : DAMAGE_TYPE_LABELS[data.damageType]}`
  };
}

export function validatedCard(draft: CustomContentDraft): RawAdversary {
  const error = validateCustomContentDraft('adversaries', draft);
  if (error) throw new Error(error);
  return cleanCustomContentDraft(draft) as RawAdversary;
}

export function parseCard(json: string): RawAdversary {
  const data = JSON.parse(json);
  const raw = data?.adversary;
  const invalid = new Error('Ожидается JSON карточки противника из редактора Play.');
  if (data?.format !== cardFormat || typeof raw?.name !== 'string' ||
      !Array.isArray(raw.features) || raw.features.some((f: unknown) => !f || typeof f !== 'object' || Array.isArray(f))) throw invalid;
  for (const entry of [raw, ...raw.features]) {
    for (const key of ['id', 'name', 'slug', 'main_body', 'text', 'type_slug', 'type_name', 'image_url', 'attack_range', 'motives', 'experiences', 'short_description', 'weapon_name', 'damage_type']) {
      if (entry[key] != null && typeof entry[key] !== 'string' && !(key === 'id' && typeof entry[key] === 'number')) throw invalid;
    }
  }
  if (raw.damage_thresholds != null && (!Array.isArray(raw.damage_thresholds) || raw.damage_thresholds.length !== 2)) throw invalid;
  if (raw.image_url && !/^(?:data:image\/(?:jpeg|png|gif|webp|avif);base64,|\.?\/image\/|https?:\/\/)/i.test(raw.image_url)) throw invalid;
  if (/^https?:/i.test(raw.image_url)) new URL(raw.image_url);
  return validatedCard(cardDraft(raw));
}

// Only a record selected from the active world's own collection may be updated.
export function checkCardRevision(expected: RawAdversary | undefined, current: RawAdversary | undefined) {
  if (Boolean(current) !== Boolean(expected) || (current && expected && (
    current.id !== expected.id || current.slug !== expected.slug || current.updated_at !== expected.updated_at
  ))) throw new Error('Запись изменилась. Скачайте JSON и заново откройте противника из мира.');
}
