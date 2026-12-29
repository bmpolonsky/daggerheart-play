import { CHARACTER_ADVANCEMENT_CHOICES, remainingAdvancementChoiceUses, type CharacterAdvancementSelection } from '../../../domain/rules/levelUp';
import type { Character } from '../../../domain/rules/types';

export function advancementOptions(
  character: Character,
  rank: CharacterAdvancementSelection['rank'],
  selections: CharacterAdvancementSelection[],
  pointsLeft: number
) {
  return CHARACTER_ADVANCEMENT_CHOICES.flatMap(({ id, label, cost, minLevel }) => {
    if (id === 'manual' || (minLevel && rank < 3)) return [];
    const available = remainingAdvancementChoiceUses(character, rank, id);
    const count = selections.filter(item => item.rank === rank && item.choice === id).length;
    const remaining = Math.max(0, available - count);
    return [{
      id, label, cost, count, remaining,
      repeatable: available > 1 || count > 1,
      canAdd: remaining > 0 && cost <= pointsLeft
    }];
  });
}
