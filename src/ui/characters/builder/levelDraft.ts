import { CLASS_LABELS, DOMAIN_LABELS, TRAIT_LABELS } from '../../../domain/rules/constants';
import { characterLevelRank, CHARACTER_ADVANCEMENT_CHOICES, type CharacterAdvancementSelection } from '../../../domain/rules/levelUp';
import type { DaggerheartClass, DomainName, TraitId } from '../../../domain/rules/types';
import { matchesShape, stringList, WizardDraft } from '../../../services/WizardDraft';

export const levelSteps = [
  { id: 'choices', label: 'Улучшения' },
  { id: 'details', label: 'Выборы' },
  { id: 'cards', label: 'Карты' },
  { id: 'review', label: 'Проверка' }
] as const;
export type LevelUpStep = typeof levelSteps[number]['id'];

export function levelDraft(key: string, target: number, heroClass: DaggerheartClass) {
  const rank = characterLevelRank(target);
  const defaults = {
    target, heroClass,
    step: 'choices' as LevelUpStep,
    selections: [] as CharacterAdvancementSelection[],
    sourceRank: rank as 2 | 3 | 4,
    newExperienceName: '',
    experienceIncreaseIds: [] as string[],
    selectedDomainCardIds: [] as string[],
    domainCardHandReplacements: {} as Record<string, string>,
    exchangeOutCardId: '', exchangeInCardId: '',
    multiclassClass: '' as DaggerheartClass | '',
    multiclassDomain: '' as DomainName | '',
    multiclassSubclassId: '',
    selectedTraits: [] as TraitId[],
    notes: ''
  };
  const validRank = (n: number) => n === rank || (rank > 2 && n === rank - 1);
  return new WizardDraft(key, defaults, (value): value is typeof defaults => {
    if (!matchesShape(value, defaults)) return false;
    const d = value as typeof defaults;
    return d.target === target && d.heroClass === heroClass && validRank(d.sourceRank)
      && levelSteps.some(step => step.id === d.step)
      && d.selections.every(sel => sel && validRank(sel.rank)
        && CHARACTER_ADVANCEMENT_CHOICES.some(choice => choice.id !== 'manual' && choice.id === sel.choice))
      && stringList(d.experienceIncreaseIds) && stringList(d.selectedDomainCardIds)
      && stringList(Object.values(d.domainCardHandReplacements))
      && d.selectedTraits.every(trait => Object.hasOwn(TRAIT_LABELS, trait))
      && (!d.multiclassClass || Object.hasOwn(CLASS_LABELS, d.multiclassClass))
      && (!d.multiclassDomain || Object.hasOwn(DOMAIN_LABELS, d.multiclassDomain));
  });
}
