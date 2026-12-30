import { currentHeroCreation } from '../../app/routing';
import { reflectCreationStep } from '../../app/useHeroCreationRoute';
import { equipmentPickerImageBackdrop } from '../../domain/content/equipmentPresentation';
import { cleanLibraryHtmlText } from '../../domain/content/libraryPresentation';
import { type ContentAccessInput } from '../../domain/content/access';
import { assetIdFromReference, worldAssetImageSource } from '../../domain/game/assetReferences';
import { p2pSessionService } from '../../services/serviceRegistry';
import { Sparkles, Undo2, ArrowLeftRight, Heart, Footprints } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { clamp } from '../../core/utils/clamp';
import type { ContentState, LibraryEquipmentItem } from '../../domain/content/types';
import {
  buildCharacterBuilderChoicePreview,
  cleanRulesText,
  featureListText,
  firstFeatureText
} from '../../domain/characterBuilder';
import { CLASS_LABELS, TRAIT_LABELS } from '../../domain/rules/constants';
import type { Character, DaggerheartClass } from '../../domain/rules/types';
import { formatWealthSummary } from '../../domain/rules/wealthPresentation';
import { Button } from '../components/common/Button';
import { AssetImage } from '../components/common/AssetImage';
import { ChoiceCard } from '../components/common/ChoiceCard';
import { Dialog } from '../components/common/Dialog';
import { SelectField, TextAreaField, TextField } from '../components/common/Field';
import { ChoiceGallery, ClassChoiceGallery, GallerySwitch } from './builder/ChoiceGallery';
import { ChoiceDetails } from './builder/ChoiceDetails';
import { Notice } from '../components/common/Notice';
import { ImageFilePicker } from '../components/common/ImageFilePicker';
import { RichChoicePicker } from '../components/common/RichChoicePicker';
import { ConfirmDialog, SearchField } from '../components/common';
import { HeroClose, HeroSteps } from './builder/HeroSteps';
import { builderIssueStep } from './builder/summaryPresentation';
import styles from './builder/HeroWorkspace.module.css';
import type { BuilderStep } from '../../domain/characterBuilder/flow';
import { BuilderSummary } from './builder/BuilderSummary';
import { BuilderChoiceDetail } from './builder/BuilderChoiceDetail';
import { AncestrySelectionStep } from './builder/AncestrySelectionStep';
import traitStyles from './builder/TraitDistribution.module.css';
import ancestryStyles from './builder/AncestrySelectionStep.module.css';
import { TraitSelection } from './builder/TraitSelection';
import { StartingGear, type GearSlot } from './builder/StartingGear';
import { builderTraitValue, domainLabel, initials } from './builder/formatting';
import { BUILDER_TRAIT_IDS } from './builder/traits';
import { useCharacterBuilder } from './useCharacterBuilder';

const wideHeaderQuery = '(min-width: 1001px)';

export function CharacterBuilderModal({
  draftKey,
  blocked,
  content,
  classes,
  equipment,
  includePlaytest = false,
  allowWorldAssets = false,
  onCancel,
  onCreate
}: {
  draftKey: string;
  blocked?: string;
  content: ContentState['generic'];
  classes: ContentState['classes'];
  equipment: LibraryEquipmentItem[];
  includePlaytest?: ContentAccessInput;
  allowWorldAssets?: boolean;
  onCancel: () => void;
  onCreate: (input: Partial<Character> & { className?: DaggerheartClass }, form: string) => void | boolean | 'queued';
}) {
  // The narrow step rail is already the top bar. Render a single close
  // control in the visible header, in the same order as the other actions.
  const [wideHeader, setWideHeader] = useState(() => typeof window !== 'undefined' && window.matchMedia(wideHeaderQuery).matches);
  useLayoutEffect(() => {
    const wide = window.matchMedia(wideHeaderQuery);
    const sync = () => setWideHeader(wide.matches);
    wide.addEventListener('change', sync);
    return () => wide.removeEventListener('change', sync);
  }, []);
  const [initialRoute] = useState(currentHeroCreation);
  const initialStep = initialRoute?.step;
  const builder = useCharacterBuilder({ draftKey, content, classes, equipment, includePlaytest, initialStep });
  const { step, steps, fields, options, result: builderResult, selections, handlers } = builder;
  useLayoutEffect(() => reflectCreationStep(draftKey, step), [draftKey, step]);
  // The parent router re-renders during event dispatch. Keep the listener
  // mounted across renders so it still receives the same navigation event.
  const stepNavigation = useRef({ step, goToStep: handlers.goToStep });
  stepNavigation.current = { step, goToStep: handlers.goToStep };
  useLayoutEffect(() => {
    // Editing only the hash can move between steps without remounting us.
    const followStep = () => {
      const route = currentHeroCreation();
      const current = stepNavigation.current;
      if (route?.step && route.parent === initialRoute?.parent && route.step !== current.step) current.goToStep(route.step);
    };
    window.addEventListener('popstate', followStep);
    window.addEventListener('hashchange', followStep);
    return () => {
      window.removeEventListener('popstate', followStep);
      window.removeEventListener('hashchange', followStep);
    };
  }, [initialRoute]);
  const selectedAncestry = selections.ancestry;
  const selectedCommunity = selections.community;
  const selectedSubclass = selections.subclass;
  const selectedCards = selections.domainCards;
  const selectedClassOption = options.classOptions.find((item) => item.id === fields.classId) ?? options.classOptions.find((item) => item.className === fields.className);
  const selectedArmor = options.armor.find((item) => item.id === fields.armorId || item.slug === fields.armorId) ?? options.armor[0];
  const selectedPrimaryWeapon = options.primaryWeapons.find((item) => item.id === fields.primaryWeaponId || item.slug === fields.primaryWeaponId) ?? options.primaryWeapons[0];
  const selectedSecondaryWeapon = fields.secondaryWeaponId === null ? null : options.secondaryWeapons.find((item) => item.id === fields.secondaryWeaponId || item.slug === fields.secondaryWeaponId) ?? options.secondaryWeapons[0] ?? null;
  const selectedConsumable = options.consumables.find((item) => item.id === fields.consumableId || item.slug === fields.consumableId) ?? options.consumables[0] ?? null;
  const stagePortraitUrl = builderResult.draft.portraitUrl || selectedClassOption?.imageUrl || '';
  const [query, setQuery] = useState('');
  const [fromSummary, setFromSummary] = useState(false);
  const [gearSlot, setGearSlot] = useState<GearSlot>('armor');
  const activeSlot = gearSlot === 'secondary' && !options.showSecondaryWeapon ? 'primary' : gearSlot;
  const [reading, setReading] = useState('');
  const [replacement, setReplacement] = useState('');
  const incoming = options.availableDomainCards.find(item => item.id === replacement);
  const readingCommunity = step === 'community' && options.builderContent.communities.find(item => item.id === reading);
  const readingSubclass = step === 'subclass' && options.classSubclasses.find(item => item.id === reading);
  const [pending, setPending] = useState<{ title: string; body: string; apply: () => void } | null>(null);
  const [discard, setDiscard] = useState(false);
  const readingClass = step === 'class' && options.classOptions.find(item => item.id === reading);
  const readingCard = step === 'cards' && options.availableDomainCards.find(item => item.id === reading);
  const choicePreview = buildCharacterBuilderChoicePreview({
    step,
    selectedClass: readingClass || selectedClassOption,
    selectedAncestry: selectedAncestry ?? undefined,
    selectedCommunity: readingCommunity || selectedCommunity || undefined,
    selectedSubclass: readingSubclass || selectedSubclass || undefined,
    selectedCards,
    availableDomainCards: options.availableDomainCards,
    selectedCardIds: readingCard ? [readingCard.id] : fields.selectedCardIds,
    requiredDomainCardCount: options.requiredDomainCardCount,
    gearSlot: activeSlot,
    selectedArmor,
    selectedPrimaryWeapon,
    selectedSecondaryWeapon: options.showSecondaryWeapon ? selectedSecondaryWeapon : null,
    selectedConsumable,
    classItem: fields.classItem
  });
  const choicePreviewKey = choicePreview ? `${step}:${choicePreview.kicker}:${choicePreview.title}:${choicePreview.subtitle ?? ''}` : '';
  const [hiddenChoicePreviewKey, setHiddenChoicePreviewKey] = useState('');
  const [cards, setCards] = useState(false);
  const view = { cards, change: (next: boolean) => {
    readerTrigger.current = null;
    setReading('');
    setHiddenChoicePreviewKey('');
    setCards(next);
  } };
  const gallery = cards && (step === 'cards' || step === 'subclass' || step === 'community');
  const visibleChoicePreview = !gallery && step !== 'ancestry' && choicePreview && (reading || hiddenChoicePreviewKey !== choicePreviewKey) ? choicePreview : null;
  const workspace = useRef<HTMLDivElement>(null);
  const readerTrigger = useRef<HTMLElement | null>(null);
  const read = (id: string, trigger: HTMLElement) => {
    readerTrigger.current = trigger;
    setReading(id);
  };
  useLayoutEffect(() => {
    if (reading) {
      const detail = workspace.current?.querySelector<HTMLElement>('.cinematic-builder-choice-detail-copy');
      detail?.focus({ preventScroll: true });
    } else {
      readerTrigger.current?.focus({ preventScroll: true });
      readerTrigger.current = null;
    }
  }, [reading]);
  const closeDetail = () => {
    setReading('');
    setHiddenChoicePreviewKey(choicePreviewKey);
  };
  const navigate = (next: BuilderStep, summary = false) => {
    setReading('');
    setHiddenChoicePreviewKey('');
    setFromSummary(summary);
    handlers.goToStep(next);
  };
  const selectClass = (id: string, name: string) => {
    if (id === selectedClassOption?.id) {
      setReading('');
      setHiddenChoicePreviewKey('');
      return;
    }
    const apply = () => { handlers.selectClass(id); setQuery(''); setReading(''); setHiddenChoicePreviewKey(''); };
    if (!builder.classLosses) apply();
    else setPending({ title: 'Сменить класс на «' + name + '»?', body: 'Придётся выбрать заново — ' + builder.classLosses + '. Смену можно отменить до следующей правки.', apply });
  };
  const quickStart = () => {
    const apply = () => { handlers.quickStart(); setQuery(''); setReading(''); setHiddenChoicePreviewKey(''); };
    if (builder.randomReplacesChoices) {
      setPending({ title: 'Собрать случайного героя?', body: 'Изменятся класс, происхождение, характеристики, экипировка и карты. Ответы на вопросы класса будут сброшены.', apply });
    } else apply();
  };
  const close = () => builder.saved.error ? setDiscard(true) : onCancel();
  const classOptions = options.classOptions.filter(item => [item.name, ...item.domains.map(domainLabel)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const currentStepIndex = steps.findIndex((item) => item.id === step);

  const blockingIssues = builder.issues.filter((issue) => issue.severity === 'blocking');
  const warningIssues = builder.issues.filter((issue) => issue.severity === 'warning');
  const effectiveArmorEvasion = clamp((builderResult.draft.evasion ?? 0) + (selectedArmor?.evasionModifier ?? 0), 0, 99);
  const createFromWizard = () => {
    if (!builder.canCreate || blocked) return;
    const created = onCreate(builderResult.draft, builder.saved.json);
    // Online creation is cleared by the authoritative snapshot, even after reload.
    if (created !== false && created !== 'queued') builder.saved.clear();
  };
  const selectOrigin = (id: string) => {
    if (step === 'community') handlers.selectCommunity(id);
    else handlers.selectSubclass(id);
    setReading('');
    setHiddenChoicePreviewKey('');
  };
  const selectCard = (id: string, replaceId?: string) => {
    if (!replaceId && !fields.selectedCardIds.includes(id) && fields.selectedCardIds.length >= options.requiredDomainCardCount) {
      setReplacement(id);
      return;
    }
    handlers.toggleCard(id, replaceId);
    setReplacement('');
    setReading('');
    setHiddenChoicePreviewKey('');
  };
  const handlePortraitUpload = async (file: File) => {
    handlers.setPortraitUrl(await p2pSessionService.savePortraitFile(file));
  };

  return (
    <Dialog aria-label="Новый герой" className={`cinematic-builder ${styles.shell} ${styles.full} ${step === 'ancestry' ? ancestryStyles.ancestryWizard : step === 'traits' ? traitStyles.traitsWizard : ''}`} onClose={reading ? closeDetail : close}>
        <HeroSteps current={step} steps={steps} onStep={navigate} onClose={wideHeader ? undefined : close}
          issues={blockingIssues.map(issue => builderIssueStep(issue.id))}
          error={builder.saved.error || !!blocked} status={builder.saved.error ? builder.saved.status : blocked || builder.saved.status}
          onReset={() => { setReading(''); setQuery(''); setHiddenChoicePreviewKey(''); setFromSummary(false); builder.reset(); }} />
        {incoming && (
          <Dialog className={`${styles.prompt} ${styles.swap}`} aria-label="Заменить карту?" title={<h3>Какую карту заменить?</h3>} onClose={() => setReplacement('')}>
            <p>Вместо неё герой получит «{incoming.name}».</p>
            {fields.selectedCardIds.map((id, index) => (
              <Button key={id} size="action" iconBefore={<ArrowLeftRight size={16} />} onClick={() => selectCard(incoming.id, id)}>
                {selectedCards.find(card => card.id === id)?.name ?? `Карта ${index + 1}`}
              </Button>
            ))}
            <Button variant="ghost" onClick={() => setReplacement('')}>Отмена</Button>
          </Dialog>
        )}
        {pending && <ConfirmDialog className={styles.prompt} title={pending.title} body={pending.body} confirmLabel="Продолжить" destructive={false}
          onCancel={() => setPending(null)} onConfirm={() => { pending.apply(); setPending(null); }} />}
        {discard && <ConfirmDialog className={styles.prompt} title="Закрыть без сохранения?" body="Последние изменения черновика не сохранены." confirmLabel="Закрыть" onCancel={() => setDiscard(false)} onConfirm={onCancel} />}

        <div className="cinematic-builder-panel dh-scroll" role="region" aria-label="Шаг создания героя">
          <header className="cinematic-builder-stage" aria-label="Сводка героя">
            <div className="cinematic-builder-stage-art">
              {stagePortraitUrl ? <AssetImage src={stagePortraitUrl} alt="" /> : <span>{initials(selectedClassOption?.name ?? CLASS_LABELS[fields.className])}</span>}
            </div>
            <div className="cinematic-builder-stage-copy">
              <strong>{fields.name === 'Новый герой' ? selectedClassOption?.name : fields.name || 'Новый герой'}</strong>
              <p>{[fields.name !== 'Новый герой' && selectedClassOption?.name, builderResult.draft.ancestry, selectedCommunity?.name, selectedSubclass?.name].filter(Boolean).join(' / ') || options.classDomains.map(domainLabel).join(' + ')}</p>
            </div>
            {builder.canUndo && <Button variant="ghost" size="sm" iconBefore={<Undo2 size={16} />} onClick={() => { setReading(''); handlers.undo(); }}>Отменить</Button>}
            <Button className={styles.random} variant="secondary" aria-label="Случайный герой" title="Случайный герой" iconBefore={<Sparkles size={16} aria-hidden="true" />} onClick={quickStart}>
              <span>Случайный герой</span>
            </Button>
            {wideHeader && <HeroClose onClose={close} />}
          </header>

          <div ref={workspace} key={step} className={`cinematic-builder-workspace ${reading ? styles.reading : styles.listFirst} ${visibleChoicePreview ? 'dh-has-choice-detail' : ''}`} role="region" aria-label="Выборы создания героя">
            {step === 'class' && (
              <section className={`cinematic-builder-step ${styles.classes}`} role="group" aria-label="Шаг: Класс">
                <header className="cinematic-builder-step-head">
                  <div className={styles.galleryHeading}><h3 className="cinematic-builder-title">Выберите класс</h3><GallerySwitch view={view} /></div>
                  <SearchField aria-label="Поиск класса" placeholder="Класс или домен" value={query} onInput={e => setQuery(e.currentTarget.value)} />
                </header>
                {cards ? <ClassChoiceGallery items={classOptions} selected={selectedClassOption?.id} choose={selectClass} read={read} /> : <div className="dh-choice-grid cinematic-builder-choice-area dh-scroll">
                  {!classOptions.length && <Notice>Класс не найден. Попробуйте другое название или домен.</Notice>}
                  {classOptions.map((item) => (
                    <div className={styles.option} key={item.id}>
                      <ChoiceCard
                        selectionMark="art" layout="class"
                        mediaFallback={item.imageUrl ? undefined : initials(item.name)}
                        selected={selectedClassOption?.id === item.id}
                        type="button"
                        aria-pressed={selectedClassOption?.id === item.id}
                        onClick={() => selectClass(item.id, item.name)}
                      >
                        {item.imageUrl && <AssetImage src={item.imageUrl} alt="" />}
                        <strong className="cinematic-card-title">{item.name}</strong>
                        <span className="cinematic-card-meta">{item.domains.map(domainLabel).join(' + ')}</span>
                        {item.evasion != null && item.hp != null && <span className={`cinematic-card-body ${styles.stats}`}><span><Footprints size={14} aria-hidden="true" />Уклонение <b>{item.evasion}</b></span> <span><Heart size={14} aria-hidden="true" />Раны <b>{item.hp}</b></span></span>}
                      </ChoiceCard>
                      <ChoiceDetails label={`о классе «${item.name}»`} onOpen={trigger => read(item.id, trigger)} />
                    </div>
                  ))}
                </div>}
              </section>
            )}

            {step === 'ancestry' && (
              <AncestrySelectionStep viewMode={view}
                ancestries={options.builderContent.ancestries}
                firstId={fields.ancestryId}
                secondId={fields.secondaryAncestryId}
                onModeChange={handlers.setMixedAncestry}
                onFirstChange={handlers.selectAncestry}
                onSecondChange={handlers.selectSecondaryAncestry}
              />
            )}

            {(step === 'community' || step === 'subclass') && (
              <section className="cinematic-builder-step" role="group" aria-label={step === 'community' ? 'Шаг: Сообщество' : 'Шаг: Подкласс'}>
                <header className="cinematic-builder-step-head">
                  <div className={styles.galleryHeading}>
                    <h3 className="cinematic-builder-title">{step === 'community' ? 'Сообщество' : 'Подкласс'}</h3>
                    <GallerySwitch view={view} />
                  </div>
                </header>
                {cards ? <ChoiceGallery kind={step}
                  items={step === 'community' ? options.builderContent.communities : options.classSubclasses}
                  selected={[(step === 'community' ? selectedCommunity : selectedSubclass)?.id ?? '']} choose={selectOrigin} /> : <div className="dh-choice-grid dh-choice-grid--media cinematic-builder-choice-area dh-scroll">
                  {(step === 'community' ? options.builderContent.communities : options.classSubclasses).map(item => {
                    const selected = (step === 'community' ? selectedCommunity : selectedSubclass)?.id === item.id;
                    const description = step === 'community' ? featureListText(item) : firstFeatureText(item);
                    return (
                      <div key={item.id} className={styles.option}>
                        <ChoiceCard selectionMark="art" layout="media" mediaFallback={item.imageUrl ? undefined : initials(item.name)}
                          selected={selected} aria-pressed={selected} onClick={() => selectOrigin(item.id)}>
                          {item.imageUrl && <AssetImage src={item.imageUrl} alt="" />}
                          <strong className="cinematic-card-title">{item.name}</strong>
                          <span className="cinematic-card-body">{cleanLibraryHtmlText(description || cleanRulesText(item.body))}</span>
                        </ChoiceCard>
                        <ChoiceDetails label={`о ${step === 'community' ? 'сообществе' : 'подклассе'} «${item.name}»`}
                          onOpen={trigger => read(item.id, trigger)} />
                      </div>
                    );
                  })}
                </div>}
              </section>
            )}

            {step === 'traits' && <TraitSelection fields={fields} handlers={handlers} />}

            {step === 'identity' && (
              <section className="cinematic-builder-step" role="group" aria-label="Шаг: Личность">
                <header className="cinematic-builder-step-head">
                  <h3 className="cinematic-builder-title">Личность</h3>
                </header>
                <div className={`${styles.identity} cinematic-builder-choice-area dh-scroll`}>
                  <div className={styles.profile}>
                    <ImageFilePicker
                      className={styles.portrait}
                      label="Портрет"
                      imageUrl={fields.portraitUrl}
                      size="compact"
                      onFileSelect={handlePortraitUpload}
                      selectedAssetId={assetIdFromReference(fields.portraitUrl) ?? undefined}
                      onAssetSelect={allowWorldAssets ? (asset) => handlers.setPortraitUrl(worldAssetImageSource(asset)) : undefined}
                      onClear={() => handlers.setPortraitUrl('')}
                    />
                    <div className={styles.names}>
                      <TextField className="character-builder-name-field" label="Имя" value={fields.name} onInput={(event) => handlers.setName(event.currentTarget.value)} />
                      <TextField className="character-builder-pronouns-field" label="Местоимения" value={fields.pronouns} onInput={(event) => handlers.setPronouns(event.currentTarget.value)} />
                    </div>
                    <TextAreaField className={styles.appearance} label="Внешность" value={fields.appearance} onInput={(event) => handlers.setAppearance(event.currentTarget.value)} />
                  </div>
                  <section className={styles.experiences} aria-label="Опыт">
                    <h4>Опыт</h4>
                    <TextField className="character-builder-experience-one-field" label="Опыт 1" value={fields.experienceOne} onInput={(event) => handlers.setExperienceOne(event.currentTarget.value)} />
                    <TextField className="character-builder-experience-two-field" label="Опыт 2" value={fields.experienceTwo} onInput={(event) => handlers.setExperienceTwo(event.currentTarget.value)} />
                  </section>
                </div>
              </section>
            )}

            {step === 'background' && (
              <section className="cinematic-builder-step" role="group" aria-label="Шаг: Предыстория">
                <header className="cinematic-builder-step-head">
                  <h3 className="cinematic-builder-title">Предыстория</h3>
                  <p className="cinematic-builder-copy">Вопросы берутся из выбранного класса и сохраняются в лист персонажа.</p>
                </header>
                <div className={`${styles.writing} cinematic-builder-form cinematic-builder-choice-area dh-scroll`}>
                  <TextAreaField className="dh-label--wide" label="Краткая предыстория" value={fields.backstory} onInput={(event) => handlers.setBackstory(event.currentTarget.value)} />
                  <div className="cinematic-card-list dh-label--wide">
                    {options.backgroundQuestions.map((question, index) => (
                      <section className="cinematic-builder-question" key={question}>
                        <span className="cinematic-card-meta">Вопрос {index + 1}</span>
                        <strong className="cinematic-card-title">{question}</strong>
                        <TextAreaField label="Ответ" value={fields.backgroundAnswers[index] ?? ''} onInput={(event) => handlers.setBackgroundAnswer(index, event.currentTarget.value)} />
                      </section>
                    ))}
                  </div>
                </div>
              </section>
            )}

            {step === 'connections' && (
              <section className="cinematic-builder-step" role="group" aria-label="Шаг: Связи">
                <header className="cinematic-builder-step-head">
                  <h3 className="cinematic-builder-title">Связи</h3>
                  <p className="cinematic-builder-copy">Связи можно обсудить с другими игроками на нулевой сессии.</p>
                </header>
                <div className={`${styles.writing} cinematic-card-list cinematic-builder-choice-area dh-scroll`}>
                  {options.connectionQuestions.map((question, index) => (
                    <section className="cinematic-builder-question" key={question}>
                      <span className="cinematic-card-meta">Связь {index + 1}</span>
                      <strong className="cinematic-card-title">{question}</strong>
                      <TextField label="Персонаж" value={fields.connectionAnswers[index]?.targetName ?? ''} onInput={(event) => handlers.setConnectionTarget(index, event.currentTarget.value)} />
                      <TextAreaField label="Ответ" value={fields.connectionAnswers[index]?.answer ?? ''} onInput={(event) => handlers.setConnectionAnswer(index, event.currentTarget.value)} />
                    </section>
                  ))}
                </div>
              </section>
            )}

            {step === 'equipment' && (
              <StartingGear active={activeSlot} onSlotChange={slot => {
                setGearSlot(slot);
                setReading('');
                setHiddenChoicePreviewKey('');
              }} fields={fields} handlers={handlers} options={options}
                armor={selectedArmor?.name} primary={selectedPrimaryWeapon?.name} secondary={selectedSecondaryWeapon?.name}>
                <div className="dh-equipment-row">
                  <SelectField label="Предмет класса" value={fields.classItem || options.classItems[0]} onChange={(event) => handlers.selectClassItem(event.currentTarget.value)}>
                    {options.classItems.map((item) => <option key={item} value={item}>{item}</option>)}
                  </SelectField>
                  <RichChoicePicker
                    label="Расходник"
                    value={fields.consumableId}
                    placeholder="Выберите расходник"
                    items={options.consumables.map((item) => ({
                      id: item.id,
                      title: item.name,
                      subtitle: item.uses ? `${item.uses} использование` : undefined,
                      description: cleanRulesText(item.text),
                      imageUrl: item.imageUrl,
                      imageBackdrop: equipmentPickerImageBackdrop(item.imageUrl ?? null)
                    }))}
                    onChange={handlers.selectConsumable}
                  />
                </div>
              </StartingGear>
            )}

            {step === 'cards' && (
              <section className="cinematic-builder-step" role="group" aria-label="Шаг: Стартовые карты доменов">
                <header className="cinematic-builder-step-head">
                  <div className={styles.galleryHeading}>
                    <h3 className="cinematic-builder-title">Стартовые карты доменов</h3>
                    <GallerySwitch view={view} />
                  </div>
                  <p className="cinematic-builder-copy" role="status">Выбрано {fields.selectedCardIds.length} из {options.requiredDomainCardCount}.{' '}
                    {fields.selectedCardIds.length > options.requiredDomainCardCount
                      ? 'Нажмите на лишнюю выбранную карту, чтобы убрать её.'
                      : <>Выберите {options.requiredDomainCardCount} {domainCardCountLabel(options.requiredDomainCardCount)} первого уровня.</>} Доступные домены: {options.availableCardDomains.map(domainLabel).join(' + ') || 'нет'}.</p>
                  {options.restrictedCardDomains.length > 0 && (
                    <Notice>Стартовые карты исключены выбранными материалами: {options.restrictedCardDomains.map(domainLabel).join(', ')}. Проверьте «Доступные материалы» в настройках игры.</Notice>
                  )}
                </header>
                {cards ? <ChoiceGallery kind="cards" items={options.availableDomainCards}
                  selected={fields.selectedCardIds} choose={selectCard} /> : <div className="dh-choice-grid dh-choice-grid--cards cinematic-builder-choice-area dh-scroll">
                  {options.availableDomainCards.map((item) => (
                    <div className={styles.option} key={item.id}>
                      <ChoiceCard
                        selectionMark="art" layout="domain"
                        mediaFallback={item.imageUrl ? undefined : initials(item.name)}
                        selected={fields.selectedCardIds.includes(item.id)}
                        type="button"
                        aria-pressed={fields.selectedCardIds.includes(item.id)}
                        onClick={() => selectCard(item.id)}
                      >
                        {item.imageUrl && <AssetImage src={item.imageUrl} alt="" />}
                        <span className="cinematic-card-meta">{item.subtitle}</span>
                        <strong className="cinematic-card-title">{item.name}</strong>
                        <span className="cinematic-card-body">{cleanLibraryHtmlText(firstFeatureText(item) || cleanRulesText(item.body))}</span>
                      </ChoiceCard>
                      <ChoiceDetails label={`о карте «${item.name}»`} onOpen={trigger => read(item.id, trigger)} />
                    </div>
                  ))}
                </div>}
              </section>
            )}

            {step === 'loadout' && (
              <section className="cinematic-builder-step" role="group" aria-label="Шаг: Итог">
                <header className="cinematic-builder-step-head">
                  <h3 className="cinematic-builder-title">{builder.canCreate ? 'Готово к сцене' : 'Итог'}</h3>
                </header>
                <div className="cinematic-builder-choice-area dh-scroll">
                  <BuilderSummary
                    name={fields.name}
                    classLabel={selectedClassOption?.name ?? CLASS_LABELS[fields.className]}
                    subclassLabel={selectedSubclass?.name}
                    ancestry={builderResult.draft.ancestry}
                    community={selectedCommunity?.name}
                    cards={selectedCards.map(card => card.name)}
                    traits={BUILDER_TRAIT_IDS.map(trait => ({label: TRAIT_LABELS[trait], value: builderTraitValue(fields.traits[trait], builderResult.draft.traits?.[trait], selectedArmor?.traitModifiers?.[trait])}))}
                    unassignedTraits={BUILDER_TRAIT_IDS.filter(trait => fields.traits[trait] === undefined).map(trait => TRAIT_LABELS[trait])}
                    draft={builderResult.draft}
                    evasion={effectiveArmorEvasion}
                    wealth={formatWealthSummary(builderResult.draft.wealth)}
                    blockingIssues={blockingIssues}
                    warnings={[...builderResult.warnings, ...warningIssues.map(issue => issue.message)]}
                    onGoToStep={next => navigate(next, true)}
                  />
                </div>
              </section>
            )}

            {visibleChoicePreview && (
              <BuilderChoiceDetail key={choicePreviewKey}
                equipment={step === 'equipment'} preview={visibleChoicePreview}
                onClose={closeDetail}
              />
            )}
          </div>

          <div className="cinematic-builder-actions" role="toolbar" aria-label="Действия создания героя">
            <Button type="button" disabled={!currentStepIndex && !reading} onClick={() => reading ? closeDetail() : navigate(steps[currentStepIndex - 1].id)}>{reading ? 'К списку' : 'Назад'}</Button>
            {!reading && choicePreview && step === 'equipment' &&
              <ChoiceDetails toolbar className={visibleChoicePreview ? styles.more : undefined} label="об экипировке" onOpen={trigger => read('current', trigger)} />}
            {fromSummary && !reading && <Button variant="ghost" onClick={() => navigate('loadout')}>К итогу</Button>}
            {readingClass && readingClass.id !== selectedClassOption?.id ? (
              <Button variant="primary" onClick={() => selectClass(readingClass.id, readingClass.name)}>Выбрать класс</Button>
            ) : readingCommunity && readingCommunity.id !== selectedCommunity?.id ? (
              <Button variant="primary" onClick={() => selectOrigin(readingCommunity.id)}>Выбрать сообщество</Button>
            ) : readingSubclass && readingSubclass.id !== selectedSubclass?.id ? (
              <Button variant="primary" onClick={() => selectOrigin(readingSubclass.id)}>Выбрать подкласс</Button>
            ) : readingCard ? (
              <Button variant="primary" onClick={() => selectCard(readingCard.id)}>
                {fields.selectedCardIds.includes(readingCard.id) ? 'Снять выбор' : 'Выбрать карту'}
              </Button>
            ) : step !== 'loadout' ? (
              <Button variant="primary" type="button" onClick={() => navigate(steps[currentStepIndex + 1].id)}>Дальше</Button>
            ) : (
              <Button variant="primary" type="button" disabled={!builder.canCreate || !!blocked} onClick={createFromWizard}>Создать</Button>
            )}
          </div>
        </div>

    </Dialog>
  );
}

function domainCardCountLabel(count: number): string {
  const mod100 = Math.abs(count) % 100;
  const mod10 = mod100 % 10;
  if (mod100 >= 11 && mod100 <= 14) return 'карт';
  if (mod10 === 1) return 'карту';
  if (mod10 >= 2 && mod10 <= 4) return 'карты';
  return 'карт';
}
