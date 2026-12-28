import { ancestryFeatureChoices } from '../../domain/characterBuilder/ancestry';
import { type ContentAccessInput } from '../../domain/content/access';
import { matchesShape, stringList } from '../../services/WizardDraft';
import { Store } from '../../core/store/Store';
import type { ContentState, LibraryClassItem, LibraryEquipmentItem } from '../../domain/content/types';
import {
  backgroundQuestionsFor,
  buildCharacterDraft,
  connectionQuestionsFor,
  replaceBackgroundAnswerAt,
  replaceConnectionAnswerAt
} from '../../domain/characterBuilder';
import { buildCharacterBuilderCatalog, buildCharacterBuilderQuickStart } from '../../domain/characterBuilder/catalog';
import { BUILDER_STEPS, nextBuilderStep, previousBuilderStep, type BuilderStep } from '../../domain/characterBuilder/flow';
import { validateCharacterBuilderReadiness } from '../../domain/characterBuilder/validation';
import { CLASS_LABELS, CLASS_RECOMMENDED_TRAITS, DEFAULT_TRAITS, TRAIT_LABELS } from '../../domain/rules/constants';
import { CLASS_STARTING_ITEMS } from '../../domain/rules/equipment';
import { startingDomainCardCount } from '../../domain/rules/characterRuleModifiers';
import type { DaggerheartClass, TraitId } from '../../domain/rules/types';
import { assignStartingTrait, startingTraitPreview, type TraitDraft } from './traitDistribution';

interface CharacterBuilderConnectionAnswer {
  answer?: string;
  targetName?: string;
}

export interface CharacterBuilderDraftState {
  step: BuilderStep;
  name: string;
  className: DaggerheartClass;
  classId: string;
  ancestryId: string;
  secondaryAncestryId?: string;
  communityId: string;
  subclassId: string;
  selectedCardIds: string[];
  portraitUrl: string;
  pronouns: string;
  appearance: string;
  demeanor: string;
  backstory: string;
  backgroundAnswers: string[];
  connectionAnswers: CharacterBuilderConnectionAnswer[];
  experienceOne: string;
  experienceTwo: string;
  traits: TraitDraft;
  clearedTraits: TraitId[];
  traitAnnouncement: string;
  armorId: string;
  primaryWeaponId: string;
  secondaryWeaponId: string | null;
  classItem: string;
  consumableId: string;
}

interface CharacterBuilderModelInput {
  content: ContentState['generic'];
  classes: LibraryClassItem[];
  equipment: LibraryEquipmentItem[];
  includePlaytest?: ContentAccessInput;
  draft: CharacterBuilderDraftState;
}

export class CharacterBuilderService {
  constructor(initial = createDefaultCharacterBuilderDraft()) {
    this.draftStore.reset(initial);
  }

  private draftStore = new Store<CharacterBuilderDraftState>(createDefaultCharacterBuilderDraft());
  private previousChoice?: CharacterBuilderDraftState;
  readonly draft$ = this.draftStore.toStream();

  buildModel({ content, classes, equipment, includePlaytest = false, draft }: CharacterBuilderModelInput) {
    const {
      step,
      name,
      className,
      classId,
      ancestryId,
      secondaryAncestryId,
      communityId,
      subclassId,
      selectedCardIds,
      portraitUrl,
      pronouns,
      appearance,
      demeanor,
      backstory,
      backgroundAnswers,
      connectionAnswers,
      experienceOne,
      experienceTwo,
      traits,
      armorId,
      primaryWeaponId,
      secondaryWeaponId,
      classItem,
      consumableId
    } = draft;
    const catalog = buildCharacterBuilderCatalog({ content, classes, equipment, className, classId, includePlaytest });
    const { builderContent, classDefinition, classDomains, classItems, equipmentCatalog } = catalog;
    const backgroundQuestions = backgroundQuestionsFor(classDefinition);
    const connectionQuestions = connectionQuestionsFor(classDefinition);
    const effectiveClassItems = classItems.length ? classItems : CLASS_STARTING_ITEMS[className] ?? CLASS_STARTING_ITEMS.Custom;
    const effectiveArmorId = armorId || equipmentCatalog.armor[0]?.id || '';
    const effectivePrimaryWeaponId = primaryWeaponId || equipmentCatalog.primaryWeapons[0]?.id || '';
    const effectivePrimary = equipmentCatalog.primaryWeapons.find((weapon) => weapon.id === effectivePrimaryWeaponId || weapon.slug === effectivePrimaryWeaponId) ?? equipmentCatalog.primaryWeapons[0];
    const effectiveSecondaryWeaponId = secondaryWeaponId === null ? null : secondaryWeaponId || equipmentCatalog.secondaryWeapons[0]?.id || '';
    const effectiveConsumableId = consumableId || equipmentCatalog.consumables[0]?.id || '';
    const effectiveClassItem = classItem || effectiveClassItems[0] || '';
    const recommendedTraits = CLASS_RECOMMENDED_TRAITS[className] ?? DEFAULT_TRAITS;
    const draftTraits = startingTraitPreview(traits, recommendedTraits);
    const requiredDomainCardCount = startingDomainCardCount(catalog.subclassRuleModifiers[subclassId] ?? []);
    const result = buildCharacterDraft({
      content: builderContent,
      classes,
      equipment,
      name,
      className,
      classId: catalog.classDefinition?.id ?? classId,
      ancestryId,
      secondaryAncestryId,
      communityId,
      subclassId,
      selectedCardIds,
      portraitUrl,
      pronouns,
      appearance,
      demeanor,
      backstory,
      backgroundAnswers,
      connectionAnswers,
      experienceNames: [experienceOne, experienceTwo],
      traits: draftTraits,
      armorId: effectiveArmorId,
      primaryWeaponId: effectivePrimaryWeaponId,
      secondaryWeaponId: effectiveSecondaryWeaponId,
      classItem: effectiveClassItem,
      consumableId: effectiveConsumableId,
      includePlaytest
    });
    const readiness = validateCharacterBuilderReadiness({
      content,
      classes,
      equipment,
      className,
      classId: catalog.classDefinition?.id ?? classId,
      ancestryId,
      secondaryAncestryId,
      communityId,
      subclassId,
      selectedCardIds,
      experienceNames: [experienceOne, experienceTwo],
      traits,
      armorId: effectiveArmorId,
      primaryWeaponId: effectivePrimaryWeaponId,
      secondaryWeaponId: effectiveSecondaryWeaponId,
      classItem: effectiveClassItem,
      consumableId: effectiveConsumableId,
      includePlaytest
    });

    const changedTraits = Object.entries(recommendedTraits).some(([key, value]) => traits[key as TraitId] !== value);
    const losses = [
      subclassId && 'подкласс', selectedCardIds.length && 'карты доменов',
      changedTraits && 'характеристики', classItem && 'предмет класса',
      backgroundAnswers.some(Boolean) && 'ответы предыстории',
      connectionAnswers.some(answer => answer?.targetName || answer?.answer) && 'ответы о связях'
    ].filter(Boolean);
    return {
      classLosses: losses.join(', '),
      randomReplacesChoices: Boolean(losses.length || ancestryId || communityId || armorId || primaryWeaponId || secondaryWeaponId || consumableId),
      canUndo: Boolean(this.previousChoice),
      step,
      steps: BUILDER_STEPS,
      fields: {
        name,
        className,
        classId: catalog.classDefinition?.id ?? classId,
        ancestryId,
        secondaryAncestryId,
        communityId,
        subclassId,
        selectedCardIds,
        portraitUrl,
        pronouns,
        appearance,
        demeanor,
        backstory,
        backgroundAnswers,
        connectionAnswers,
        experienceOne,
        experienceTwo,
        traits,
        clearedTraits: draft.clearedTraits,
        traitAnnouncement: draft.traitAnnouncement,
        armorId: effectiveArmorId,
        primaryWeaponId: effectivePrimaryWeaponId,
        secondaryWeaponId: effectiveSecondaryWeaponId,
        classItem: effectiveClassItem,
        consumableId: effectiveConsumableId
      },
      options: {
        builderContent,
        firstAncestryFeatures: ancestryFeatureChoices(builderContent.ancestries, 0),
        secondAncestryFeatures: ancestryFeatureChoices(builderContent.ancestries, 1),
        classDomains,
        classItems: effectiveClassItems,
        classDefinition,
        backgroundQuestions,
        connectionQuestions,
        classOptions: catalog.classOptions,
        classSubclasses: catalog.classSubclasses,
        subclassRuleModifiers: catalog.subclassRuleModifiers,
        availableDomainCards: catalog.availableDomainCards,
        availableCardDomains: catalog.availableCardDomains,
        restrictedCardDomains: catalog.restrictedCardDomains,
        requiredDomainCardCount,
        armor: equipmentCatalog.armor,
        primaryWeapons: equipmentCatalog.primaryWeapons,
        secondaryWeapons: equipmentCatalog.secondaryWeapons,
        consumables: equipmentCatalog.consumables,
        showSecondaryWeapon: effectivePrimary?.burden !== 'two-handed'
      },
      result,
      // The rules cap the final sheet, but changing schools may leave more
      // cards in the draft. Keep their names until the player removes one.
      selections: {
        ...result.selections,
        domainCards: selectedCardIds.flatMap(id => catalog.availableDomainCards.find(card => card.id === id) ?? [])
      },
      canCreate: readiness.canCreate,
      issues: readiness.issues,
      readiness,
      handlers: {
        goToStep: (nextStep: BuilderStep) => this.setStep(nextStep),
        goNext: () => this.setStep(nextBuilderStep(step)),
        goBack: () => this.setStep(previousBuilderStep(step)),
        selectClass: (next: string) => {
          const option = catalog.classOptions.find((item) => item.id === next);
          if (!option || option.id === (classDefinition?.id ?? classId)) return;
          this.previousChoice = this.draftStore.get();
          this.selectClass(option.id, option.className);
        },
        selectAncestry: (next: string) => this.updateDraft({ ancestryId: next }),
        setMixedAncestry: (enabled: boolean) => this.updateDraft({ secondaryAncestryId: enabled ? '' : undefined }),
        selectSecondaryAncestry: (next: string) => this.updateDraft({ secondaryAncestryId: next }),
        selectCommunity: (next: string) => this.updateDraft({ communityId: next }),
        selectSubclass: (next: string) => this.updateDraft({ subclassId: next }),
        toggleCard: (cardId: string, replaceId?: string) => this.toggleCard(cardId, requiredDomainCardCount, replaceId),
        setName: (next: string) => this.updateDraft({ name: next }),
        setPortraitUrl: (next: string) => this.updateDraft({ portraitUrl: next }),
        setPronouns: (next: string) => this.updateDraft({ pronouns: next }),
        setAppearance: (next: string) => this.updateDraft({ appearance: next }),
        setDemeanor: (next: string) => this.updateDraft({ demeanor: next }),
        setBackstory: (next: string) => this.updateDraft({ backstory: next }),
        setBackgroundAnswer: (index: number, answer: string) => this.setBackgroundAnswer(index, answer, backgroundQuestions),
        setConnectionAnswer: (index: number, answer: string) => this.setConnectionAnswer(index, answer, connectionQuestions),
        setConnectionTarget: (index: number, targetName: string) => this.setConnectionTarget(index, targetName, connectionQuestions),
        setExperienceOne: (next: string) => this.updateDraft({ experienceOne: next }),
        setExperienceTwo: (next: string) => this.updateDraft({ experienceTwo: next }),
        setTrait: (trait: TraitId, value: number | null) => this.setTrait(trait, value),
        swapTraits: (from: TraitId, to: TraitId) => {
          const current = this.draftStore.get();
          const a = current.traits[from];
          const b = current.traits[to];
          if (a === undefined || b === undefined || a === b) return;
          this.previousChoice = current;
          this.draftStore.update(state => ({
            ...state,
            traits: { ...state.traits, [from]: b, [to]: a },
            traitAnnouncement: `Значения «${TRAIT_LABELS[from]}» и «${TRAIT_LABELS[to]}» поменялись местами.`
          }));
        },
        quickStart: () => {
          this.previousChoice = this.draftStore.get();
          this.quickStart(catalog, content, classes, equipment, includePlaytest);
        },
        undo: () => {
          if (!this.previousChoice) return;
          const previous = this.previousChoice;
          this.previousChoice = undefined;
          this.draftStore.reset(previous);
        },
        selectArmor: (next: string) => this.updateDraft({ armorId: next }),
        selectPrimaryWeapon: (next: string) => this.updateDraft({ primaryWeaponId: next }),
        selectSecondaryWeapon: (next: string | null) => this.updateDraft({ secondaryWeaponId: next }),
        selectClassItem: (next: string) => this.updateDraft({ classItem: next }),
        selectConsumable: (next: string) => this.updateDraft({ consumableId: next })
      }
    };
  }

  reset(): void {
    this.previousChoice = undefined;
    this.draftStore.reset(createDefaultCharacterBuilderDraft());
  }

  private setStep(step: BuilderStep): void {
    this.updateDraft({ step });
  }

  private selectClass(classId: string, className: DaggerheartClass): void {
    this.updateDraft({
      className,
      classId,
      subclassId: '',
      backgroundAnswers: [],
      connectionAnswers: [],
      selectedCardIds: [],
      classItem: '',
      clearedTraits: [],
      traitAnnouncement: '',
      traits: { ...(CLASS_RECOMMENDED_TRAITS[className] ?? DEFAULT_TRAITS) }
    });
  }

  private toggleCard(cardId: string, limit: number, replaceId?: string): void {
    const current = this.draftStore.get().selectedCardIds;
    const removing = current.includes(cardId);
    if (!removing && current.length >= limit && (!replaceId || !current.includes(replaceId))) return;
    const selectedCardIds = removing
      ? current.filter(id => id !== cardId)
      : [...current.filter(id => id !== replaceId), cardId];
    this.updateDraft({ selectedCardIds });
  }

  private setTrait(trait: TraitId, value: number | null): void {
    this.previousChoice = undefined;
    this.draftStore.update((current) => {
      const change = assignStartingTrait(current.traits, trait, value);
      if (change.traits === current.traits) return current;
      const clearedTraits = current.clearedTraits.filter((id) => change.traits[id] === undefined);
      if (change.clearedTrait && !clearedTraits.includes(change.clearedTrait)) clearedTraits.push(change.clearedTrait);
      return {
        ...current,
        traits: change.traits,
        clearedTraits,
        traitAnnouncement: change.clearedTrait ? `Освобождена характеристика «${TRAIT_LABELS[change.clearedTrait]}». Выберите для неё значение.` : ''
      };
    });
  }

  private quickStart(
    catalog: ReturnType<typeof buildCharacterBuilderCatalog>,
    content: ContentState['generic'],
    classes: LibraryClassItem[],
    equipment: LibraryEquipmentItem[],
    includePlaytest: ContentAccessInput
  ): void {
    this.draftStore.update((current) => {
      const classOption = catalog.classOptions[Math.floor(Math.random() * catalog.classOptions.length)];
      const className = classOption?.className ?? current.className;
      const classId = classOption?.id ?? current.classId;
      const randomCatalog = buildCharacterBuilderCatalog({ content, classes, equipment, className, classId, includePlaytest });
      const quick = buildCharacterBuilderQuickStart(randomCatalog, Math.random);
      return {
        ...current,
        className,
        classId,
        clearedTraits: [],
        traitAnnouncement: '',
        traits: { ...(CLASS_RECOMMENDED_TRAITS[className] ?? DEFAULT_TRAITS) },
        backgroundAnswers: [],
        connectionAnswers: [],
        ancestryId: quick.ancestryId,
        secondaryAncestryId: undefined,
        communityId: quick.communityId,
        subclassId: quick.subclassId,
        selectedCardIds: quick.selectedCardIds,
        armorId: quick.armorId,
        primaryWeaponId: quick.primaryWeaponId,
        secondaryWeaponId: quick.secondaryWeaponId,
        classItem: quick.classItem,
        consumableId: quick.consumableId
      };
    });
  }

  private setBackgroundAnswer(index: number, answer: string, questions: string[]): void {
    this.previousChoice = undefined;
    this.draftStore.update((current) => ({
      ...current,
      backgroundAnswers: replaceBackgroundAnswerAt(current.backgroundAnswers, index, answer, questions)
        .map((stored, i) => i === index ? answer : stored)
    }));
  }

  private setConnectionAnswer(index: number, answer: string, questions: string[]): void {
    this.previousChoice = undefined;
    this.draftStore.update((current) => ({
      ...current,
      connectionAnswers: replaceConnectionAnswerAt(current.connectionAnswers, index, { answer }, questions)
        .map((stored, i) => i === index ? { ...stored, answer } : stored)
    }));
  }

  private setConnectionTarget(index: number, targetName: string, questions: string[]): void {
    this.previousChoice = undefined;
    this.draftStore.update((current) => ({
      ...current,
      connectionAnswers: replaceConnectionAnswerAt(current.connectionAnswers, index, { targetName }, questions)
        .map((stored, i) => i === index ? { ...stored, targetName } : stored)
    }));
  }

  private updateDraft(patch: Partial<CharacterBuilderDraftState>): void {
    if (!patch.step && !patch.classId) this.previousChoice = undefined;
    this.draftStore.update((current) => ({
      ...current,
      ...patch
    }));
  }
}

export function createDefaultCharacterBuilderDraft(): CharacterBuilderDraftState {
  return {
    step: 'class',
    name: 'Новый герой',
    className: 'Bard',
    classId: '',
    ancestryId: '',
    communityId: '',
    subclassId: '',
    selectedCardIds: [],
    portraitUrl: '',
    pronouns: '',
    appearance: '',
    demeanor: '',
    backstory: '',
    backgroundAnswers: [],
    connectionAnswers: [],
    experienceOne: 'Искатель приключений',
    experienceTwo: 'Верный товарищ',
    traits: { ...CLASS_RECOMMENDED_TRAITS.Bard },
    clearedTraits: [],
    traitAnnouncement: '',
    armorId: '',
    primaryWeaponId: '',
    secondaryWeaponId: '',
    classItem: '',
    consumableId: ''
  };
}

export function isCharacterBuilderDraft(value: unknown): value is CharacterBuilderDraftState {
  const { secondaryWeaponId: _, ...required } = createDefaultCharacterBuilderDraft();
  if (!matchesShape(value, required)) return false;
  const d = value as CharacterBuilderDraftState;
  return BUILDER_STEPS.some(item => item.id === d.step)
    && Object.hasOwn(CLASS_LABELS, d.className)
    && (d.secondaryAncestryId === undefined || typeof d.secondaryAncestryId === 'string')
    && (d.secondaryWeaponId === null || typeof d.secondaryWeaponId === 'string')
    && stringList(d.selectedCardIds) && stringList(d.backgroundAnswers)
    && d.clearedTraits.every(trait => Object.hasOwn(TRAIT_LABELS, trait))
    && d.connectionAnswers.every(a => !a || (typeof a === 'object'
      && [a.targetName, a.answer].every(x => x === undefined || typeof x === 'string')))
    && Object.entries(d.traits).every(([key, n]) => Object.hasOwn(TRAIT_LABELS, key) && [-1, 0, 1, 2].includes(n));
}
