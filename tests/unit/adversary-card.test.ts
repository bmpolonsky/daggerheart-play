import { describe, expect, it } from 'vitest';
import { cardDraft, cardFormat, checkCardRevision, parseCard, printableAdversary, validatedCard } from '../../src/tools/card-creator/lib/adversaryCard';

describe('physical adversary card', () => {
  it('preserves the raw identity, portrait, extra fields and feature order', () => {
    const draft = cardDraft({
      id: -33, slug: 'custom-moss', name: 'Мох', updated_at: 'version-one', image_url: 'data:image/png;base64,AAAA',
      features: [{ id: 'b', name: 'Шаг', cost: '2' }, { id: 'a', name: 'След' }], custom_note: 'test'
    });
    const restored = parseCard(JSON.stringify({ format: cardFormat, adversary: validatedCard(draft) }));
    expect(restored).toMatchObject(draft);
    expect(printableAdversary(draft).role).toBe('Рядовой');
  });
  it('does not invent thresholds or dice for a fixed-damage minion', () => {
    const card = printableAdversary(cardDraft({ type_slug: 'minion', damage_die_size: 0, damage_bonus: 0 }));
    expect(card.thresholdsText).toBe('—');
    expect(card.damage).toMatch(/^0 /);
    expect(card.role).toBe('Приспешник');
  });
  it('rejects another document, invalid thresholds and invalid features', () => {
    expect(() => parseCard('{}')).toThrow();
    expect(() => parseCard(JSON.stringify({ format: cardFormat, adversary: { name: 'A', features: [null] } }))).toThrow();
    expect(() => validatedCard(cardDraft({ name: 'A', damage_thresholds: [10, 3] }))).toThrow(/порог/);
  });
  it('blocks stale updates and recreation after deletion', () => {
    const base = { id: -11, slug: 'custom-a', updated_at: 'one' };
    expect(() => checkCardRevision(base, { ...base })).not.toThrow();
    expect(() => checkCardRevision(base, { ...base, updated_at: 'two' })).toThrow();
    expect(() => checkCardRevision(base, undefined)).toThrow();
    expect(() => checkCardRevision(undefined, base)).toThrow();
  });
});
