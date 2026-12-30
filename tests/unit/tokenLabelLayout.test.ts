import { describe, expect, it } from 'vitest';
import { overlappingTokenLabels, type TokenLabelGeometry } from '../../src/ui/vtt/playerView/tokenLabelLayout';

const at = (id: string, x: number, y: number, priority = false, active = false): TokenLabelGeometry => ({
  id, priority, active,
  token: { left: x - 12, right: x + 12, top: y - 12, bottom: y + 12 },
  label: { left: x - 30, right: x + 30, top: y + 20, bottom: y + 38 }
});

describe('table label collisions', () => {
  it('keeps isolated labels and prioritises a hero in a horizontal cluster', () => {
    expect([...overlappingTokenLabels([at('npc', 40, 40), at('hero', 80, 40, true), at('isolated', 170, 40)])]).toEqual(['npc']);
  });
  it('does not obscure a neighbouring avatar', () => {
    expect([...overlappingTokenLabels([at('above', 40, 40, true), at('below', 40, 75)])]).toEqual(['above']);
  });
  it('prioritises roster highlighting without forcing overlapping duplicate labels', () => {
    const first = { ...at('npc-1', 40, 40), highlighted: true };
    const second = { ...at('npc-2', 80, 40), highlighted: true };
    expect([...overlappingTokenLabels([first, second])]).toEqual(['npc-2']);
  });
  it('always preserves the active label, even above an avatar', () => {
    expect(overlappingTokenLabels([at('above', 40, 40, false, true), at('below', 40, 75)]).has('above')).toBe(false);
    expect([...overlappingTokenLabels([at('hero', 40, 40, true), at('npc', 80, 40, false, true)])]).toEqual(['hero']);
  });
});
