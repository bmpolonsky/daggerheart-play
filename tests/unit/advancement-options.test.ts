import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createCharacter } from '../../src/domain/rules/factories';
import { advancementOptions } from '../../src/ui/characters/builder/advancementOptions';

test('advancement cards respect the remaining budget and marks in the active rank', () => {
  const hero = createCharacter({ level: 5 });
  const picks = [{ rank: 2, choice: 'hp' }] as const;
  const low = advancementOptions(hero, 2, [...picks], 1);
  const high = advancementOptions(hero, 3, [...picks], 1);
  assert.equal(low.find(item => item.id === 'hp')?.count, 1);
  assert.equal(low.find(item => item.id === 'hp')?.remaining, 1);
  assert.equal(high.find(item => item.id === 'hp')?.count, 0);
  assert.ok(!low.some(item => item.id === 'proficiency'));
  assert.equal(high.find(item => item.id === 'proficiency')?.canAdd, false);
  assert.equal(advancementOptions(hero, 3, [], 2).find(item => item.id === 'proficiency')?.canAdd, true);
  assert.ok(advancementOptions(hero, 2, [], 0).every(item => !item.canAdd));
});

test('a rule modifier can make an improvement repeatable without exceeding its limit', () => {
  const hero = createCharacter();
  hero.ruleModifiers = [{ id: 'extra', source: 'homebrew', label: 'Уклонение', kind: 'advancementChoiceLimit', choice: 'evasion', amount: 1 }];
  const pick = { rank: 2, choice: 'evasion' } as const;
  const option = (times: number) => advancementOptions(hero, 2, Array(times).fill(pick), 1).find(item => item.id === 'evasion');
  assert.equal(option(1)?.repeatable, true);
  assert.equal(option(1)?.canAdd, true);
  assert.equal(option(2)?.canAdd, false);
  assert.equal(option(2)?.remaining, 0);
});
