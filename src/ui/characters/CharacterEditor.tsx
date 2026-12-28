import { cleanLibraryHtmlText } from '../../domain/content/libraryPresentation';
import { normalizeContentAccess, contentAccessForGame, type ContentAccessInput } from '../../domain/content/access';
import { AssetImage } from '../components/common/AssetImage';
import { assetIdFromReference, worldAssetImageSource } from '../../domain/game/assetReferences';
import { p2pSessionService } from '../../services/serviceRegistry';
import { ArrowUpCircle, BookOpen, Check, Dices, Footprints, GitBranch, Heart, History, IdCard, Layers, Minus, NotebookPen, Package, Pencil, Plus, ScrollText, SlidersHorizontal, Swords, Trash2, X, Zap } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { Avatar } from '../components/common/Avatar';
import { Badge } from '../components/common/Badge';
import { Button } from '../components/common/Button';
import { Checkbox } from '../components/common/Checkbox';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { Dialog } from '../components/common/Dialog';
import { NumberField, SelectField, TextAreaField, TextField } from '../components/common/Field';
import { IconButton } from '../components/common/IconButton';
import { InlineStat } from '../components/common/InlineStat';
import levelUpReviewStyles from './LevelUpReview.module.css';
import { storedWeaponInventoryText } from '../../domain/rules/storedWeaponPresentation';
import { ImageFilePicker } from '../components/common/ImageFilePicker';
import { ListItem } from '../components/common/ListItem';
import { Notice } from '../components/common/Notice';
import { RichChoicePicker, type RichChoicePickerItem } from '../components/common/RichChoicePicker';
import { SectionHeader } from '../components/common/SectionHeader';
import { WorkspaceNav } from '../components/common/WorkspaceNav';
import { Toolbar } from '../components/common/Toolbar';
import editor from './CharacterEditor.module.css';
import { HeroSteps } from './builder/HeroSteps';
import styles from './builder/HeroWorkspace.module.css';
import { localLevelDraftKey, WizardDraft, wizardDraftKey, matchesShape } from '../../services/WizardDraft';
import { levelDraft, levelSteps, type LevelUpStep } from './builder/levelDraft';
import { useWizardDraft } from './builder/useWizardDraft';
import { localPlayerMode } from '../../app/routing';
import { CLASS_DOMAINS, CLASS_LABELS, DAGGERHEART_CLASSES, DOMAIN_LABELS, PLAYTEST_CLASSES, TRAIT_LABELS, characterClassLabel, rangeLabel } from '../../domain/rules/constants';
import type { ContentState, GenericLibraryItem, LibraryEquipmentItem } from '../../domain/content/types';
import {
  cleanRulesText,
  classDefinitionFor,
  classDefinitionForCharacter,
  classDomainsFor,
  classFeatureListText,
  classFeatureSheetCards,
  domainCardFromLibrary,
  featureListText,
  filterBuilderContent,
  isSubclassForClass,
  startingSubclassFeatureSheetCards
} from '../../domain/characterBuilder';
import { armorCatalogSelectionId } from '../../domain/rules/equipment';
import {
  characterHandSize,
  levelUpAdvancementChoiceCount,
  levelUpDomainCardCount,
  type CharacterRuleModifier
} from '../../domain/rules/characterRuleModifiers';
import { characterLevelRank, advancementChoiceLabel, buildCharacterLevelUpPlan, CHARACTER_ADVANCEMENT_CHOICES, remainingAdvancementChoiceUses, type CharacterAdvancementChoiceId, type CharacterAdvancementSelection, type CharacterLevelUpApplicationInput, type CharacterLevelUpIssueCode } from '../../domain/rules/levelUp';
import type { Character, CharacterChangeActor, CharacterSheetCard, DaggerheartClass, DomainName, TraitId } from '../../domain/rules/types';
import { characterService, gameService, tabletopService } from '../../services/serviceRegistry';
import { useStream } from '../../core/hooks/useStream';
import { TraitGrid } from './TraitGrid';
import { ResourcePanel } from './ResourcePanel';
import { ExperienceList } from './ExperienceList';
import { LoadoutPanel, useLoadoutNavigation } from './LoadoutPanel';
import { CharacterHistoryPanel } from './CharacterHistoryPanel';
import { analyzeFeatureRules } from '../../domain/rules/featureEffects';
import type { FeatureRuleEffect } from '../../domain/rules/featureEffects';
import { buildEffectiveCharacterStats } from '../../domain/rules/effects';
import { RuleEffectText, ruleEffectApplicationLabel, uniqueRuleEffectMessages } from '../components/common/RuleEffectText';
import { characterSheetCardSourceLabel } from '../../domain/rules/sidecar';

const editorSections = [
  ['identity', 'Образ', IdCard], ['stats', 'Характеристики', SlidersHorizontal],
  ['resources', 'Ресурсы', Heart], ['loadout', 'Снаряжение', Package],
  ['rules', 'Свойства', ScrollText], ['notes', 'Заметки', NotebookPen], ['history', 'История', History]
] as const;
type CharacterEditorSection = typeof editorSections[number][0];

// Common controls are typed with Preact while this legacy editor still imports
// React types. Both resolve to preact/compat at runtime.
const CharacterRuleEffectText = RuleEffectText as unknown as ComponentType<Parameters<typeof RuleEffectText>[0]>;

export function CharacterEditor({
  character,
  content,
  role = 'gm',
  onScene,
  onClose,
  actor
}: {
  character: Character;
  content?: ContentState;
  role?: 'gm' | 'player';
  onScene?: boolean;
  onClose?: () => void;
  actor?: CharacterChangeActor;
}) {
  const [levelUpOpen, setLevelUpOpen] = useState(false);
  const [draftVersion, setDraftVersion] = useState(0);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [armorSelectionError, setArmorSelectionError] = useState<string | null>(null);
  const [section, setSection] = useState<CharacterEditorSection>('resources');
  const game = useStream(gameService.game$);
  const includePlaytest = contentAccessForGame(game);
  const draftKey = localPlayerMode
    ? localLevelDraftKey(character.id)
    : wizardDraftKey(game.id, actor ?? { id: role, role }, character.id);
  const armorOptions = content?.equipment.filter((item) => item.type === 'armor') ?? [];
  const selectedArmorId = armorCatalogSelectionId(armorOptions, character.armor);
  const domains = content
    ? classDefinitionForCharacter(content.classes, character, includePlaytest)?.domains ?? classDomainsFor(content.classes, character.className, includePlaytest)
    : character.domains;
  const effectiveStats = useMemo(() => buildEffectiveCharacterStats(character), [character]);

  useEffect(() => () => characterService.endHistoryGroup(character.id), [character.id]);

  const toggleEditMode = () => {
    if (editMode) {
      characterService.endHistoryGroup(character.id);
      setEditMode(false);
      return;
    }
    characterService.beginHistoryGroup(character.id, actor);
    setEditMode(true);
  };

  const standalone = Boolean(onClose);
  const heading = editorSections.find(([id]) => id === section)?.[1];
  const editingStats = editMode && section === 'stats';

  const vitals = !editingStats && (
    <div className="character-editor-vitals" aria-label="Ключевые параметры">
      <InlineStat label="Уклонение" value={effectiveStats.evasion} />
      <InlineStat label="Броня" value={`${Math.max(0, effectiveStats.armorScore - character.armor.markedSlots)}/${effectiveStats.armorScore}`} />
      <InlineStat label="Мастерство" value={character.proficiency} />
    </div>
  );

  return (
    <div className={`character-editor-compact ${editor.root} ${standalone ? editor.surface : ''}`}>
      <header className="character-editor-hero">
        {editMode ? (
          <PortraitPicker character={character} allowWorldAssets={role === 'gm'} />
        ) : (
          <Avatar
            className="character-portrait-picker"
            src={character.portraitUrl}
            fallback={character.name.slice(0, 2).toUpperCase() || 'Г'}
            alt=""
            size="lg"
          />
        )}
        <SectionHeader
          className="character-editor-heading"
          title={character.name}
          subtitle={<>{characterClassLabel(character)} — уровень {character.level}{character.subclassName && ' / '+character.subclassName}{character.ancestry && ' / '+character.ancestry}<span className="character-editor-domains">Домены: {domains.map((domain) => DOMAIN_LABELS[domain]).join(' + ')}</span></>}
          actions={(
            <Toolbar aria-label="Действия с персонажем">
              {onScene && <span className="hero-stage-label">На сцене</span>}
              {character.level < 10 && <Button variant={editMode ? 'secondary' : 'primary'} iconBefore={standalone && <ArrowUpCircle size={16} aria-hidden="true" />} onClick={() => setLevelUpOpen(true)}>Новый уровень</Button>}
              <Button
                variant={editMode ? 'primary' : 'secondary'}
                iconBefore={editMode ? <Check size={15} aria-hidden="true" /> : <Pencil size={15} aria-hidden="true" />}
                onClick={toggleEditMode}
              >
                {editMode ? 'Готово' : role === 'player' ? 'Свободное редактирование' : 'Править'}
              </Button>
              {editMode && role === 'gm' && <Button onClick={() => characterService.duplicateCharacter(character.id)}>Копия</Button>}
              {editMode && role === 'gm' && (
                <IconButton variant="danger" size="sm" type="button" title="Удалить персонажа" aria-label={`Удалить персонажа ${character.name}`} onClick={() => setDeleteOpen(true)}>
                  <Trash2 size={15} aria-hidden="true" />
                </IconButton>
              )}
            </Toolbar>
          )}
        />
        {standalone ? (
          <IconButton className={editor.close} variant="ghost" size="action" title="Закрыть" aria-label="Закрыть редактор персонажа" onClick={onClose}>
            <X size={20} aria-hidden="true" />
          </IconButton>
        ) : vitals}
      </header>

      {deleteOpen && (
        <ConfirmDialog
          title={`Удалить персонажа «${character.name}»?`}
          body="Лист персонажа и его данные будут удалены из игры. Это действие нельзя отменить."
          onCancel={() => setDeleteOpen(false)}
          onConfirm={() => {
            setDeleteOpen(false);
            tabletopService.deleteCharacter(character.id);
          }}
        />
      )}

      {levelUpOpen && <LevelUpPanel key={draftKey + ':' + character.level + ':' + draftVersion} draftKey={draftKey} onReset={() => setDraftVersion(v => v + 1)} character={character} content={content} domains={domains} includePlaytest={includePlaytest} role={role} actor={actor} onClose={() => setLevelUpOpen(false)} />}

      <WorkspaceNav label="Разделы листа персонажа" className={`character-editor-tabs ${editor.nav}`} active={section}
        variant={standalone ? 'rail' : 'inline'}
        items={editorSections.map(([id, label, Icon]) => ({
          id, label, icon: standalone && <Icon size={18} aria-hidden="true" />, onSelect: () => setSection(id)
        }))}
      />

      <div className={`character-editor-workspace ${editor.body} ${standalone ? 'dh-scroll' : ''}`} key={section}>
        {standalone && <div className={editor.sectionHead}>
          {section !== 'rules' && section !== 'history' && <h3>{heading}</h3>}
          {(section === 'resources' || section === 'stats') && vitals}
        </div>}
        {editMode && role === 'player' && (
          <Notice tone="warning" className={editor.warning}>
            Свободное редактирование обходит игровые ограничения и записывается в историю. Для повышения по правилам используйте «Новый уровень».
          </Notice>
        )}
        {section === 'identity' && !editMode && <CharacterIdentitySummary character={character} />}
        {section === 'identity' && editMode && (
          <section className="character-editor-section" aria-label="Образ персонажа">
            <div className="grid-3">
              <TextField label="Имя" value={character.name} onChange={(event) => characterService.updateIdentity(character.id, { name: event.currentTarget.value })} />
              <TextField label="Местоимения" value={character.pronouns} onChange={(event) => characterService.updateIdentity(character.id, { pronouns: event.currentTarget.value })} />
            </div>
            <Story character={character} />
          </section>
        )}

        {section === 'stats' && !editMode && <CharacterStatsSummary character={character} />}
        {section === 'stats' && editMode && (
          <section className="character-editor-section character-editor-section--stats" aria-label="Характеристики персонажа">
            <div className={editor.stats}>
              <section>
                <h4>Базовые значения</h4>
                <TraitGrid character={character} draftKey={draftKey} />
                <div className="grid-3 character-editor-combat-fields">
                  <NumberField label="Базовое уклонение" aria-label="Базовое уклонение" hint={`Итог: ${effectiveStats.evasion}`} title="Без бонусов брони и свойств." aria-description="Без бонусов брони и свойств; итог показан рядом с полем." value={character.evasion} onChange={(event) => characterService.updateEvasion(character.id, Number(event.currentTarget.value))} />
                  <NumberField label="Мастерство" value={character.proficiency} onChange={(event) => characterService.updateProficiency(character.id, Number(event.currentTarget.value))} />
                </div>
              </section>
              <section>
                <h4>Защита</h4>
                <Checkbox
                  label="Броня надета"
                  className="character-editor-armor-toggle"
                  boxPosition="start"
                  checked={character.armor.equipped !== false}
                  onChange={(event) => characterService.setArmorEquipped(character.id, event.currentTarget.checked)}
                />
                {armorOptions.length > 0 ? (
                  <RichChoicePicker
                    label={`Броня (${Math.max(0, effectiveStats.armorScore - character.armor.markedSlots)}/${effectiveStats.armorScore})`}
                    value={selectedArmorId}
                    placeholder={armorLabel(character.armor.name)}
                    items={armorOptions.map((item) => ({
                      id: item.id,
                      title: item.name,
                      subtitle: item.armorScore === null ? undefined : `Броня ${item.armorScore}`,
                      description: item.featureText,
                      imageUrl: item.imageUrl
                    }))}
                    onChange={(itemId) => {
                      const item = armorOptions.find((candidate) => candidate.id === itemId);
                      if (!item) { setArmorSelectionError('Выбранная броня больше недоступна в каталоге.'); return; }
                      const result = characterService.replaceArmorFromEquipment(character.id, item);
                      setArmorSelectionError(result.message ?? null);
                    }}
                  />
                ) : <TextField label={`Броня (${Math.max(0, effectiveStats.armorScore - character.armor.markedSlots)}/${effectiveStats.armorScore})`} value={armorLabel(character.armor.name)} onChange={(event) => characterService.updateArmor(character.id, { name: event.currentTarget.value }, false)} />}
                {armorSelectionError && <Notice tone="error" role="alert">{armorSelectionError}</Notice>}
                <div className={`character-editor-statline ${editor.protection}`} aria-label="Пороги урона">
                  <InlineStat label="Ощутимый" value={effectiveStats.thresholds.major} />
                  <InlineStat label="Тяжелый" value={effectiveStats.thresholds.severe} />
                  <InlineStat label="Уклонение" value={effectiveStats.evasion} />
                </div>
              </section>
            </div>
            <details className="character-editor-advanced">
              <summary>Тонкая настройка брони и порогов</summary>
              <Notice tone="info">
                Здесь меняются значения доспеха и пороги листа до бонусов способностей.
                Правка базы пересчитывает пороги: база + уровень.
                Выбор доспеха из каталога заменяет название, источник, базы, показатель и свойство, а ручные пороги пересчитываются.
                Надеть/снять сохраняет предмет и его отметки; бонусы способностей учитываются отдельно.
              </Notice>
              <div className="grid-5">
                <NumberField label="Порог Ощутимого урона" value={character.thresholds.major} onChange={(event) => characterService.updateThresholds(character.id, { major: Number(event.currentTarget.value) })} />
                <NumberField label="Порог Тяжелого урона" value={character.thresholds.severe} onChange={(event) => characterService.updateThresholds(character.id, { severe: Number(event.currentTarget.value) })} />
                <NumberField label="База Ощутимого" value={character.armor.baseMajor} onChange={(event) => characterService.updateArmor(character.id, { baseMajor: Number(event.currentTarget.value) })} />
                <NumberField label="База Тяжелого" value={character.armor.baseSevere} onChange={(event) => characterService.updateArmor(character.id, { baseSevere: Number(event.currentTarget.value) })} />
                <NumberField label="Показатель Брони" value={character.armor.score} onChange={(event) => characterService.updateArmor(character.id, { score: Number(event.currentTarget.value) }, false)} />
              </div>
              <TextField label="Свойство Брони" value={character.armor.feature ?? character.armor.featureText ?? ''} onChange={(event) => characterService.updateArmor(character.id, { feature: event.currentTarget.value, featureText: event.currentTarget.value }, false)} />
            </details>
            {role === 'gm' && (
              <details className="character-editor-advanced">
                <summary>Модификаторы правил</summary>
                <div className="grid-3">
                  <NumberField
                    label="Лимит карт в Руке"
                    min={0}
                    max={25}
                    value={characterHandSize(character.ruleModifiers)}
                    onChange={(event) => updateCharacterRuleTotal(character, 'handSize', Number(event.currentTarget.value), 5)}
                  />
                  <NumberField
                    label="Выборов при повышении"
                    min={0}
                    max={22}
                    value={levelUpAdvancementChoiceCount(character.ruleModifiers)}
                    onChange={(event) => updateCharacterRuleTotal(character, 'levelUpChoices', Number(event.currentTarget.value), 2)}
                  />
                  <NumberField
                    label="Карт при повышении"
                    min={0}
                    max={21}
                    value={levelUpDomainCardCount(character.ruleModifiers)}
                    onChange={(event) => updateCharacterRuleTotal(character, 'levelUpDomainCards', Number(event.currentTarget.value), 1)}
                  />
                </div>
              </details>
            )}
          </section>
        )}

        {section === 'resources' && (
          <section className="character-editor-section character-editor-section--split" aria-label="Ресурсы и опыты персонажа">
            <div>
              <ResourcePanel character={character} allowStructureEdit={editMode} />
            </div>
            <div>
              <SectionHeader title="Опыты" />
              <ExperienceList character={character} readOnly={!editMode} />
            </div>
          </section>
        )}

        {section === 'loadout' && !editMode && <CharacterLoadoutSummary character={character} />}
        {section === 'loadout' && editMode && (
          <section className="character-editor-section" aria-label="Снаряжение персонажа">
            <LoadoutPanel character={character} content={content} />
          </section>
        )}

        {section === 'rules' && <CharacterRuleEffectsSummary character={character} draftKey={draftKey} editable={editMode} />}

        {section === 'notes' && !editMode && (
          <section className="character-editor-section" aria-label="Заметки персонажа">
            <p className="muted-text">{character.notes.trim() || 'Заметок пока нет.'}</p>
          </section>
        )}
        {section === 'notes' && editMode && (
          <section className="character-editor-section" aria-label="Заметки персонажа">
            <TextAreaField label="Заметки персонажа" rows={12} value={character.notes} onChange={(event) => characterService.updateIdentity(character.id, { notes: event.currentTarget.value })} />
          </section>
        )}
        {section === 'history' && (
          <CharacterHistoryPanel
            character={character}
            canUndo={role === 'gm'}
            onUndo={(changeId) => actor && characterService.undoChange(character.id, changeId, actor)}
          />
        )}
      </div>
    </div>
  );
}

function Story({ character }: { character: Character }) {
  const { appearance, demeanor, backstory } = character.description ?? {};
  const entries = [
    ['Внешность', appearance], ['Манеры', demeanor], ['Предыстория', backstory],
    ...(character.backgroundAnswers ?? []).map(item => [item.prompt, item.answer]),
    ...(character.connections ?? []).map(item => [[item.targetName, item.prompt].filter(Boolean).join(' — '), item.answer])
  ].filter(([, text]) => text?.trim());
  if (!entries.length) return null;
  return <dl className={editor.story}>{entries.map(([label, text], i) => (
    <div key={i}><dt>{label}</dt><dd>{text}</dd></div>
  ))}</dl>;
}

function CharacterIdentitySummary({ character }: { character: Character }) {
  return (
    <section className="character-editor-section" aria-label="Образ персонажа">
      <ListItem title="Имя" value={character.name} />
      <ListItem title="Класс" value={characterClassLabel(character)} />
      <ListItem title="Подкласс" value={character.subclassName || 'Не выбран'} />
      <ListItem title="Родословная" value={character.ancestry || 'Не выбрана'} />
      <ListItem title="Сообщество" value={character.community || 'Не выбрано'} />
      {character.pronouns && <ListItem title="Местоимения" value={character.pronouns} />}
      <Story character={character} />
    </section>
  );
}

function CharacterStatsSummary({ character }: { character: Character }) {
  const effective = buildEffectiveCharacterStats(character);
  return (
    <section className="character-editor-section character-editor-section--stats" aria-label="Характеристики персонажа">
      <div className="character-editor-stats-layout">
        <div className="stat-strip">
          {(Object.keys(TRAIT_LABELS) as TraitId[]).map((trait) => (
            <InlineStat key={trait} label={TRAIT_LABELS[trait]} value={effective.traits[trait]} />
          ))}
        </div>
        <div className="character-editor-statline" aria-label="Пороги урона">
          <InlineStat label="Ощутимый" value={effective.thresholds.major} />
          <InlineStat label="Тяжелый" value={effective.thresholds.severe} />
        </div>
      </div>
      {cleanRulesText(character.armor.feature || character.armor.featureText || '') && <p className="muted-text">{cleanRulesText(character.armor.feature || character.armor.featureText || '')}</p>}
    </section>
  );
}

function CharacterRuleEffectsSummary({ character, editable, draftKey }: { character: Character; editable: boolean; draftKey: string }) {
  const [editingCard, setEditingCard] = useState<CharacterSheetCard | null | 'new'>(null);
  const [deleteCard, setDeleteCard] = useState<CharacterSheetCard | null>(null);
  const features = character.sheetCards.flatMap((card) => {
    if (!['classFeature', 'ancestryFeature', 'communityFeature', 'subclassFeature', 'custom'].includes(card.kind)) return [];
    const analysis = analyzeFeatureRules(card.text ?? '');
    return [{ card, analysis }];
  });
  const items = features.flatMap(({ card, analysis }) => (
    uniqueRuleEffectMessages(analysis.effects).map((effect) => ({ card, effect }))
  ));
  return (
    <section className="character-editor-section" aria-label="Свойства персонажа">
      <SectionHeader
        title="Свойства"
        actions={editable ? (
          <Button size="sm" variant="secondary" iconBefore={<Plus size={14} aria-hidden="true" />} onClick={() => setEditingCard('new')}>
            Добавить свойство
          </Button>
        ) : undefined}
      />
      {features.length === 0 && <p className="muted-text">Свойств пока нет.</p>}
      {features.length > 0 && (
        <div className="character-rule-feature-list">
          {features.map(({ card, analysis }) => (
            <article className="character-rule-feature" key={card.id}>
              <div className="character-rule-feature__heading">
                <div>
                  <div className="character-rule-feature__identity">
                    <strong>{card.name}</strong>
                    <Badge size="xs">{characterSheetCardSourceLabel(card)}</Badge>
                  </div>
                  {card.subtitle && <span>{card.subtitle}</span>}
                </div>
                {editable && card.kind === 'custom' && (
                  <Toolbar aria-label={`Действия свойства ${card.name}`}>
                    <IconButton size="xs" variant="ghost" title="Редактировать свойство" aria-label={`Редактировать свойство ${card.name}`} onClick={() => setEditingCard(card)}>
                      <Pencil size={13} aria-hidden="true" />
                    </IconButton>
                    <IconButton size="xs" variant="danger" title="Удалить свойство" aria-label={`Удалить свойство ${card.name}`} onClick={() => setDeleteCard(card)}>
                      <Trash2 size={13} aria-hidden="true" />
                    </IconButton>
                  </Toolbar>
                )}
              </div>
              {analysis.text.trim() && (
                <p>{renderRuleEffectProse(analysis.text, analysis.effects)}</p>
              )}
            </article>
          ))}
        </div>
      )}
      <SectionHeader title="Эффекты правил" />
      {items.length === 0 && <p className="muted-text">Распознанных эффектов нет.</p>}
      {items.map(({ card, effect }) => (
        <ListItem
          key={`${card.id}:${ruleEffectApplicationLabel(effect)}:${effect.summary}`}
          title={card.name}
          subtitle={effect.summary}
          value={ruleEffectApplicationLabel(effect)}
          density="compact"
        />
      ))}
      {editingCard && (
        <CustomFeatureDialog
          draftKey={draftKey + ':feature:' + JSON.stringify(editingCard === 'new' ? null : editingCard.id)}
          card={editingCard === 'new' ? null : editingCard}
          onClose={() => setEditingCard(null)}
          onSave={(input) => {
            if (editingCard === 'new') characterService.addSheetCard(character.id, { kind: 'custom', ...input });
            else characterService.updateSheetCard(character.id, editingCard.id, input);
            setEditingCard(null);
          }}
        />
      )}
      {deleteCard && (
        <ConfirmDialog
          title={`Удалить свойство «${deleteCard.name}»?`}
          body="Свойство и рассчитанные из него эффекты будут удалены из листа."
          onCancel={() => setDeleteCard(null)}
          onConfirm={() => {
            characterService.removeSheetCard(character.id, deleteCard.id);
            setDeleteCard(null);
          }}
        />
      )}
    </section>
  );
}

function CustomFeatureDialog({
  draftKey,
  card,
  onClose,
  onSave
}: {
  draftKey: string;
  card: CharacterSheetCard | null;
  onClose: () => void;
  onSave: (input: Pick<CharacterSheetCard, 'name' | 'subtitle' | 'text'>) => void;
}) {
  const [slot] = useState(() => {
    const original = { name: card?.name ?? '', subtitle: card?.subtitle ?? '', text: card?.text ?? '' };
    const defaults = { base: JSON.stringify(original), ...original };
    return new WizardDraft(draftKey, defaults, (value): value is typeof defaults =>
      matchesShape(value, defaults) && (value as typeof defaults).base === defaults.base);
  });
  // The nested dialog must own Escape even before the next animation frame.
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { body.current?.querySelector<HTMLInputElement>('[data-dialog-autofocus]')?.focus(); }, []);
  const [name, setName] = useState(slot.initial.name);
  const [subtitle, setSubtitle] = useState(slot.initial.subtitle);
  const [text, setText] = useState(slot.initial.text);
  const saved = useWizardDraft(slot, { base: slot.initial.base, name, subtitle, text });
  const effects = useMemo(() => uniqueRuleEffectMessages(analyzeFeatureRules(text).effects), [text]);
  const canSave = name.trim().length > 0 && text.trim().length > 0;

  const [discard, setDiscard] = useState(false);
  const dirty = name !== (card?.name ?? '') || subtitle !== (card?.subtitle ?? '') || text !== (card?.text ?? '');
  const close = () => dirty ? setDiscard(true) : onClose();

  return (
    <Dialog className="character-custom-feature-dialog" aria-label={card ? `Редактирование свойства ${card.name}` : 'Новое свойство'} onClose={close}>
      {discard && <ConfirmDialog title="Закрыть без сохранения?" body="Изменения свойства будут потеряны."
        confirmLabel="Закрыть" cancelLabel="Продолжить правку" onCancel={() => setDiscard(false)} onConfirm={() => { saved.clear(); onClose(); }} />}
      <SectionHeader
        title={card ? 'Редактировать свойство' : 'Новое свойство'}
        actions={(
          <IconButton size="sm" variant="ghost" title="Закрыть" aria-label="Закрыть редактор свойства" onClick={close}>
            <X size={16} aria-hidden="true" />
          </IconButton>
        )}
      />
      <div ref={body} className="character-custom-feature-dialog__body">
        <small role="status">{saved.status || 'Черновик сохраняется на устройстве'}</small>
        <TextField data-dialog-autofocus label="Название" value={name} onInput={(event) => setName(event.currentTarget.value)} />
        <TextField label="Источник или тип" value={subtitle} onInput={(event) => setSubtitle(event.currentTarget.value)} />
        <TextAreaField label="Текст правила" rows={10} value={text} onInput={(event) => setText(event.currentTarget.value)} />
        <section className="character-custom-feature-dialog__preview" aria-label="Распознанные эффекты свойства">
          <SectionHeader title="Распознано" />
          {effects.length === 0 ? (
            <p className="muted-text">Механических эффектов не найдено. Текст сохранится как обычное игровое правило.</p>
          ) : effects.map((effect) => (
            <ListItem
              key={`${effect.id}:${effect.summary}`}
              title={effect.summary}
              value={ruleEffectApplicationLabel(effect)}
              density="compact"
            />
          ))}
        </section>
      </div>
      <Toolbar className="character-custom-feature-dialog__actions" aria-label="Сохранение свойства">
        <Button size="sm" variant="ghost" onClick={close}>Отмена</Button>
        <Button size="sm" variant="primary" disabled={!canSave} onClick={() => {
          onSave({ name: name.trim(), subtitle: subtitle.trim(), text: text.trim() });
          saved.clear();
        }}>Сохранить</Button>
      </Toolbar>
    </Dialog>
  );
}

function renderRuleEffectProse(text: string, effects: readonly FeatureRuleEffect[]): ReactNode[] {
  const ranges = Array.from(new Map(effects.map((effect) => [
    `${effect.evidence.start}:${effect.evidence.end}`,
    { start: effect.evidence.start, end: effect.evidence.end, effects: effects.filter((candidate) => candidate.evidence.start === effect.evidence.start && candidate.evidence.end === effect.evidence.end) }
  ])).values()).sort((left, right) => left.start - right.start || left.end - right.end);
  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.start < cursor) continue;
    if (range.start > cursor) nodes.push(cleanLibraryHtmlText(text.slice(cursor, range.start), { trim: false }));
    nodes.push(
      <CharacterRuleEffectText key={`${range.start}:${range.end}`} effects={range.effects}>
        {cleanLibraryHtmlText(text.slice(range.start, range.end), { trim: false })}
      </CharacterRuleEffectText>
    );
    cursor = range.end;
  }
  if (cursor < text.length) nodes.push(cleanLibraryHtmlText(text.slice(cursor), { trim: false }));
  return nodes;
}

function CharacterLoadoutSummary({ character }: { character: Character }) {
  const { weapons, cards, inventory, shortcuts } = useLoadoutNavigation(character);
  return (
    <section className="character-editor-section editor-loadout" aria-label="Снаряжение персонажа">
      {shortcuts}
      <section tabIndex={-1} ref={weapons}>
        <SectionHeader title="Оружие" />
        {character.weapons.map((weapon) => (
          <div key={weapon.id} data-gear-row><ListItem
            title={weapon.name}
            subtitle={`${TRAIT_LABELS[weapon.trait]} — ${rangeLabel(weapon.range)} — Базовый урон: ${weapon.damageFormula}`}
          /></div>
        ))}
      </section>
      <section tabIndex={-1} ref={cards}>
        <SectionHeader title="Карты доменов" />
        {character.domainCards.map((card) => (
          <div key={card.id} data-gear-row><ListItem
            title={card.name}
            subtitle={`${DOMAIN_LABELS[card.domain] ?? card.domain} — уровень ${card.level}`}
            value={card.inLoadout ? 'Рука' : 'Хранилище'}
          /></div>
        ))}
      </section>
      <section tabIndex={-1} ref={inventory}>
        <SectionHeader title="Инвентарь" />
        {character.inventory.map((item) => (
          <div key={item.id} data-gear-row><ListItem title={item.name} subtitle={cleanRulesText(storedWeaponInventoryText(item)) || undefined} value={item.quantity} /></div>
        ))}
      </section>
    </section>
  );
}

const improvementIcons = {
  traits: Dices, hp: Heart, stress: Zap, experience: BookOpen, domainCard: Layers,
  evasion: Footprints, subclass: BookOpen, proficiency: Swords, multiclass: GitBranch
};

function LevelUpPanel({
  draftKey, onReset, character,
  content,
  domains,
  includePlaytest,
  role,
  actor,
  onClose
}: {
  draftKey: string;
  onReset: () => void;
  character: Character;
  content?: ContentState;
  domains: DomainName[];
  includePlaytest: ContentAccessInput;
  role: 'gm' | 'player';
  actor?: CharacterChangeActor;
  onClose: () => void;
}) {
  const nextLevel = Math.min(10, character.level + 1);
  const targetLevel = nextLevel;
  const [slot] = useState(() => levelDraft(draftKey, targetLevel, character.className));
  const [discard, setDiscard] = useState(false);
  const [step, setStep] = useState(slot.initial.step);
  const [selections, setSelections] = useState(slot.initial.selections);
  const [sourceRank, setSourceRank] = useState(slot.initial.sourceRank);
  const [newExperienceName, setNewExperienceName] = useState(slot.initial.newExperienceName);
  const [experienceIncreaseIds, setExperienceIncreaseIds] = useState(slot.initial.experienceIncreaseIds);
  const [selectedDomainCardIds, setSelectedDomainCardIds] = useState(slot.initial.selectedDomainCardIds);
  const [domainCardHandReplacements, setDomainCardHandReplacements] = useState(slot.initial.domainCardHandReplacements);
  const [exchangeOutCardId, setExchangeOutCardId] = useState(slot.initial.exchangeOutCardId);
  const [exchangeInCardId, setExchangeInCardId] = useState(slot.initial.exchangeInCardId);
  const [multiclassClass, setMulticlassClass] = useState(slot.initial.multiclassClass);
  const [multiclassDomain, setMulticlassDomain] = useState(slot.initial.multiclassDomain);
  const [multiclassSubclassId, setMulticlassSubclassId] = useState(slot.initial.multiclassSubclassId);
  const [selectedTraits, setSelectedTraits] = useState(slot.initial.selectedTraits);
  const [notes, setNotes] = useState(slot.initial.notes);
  const saved = useWizardDraft(slot, {
    target: targetLevel, heroClass: character.className,
    step, selections, sourceRank, newExperienceName, experienceIncreaseIds, selectedDomainCardIds,
    domainCardHandReplacements, exchangeOutCardId, exchangeInCardId, multiclassClass, multiclassDomain,
    multiclassSubclassId, selectedTraits, notes
  }, step !== 'choices' || sourceRank !== characterLevelRank(targetLevel) || selections.length > 0 || !!notes ||
    !!newExperienceName || selectedDomainCardIds.some(Boolean) || !!exchangeOutCardId);
  const close = () => saved.error ? setDiscard(true) : onClose();
  const [applyIssues, setApplyIssues] = useState<string[]>([]);
  const choices = selections.map((selection) => selection.choice);
  const allowedContent = content ? filterBuilderContent(content.generic, includePlaytest) : null;
  const ruleModifiers = character.ruleModifiers;
  const isMulticlass = choices.includes('multiclass');
  const isSubclassUpgrade = choices.includes('subclass');
  const multiclassSubclassOptions = multiclassClass && content
    ? (allowedContent?.subclasses ?? []).filter((item) => isSubclassForClass(item, multiclassClass))
    : [];
  const selectedMulticlassSubclass = multiclassSubclassOptions.find((item) => item.id === multiclassSubclassId) ?? null;
  const selectedSubclass = allowedContent?.subclasses.find((item) => (
    item.slug === character.subclassSlug || item.name.trim().toLowerCase() === character.subclassName.trim().toLowerCase()
  ));
  const currentSubclassTiers = new Set(character.sheetCards.filter((card) => card.kind === 'subclassFeature').map((card) => card.subclassTier));
  const nextSubclassTier = currentSubclassTiers.has('specialization') ? 'mastery' : 'specialization';
  const subclassFeatures = selectedSubclass?.raw[nextSubclassTier === 'mastery' ? 'mastery_features' : 'specialization_features'];
  const multiclassFoundationCards = isMulticlass
    ? startingSubclassFeatureSheetCards(selectedMulticlassSubclass)
    : [];
  const subclassUpgradeCards: Array<Partial<CharacterSheetCard>> = isSubclassUpgrade && Array.isArray(subclassFeatures)
    ? subclassFeatures.map((feature, index) => ({
        id: `sheet-subclass-${selectedSubclass?.slug ?? character.id}-${nextSubclassTier}-${feature.id ?? index}`,
        kind: 'subclassFeature',
        name: String(feature.name ?? 'Особенность подкласса'),
        text: cleanRulesText(String(feature.main_body ?? feature.text ?? '')),
        sourceId: selectedSubclass?.sourceId ?? selectedSubclass?.id,
        subclassTier: nextSubclassTier
      }))
    : [];
  const levelUpSubclassCards = isMulticlass ? multiclassFoundationCards : subclassUpgradeCards;
  const plan = useMemo(() => buildCharacterLevelUpPlan(character, {
    targetLevel,
    advancementChoices: choices,
    advancementSelections: selections,
    multiclassClass,
    multiclassDomain,
    ruleModifiers,
    subclassCards: levelUpSubclassCards
  }), [character, choices, levelUpSubclassCards, multiclassClass, multiclassDomain, ruleModifiers, selections, targetLevel]);
  const selectedChoiceCost = plan.advancementChoiceCost;
  const automaticBenefits = plan.rankAchievements.filter(item => !item.includes('Новый Опыт'));
  const choiceDefinitions = CHARACTER_ADVANCEMENT_CHOICES.filter(choice => !choice.minLevel || sourceRank >= 3);
  const availableSourceRanks = plan.targetRank > 2
    ? [plan.targetRank - 1, plan.targetRank] as Array<2 | 3 | 4>
    : [2] as Array<2 | 3 | 4>;
  const effectiveMulticlassDomain = multiclassDomain || character.advancement?.multiclass?.domain || '';
  const domainCardOptions = useMemo(() => {
    const cards = allowedContent?.domainCards ?? [];
    return cards
      .filter((item) => {
        const card = domainCardFromLibrary(item, true);
        const ownDomainCard = domains.includes(card.domain) && card.level <= plan.domainCardMaxLevel;
        const multiclassDomainCard = Boolean(effectiveMulticlassDomain) && card.domain === effectiveMulticlassDomain && card.level <= plan.multiclassDomainCardMaxLevel;
        return ownDomainCard || multiclassDomainCard;
      })
      .filter((item) => !character.domainCards.some((card) => String(card.sourceId ?? card.id) === String(item.sourceId ?? item.id)))
      .slice(0, 120);
  }, [allowedContent?.domainCards, character.domainCards, domains, effectiveMulticlassDomain, plan.domainCardMaxLevel, plan.multiclassDomainCardMaxLevel]);
  const selectedDomainCards = selectedDomainCardIds
    .map((id) => domainCardOptions.find((item) => item.id === id))
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
    .map((item) => domainCardFromLibrary(item, true));
  const handCards = character.domainCards.filter((card) => card.inLoadout && !card.permanentlyVaulted);
  const overflowDomainCards = selectedDomainCards.slice(Math.max(0, characterHandSize(ruleModifiers) - handCards.length));
  const selectedHandReplacementIds = overflowDomainCards
    .map((card) => domainCardHandReplacements[card.id])
    .filter(Boolean);
  const exchangeOutCard = character.domainCards.find((card) => card.id === exchangeOutCardId) ?? null;
  const exchangeInLibraryCard = (allowedContent?.domainCards ?? []).find((card) => card.id === exchangeInCardId) ?? null;
  const exchangeInCard = exchangeInLibraryCard ? domainCardFromLibrary(exchangeInLibraryCard, true) : null;
  const exchangeCardOptions = (allowedContent?.domainCards ?? []).filter((item) => {
    if (!exchangeOutCard) return false;
    const mapped = domainCardFromLibrary(item, true);
    const allowedDomain = domains.includes(mapped.domain) || mapped.domain === effectiveMulticlassDomain;
    const domainLevelLimit = domains.includes(mapped.domain) ? plan.domainCardMaxLevel : plan.multiclassDomainCardMaxLevel;
    const alreadyOwned = character.domainCards.some((card) => String(card.sourceId ?? card.id) === String(item.sourceId ?? item.id));
    return allowedDomain && mapped.level <= exchangeOutCard.level && mapped.level <= domainLevelLimit && !alreadyOwned && !selectedDomainCardIds.includes(item.id);
  });
  const multiclassClassOptions: RichChoicePickerItem[] = DAGGERHEART_CLASSES
    .filter((className) => (
      className !== 'Custom' &&
      className !== character.className &&
      (content?.classes.length ? Boolean(classDefinitionFor(content.classes, className, includePlaytest)) : (normalizeContentAccess(includePlaytest) !== 'core' || !PLAYTEST_CLASSES.includes(className)))
    ))
    .map((className) => {
      const definition = classDefinitionFor(content?.classes, className, includePlaytest);
      const classDomains = classDomainsFor(content?.classes, className, includePlaytest);
      return {
        id: className,
        title: CLASS_LABELS[className],
        subtitle: classDomains.map((domain) => DOMAIN_LABELS[domain]).filter(Boolean).join(' + '),
        description: definition ? [definition.body, classFeatureListText(definition)].filter(Boolean).join('\n\n') : undefined,
        imageUrl: definition?.imageUrl
      };
    });
  const multiclassClassCards = isMulticlass && multiclassClass
    ? classFeatureSheetCards(classDefinitionFor(content?.classes, multiclassClass, includePlaytest))
    : [];
  const traitBonuses = Object.fromEntries(selectedTraits.map((trait) => [trait, 1])) as Partial<Record<TraitId, number>>;
  const resolvedActor: CharacterChangeActor = actor ?? {
    id: role === 'gm' ? 'local-gm' : 'local-player',
    name: role === 'gm' ? 'Мастер' : character.playerName || 'Игрок',
    role
  };
  const applicationInput: CharacterLevelUpApplicationInput = {
    actor: resolvedActor,
    level: targetLevel,
    advancementChoices: choices,
    advancementSelections: selections,
    proficiency: plan.expectedProficiency,
    experiences: newExperienceName.trim() ? [{ name: newExperienceName.trim(), modifier: 2, notes: 'Достижение ранга / повышение уровня' }] : [],
    experienceIncreases: experienceIncreaseIds.filter(Boolean).map((experienceId) => ({ experienceId })),
    domainCards: selectedDomainCards,
    domainCardHandReplacements: Object.fromEntries(overflowDomainCards
      .map((card) => [card.id, domainCardHandReplacements[card.id]] as const)
      .filter((entry): entry is readonly [string, string] => Boolean(entry[1]))),
    ...(exchangeOutCard && exchangeInCard ? {
      domainCardExchange: { removeCardId: exchangeOutCard.id, replacement: exchangeInCard }
    } : {}),
    subclassCards: levelUpSubclassCards,
    multiclassClassCards,
    thresholdBonus: plan.expectedThresholds,
    traitBonuses,
    hpMax: plan.expectedHpMax,
    stressMax: plan.expectedStressMax,
    evasion: plan.expectedEvasion,
    multiclassClass,
    multiclassDomain,
    multiclassSubclassName: selectedMulticlassSubclass?.name,
    multiclassSubclassSlug: selectedMulticlassSubclass?.slug,
    ruleModifiers,
    notes: notes.trim()
  };
  const validation = characterService.validateLevelUp(character.id, applicationInput);
  const canApply = character.level < 10 && Boolean(validation?.canApply);


  useEffect(() => {
    setSelectedTraits((current) => current.slice(0, plan.requiredTraitBonuses));
    setExperienceIncreaseIds((current) => Array.from({ length: plan.requiredExperienceIncreases }, (_, index) => current[index] ?? ''));
    setSelectedDomainCardIds((current) => Array.from({ length: plan.requiredDomainCards }, (_, index) => current[index] ?? ''));
    setApplyIssues([]);
  }, [plan.requiredDomainCards, plan.requiredExperienceIncreases, plan.requiredTraitBonuses]);

  useEffect(() => {
    if (plan.requiredNewExperiences === 0) setNewExperienceName('');
  }, [plan.requiredNewExperiences]);

  // Restoring the wizard must not clear the first card on initial mount.
  const previousMulticlass = useRef(isMulticlass);
  useEffect(() => {
    if (previousMulticlass.current === isMulticlass) return;
    previousMulticlass.current = isMulticlass;
    if (!isMulticlass) {
      setMulticlassClass('');
      setMulticlassDomain('');
      setMulticlassSubclassId('');
    }
    setSelectedDomainCardIds((current) => current.map((id, index) => index === 0 ? '' : id));
  }, [isMulticlass]);

  const addChoice = (choice: CharacterAdvancementChoiceId) => {
    const definition = CHARACTER_ADVANCEMENT_CHOICES.find((item) => item.id === choice);
    const selectedInRank = selections.filter((selection) => selection.choice === choice && selection.rank === sourceRank).length;
    if (
      !definition || definition.id === 'manual' ||
      selectedChoiceCost + definition.cost > plan.requiredAdvancementChoices ||
      selectedInRank >= remainingAdvancementChoiceUses(character, sourceRank, choice, ruleModifiers)
    ) return;
    setSelections((current) => [...current, { choice, rank: sourceRank }]);
  };

  const removeChoice = (choice: CharacterAdvancementChoiceId) => {
    setSelections((current) => {
      const index = current.map((selection) => selection.choice === choice && selection.rank === sourceRank).lastIndexOf(true);
      return index < 0 ? current : current.filter((_, itemIndex) => itemIndex !== index);
    });
  };

  const applyLevelUp = () => {
    const result = characterService.applyLevelUpDetailed(character.id, applicationInput);
    if (result.applied) {
      saved.clear();
      onClose();
      return;
    }
    setApplyIssues(result.validation.issues.map((issue) => issue.message));
  };
  const issueCodesByStep: Record<LevelUpStep, CharacterLevelUpIssueCode[]> = {
    choices: ['choices.required', 'choices.manualForbidden', 'choices.unavailable', 'choices.exhausted'],
    details: ['traits.invalid', 'experience.rankAchievement', 'experience.increaseInvalid', 'multiclass.detailsRequired', 'multiclass.alreadyTaken', 'multiclass.featuresRequired', 'subclass.invalid'],
    cards: ['domainCards.count', 'domainCards.invalid', 'domainCards.exchangeInvalid', 'domainCards.loadoutInvalid'],
    review: validation?.issues.map((issue) => issue.code) ?? []
  };
  const issuesForStep = (targetStep: LevelUpStep) => validation?.issues.filter((issue) => issueCodesByStep[targetStep].includes(issue.code)) ?? [];
  // Keep a restored details page and any outstanding validation visible.
  const needsDetails = plan.requiredNewExperiences || plan.requiredExperienceIncreases || plan.requiredTraitBonuses
    || isMulticlass || isSubclassUpgrade || automaticBenefits.length || issuesForStep('details').length;
  const steps = needsDetails || step === 'details' ? levelSteps : levelSteps.filter(item => item.id !== 'details');
  const currentStepIndex = Math.max(0, steps.findIndex(item => item.id === step));
  const forecast = [
    ['Раны', Heart, character.hp.max, plan.expectedHpMax],
    ['Стресс', Zap, character.stress.max, plan.expectedStressMax],
    ['Уклонение', Footprints, character.evasion, plan.expectedEvasion],
    ['Мастерство', Swords, character.proficiency, plan.expectedProficiency]
  ] as const;
  const goPrevious = () => {
    setApplyIssues([]);
    setStep(steps[Math.max(0, currentStepIndex - 1)].id);
  };
  const goNext = () => {
    if (step === 'cards' && exchangeOutCardId && !exchangeInCardId) {
      setApplyIssues(['Выберите новую карту для замены или отмените замену.']);
      return;
    }
    const currentIssues = issuesForStep(step);
    if (currentIssues.length > 0) {
      setApplyIssues(currentIssues.map((issue) => issue.message));
      return;
    }
    setApplyIssues([]);
    setStep(steps[Math.min(steps.length - 1, currentStepIndex + 1)].id);
  };

  return (
    <Dialog aria-label="Повышение уровня" className={`cinematic-builder character-level-up-wizard ${styles.shell} ${styles.level}`} onClose={close}>
        <HeroSteps current={step} level steps={steps} onClose={close}
          status={saved.status} error={saved.error}
          onReset={() => { if (saved.clear()) onReset(); }}
          onStep={next => {
            if (steps.findIndex(item => item.id === next) <= currentStepIndex) {
              setApplyIssues([]);
              setStep(next);
            } else goNext();
          }} />
        {discard && <ConfirmDialog className={styles.prompt} title="Выйти без сохранения?" body="Не удалось сохранить черновик повышения." confirmLabel="Выйти" onCancel={() => setDiscard(false)} onConfirm={onClose} />}
        <div className="cinematic-builder-panel dh-scroll" role="region" aria-label="Шаг повышения уровня">
          <header className="cinematic-builder-stage" aria-label="Сводка повышения уровня">
            <div className="cinematic-builder-stage-art">
              {character.portraitUrl ? <AssetImage src={character.portraitUrl} alt="" /> : <span>{character.name.slice(0, 2).toUpperCase()}</span>}
            </div>
            <div className="cinematic-builder-stage-copy">
              <strong>{character.name}</strong>
              <p>{`Уровень ${character.level} → ${targetLevel} — ${plan.rankLabel}`}</p>
            </div>
          </header>

          <div key={step} className="cinematic-builder-workspace character-level-up-wizard__workspace" role="region" aria-label="Выборы повышения уровня">
            {step === 'choices' && (
              <section className="cinematic-builder-step" role="group" aria-label="Шаг: Улучшения">
                <header className={styles.points}>
                  <h3 className="cinematic-builder-title">Улучшения</h3>
                  <span role="status">
                    {selectedChoiceCost} из {plan.requiredAdvancementChoices} очков
                    <span aria-hidden="true" className={styles.meter}>
                      {Array.from({ length: plan.requiredAdvancementChoices }, (_, i) =>
                        <span key={i} data-used={i < selectedChoiceCost} />)}
                    </span>
                  </span>
                </header>
                <div className={styles.forecast} aria-label="Базовые показатели после повышения" role="group" aria-live="polite">
                  {forecast.map(([label, Icon, before, after]) =>
                    <div key={label} data-changed={before !== after}>
                      <span><Icon aria-hidden="true" size={17} />{label}</span>
                      <strong>{before !== after && <span>{before} → </span>}{after}</strong>
                    </div>)}
                </div>
                {availableSourceRanks.length > 1 && (
                  <SelectField
                    label="Отметки ранга"
                    value={sourceRank}
                    onChange={(event) => setSourceRank(Number(event.currentTarget.value) as 2 | 3 | 4)}
                  >
                    {availableSourceRanks.map((rank) => {
                      const used = Object.values(character.advancement?.choiceUsesByRank[rank] ?? {}).reduce((total, value) => total + (value ?? 0), 0);
                      const selected = selections.filter((selection) => selection.rank === rank).length;
                      return <option key={rank} value={rank}>Ранг {rank} — отмечено {used + selected}</option>;
                    })}
                  </SelectField>
                )}
                <div className={styles.improvements}>
                  {choiceDefinitions.map((choice) => {
                    if (choice.id === 'manual') return null;
                    const count = selections.filter((selection) => selection.choice === choice.id && selection.rank === sourceRank).length;
                    const remaining = Math.max(0, remainingAdvancementChoiceUses(character, sourceRank, choice.id, ruleModifiers) - count);
                    const Icon = improvementIcons[choice.id];
                    const marks = remaining === 0 ? 'отметки закончились' : `доступно отметок: ${remaining}`;
                    return (
                      <ListItem
                        key={choice.id}
                        className={count ? styles.chosen : ''}
                        leftAccessory={<Icon aria-hidden="true" size={19} />}
                        lines={2} density="compact"
                        title={choice.label}
                        subtitle={`${choice.cost} ${choice.cost === 1 ? 'очко' : 'очка'}, ${marks}`}
                        rightAccessory={(
                          <Toolbar className={styles.counter} aria-label={`Количество: ${choice.label}`}>
                            <Button size="action" type="button" disabled={count === 0} onClick={() => removeChoice(choice.id)} aria-label={`Убрать: ${choice.label}`}><Minus size={17} aria-hidden="true" /></Button>
                            <strong>{count}</strong>
                            <Button
                              size="action"
                              type="button"
                              disabled={remaining === 0 || selectedChoiceCost + choice.cost > plan.requiredAdvancementChoices}
                              onClick={() => addChoice(choice.id)}
                              aria-label={`Добавить: ${choice.label}`}
                            ><Plus size={17} aria-hidden="true" /></Button>
                          </Toolbar>
                        )}
                      />
                    );
                  })}
                </div>
              </section>
            )}

            {step === 'details' && (
              <section className="cinematic-builder-step" role="group" aria-label="Шаг: Выборы">
                <header className="cinematic-builder-step-head">
                  <h3 className="cinematic-builder-title">Детали повышения</h3>
                </header>
                {!plan.requiredNewExperiences && !plan.requiredExperienceIncreases && !plan.requiredTraitBonuses && !isMulticlass && !isSubclassUpgrade && (
                  <p className="cinematic-builder-copy">Все улучшения выбраны. Можно переходить к картам.</p>
                )}
                {automaticBenefits.length > 0 && (
                  <Notice className="character-level-up-wizard__automatic-summary" tone="info">
                    Автоматически: {automaticBenefits.join(' — ')}
                  </Notice>
                )}
                {plan.requiredNewExperiences > 0 && <TextField label="Новый Опыт (+2)" value={newExperienceName} onInput={(event) => setNewExperienceName(event.currentTarget.value)} />}
                {plan.requiredExperienceIncreases > 0 && Array.from({ length: plan.requiredExperienceIncreases }, (_, index) => (
                  <SelectField
                    key={`experience-${index}`}
                    label={`Увеличить Опыт — ${index + 1} из ${plan.requiredExperienceIncreases}`}
                    value={experienceIncreaseIds[index] ?? ''}
                    onChange={(event) => setExperienceIncreaseIds((current) => current.map((id, itemIndex) => itemIndex === index ? event.currentTarget.value : id))}
                  >
                    <option value="">Выберите Опыт</option>
                    {character.experiences.map((experience) => (
                      <option key={experience.id} value={experience.id} disabled={experienceIncreaseIds.some((id, itemIndex) => itemIndex !== index && id === experience.id)}>
                        {experience.name} +{experience.modifier}
                      </option>
                    ))}
                  </SelectField>
                ))}
                {plan.requiredTraitBonuses > 0 && (
                  <div className="grid-3" role="group" aria-label="Характеристики для повышения">
                    {(Object.keys(TRAIT_LABELS) as TraitId[]).map((trait) => {
                      const selected = selectedTraits.includes(trait);
                      const crossedRank = plan.currentRank !== plan.targetRank;
                      const alreadyMarked = !crossedRank && (character.advancement?.markedTraits ?? []).includes(trait);
                      return (
                        <Checkbox
                          key={trait}
                          label={TRAIT_LABELS[trait]}
                          meta={selected ? '+1' : undefined}
                          layout="row"
                          checked={selected}
                          disabled={alreadyMarked || (!selected && selectedTraits.length >= plan.requiredTraitBonuses)}
                          onChange={() => setSelectedTraits((current) => selected ? current.filter((item) => item !== trait) : [...current, trait])}
                        />
                      );
                    })}
                  </div>
                )}
                {isMulticlass && <div className="grid-3">
                  <RichChoicePicker label="Новый класс" value={multiclassClass} placeholder="Выберите класс" items={multiclassClassOptions} onChange={(className) => {
                    setMulticlassClass(className as DaggerheartClass);
                    setMulticlassDomain('');
                    setMulticlassSubclassId('');
                    setSelectedDomainCardIds((current) => current.map((id, index) => index === 0 ? '' : id));
                  }} />
                  <SelectField label="Новый домен" value={multiclassDomain} onChange={(event) => {
                    setMulticlassDomain(event.currentTarget.value as DomainName | '');
                    setSelectedDomainCardIds((current) => current.map((id, index) => index === 0 ? '' : id));
                  }}>
                    <option value="">Выберите домен</option>
                    {(multiclassClass ? CLASS_DOMAINS[multiclassClass] : []).filter((domain) => !domains.includes(domain) && domain !== 'Custom').map((domain) => (
                      <option key={domain} value={domain}>{DOMAIN_LABELS[domain]}</option>
                    ))}
                  </SelectField>
                  <RichChoicePicker
                    label="Подкласс"
                    value={multiclassSubclassId}
                    placeholder="Выберите подкласс"
                    items={multiclassSubclassOptions.map((subclass) => ({
                      id: subclass.id,
                      title: subclass.name,
                      subtitle: subclass.subtitle,
                      description: featureListText(subclass, 8),
                      imageUrl: subclass.imageUrl
                    }))}
                    onChange={setMulticlassSubclassId}
                  />
                </div>}
                {isSubclassUpgrade && (
                  <Notice tone={subclassUpgradeCards.length > 0 ? 'success' : 'error'}>
                    {subclassUpgradeCards.length > 0
                      ? `Будут добавлены: ${subclassUpgradeCards.map((card) => card.name).join(', ')}.`
                      : 'Не удалось найти следующую карту подкласса.'}
                  </Notice>
                )}
              </section>
            )}

            {step === 'cards' && (
              <section className="cinematic-builder-step" role="group" aria-label="Шаг: Карты">
                <header className="cinematic-builder-step-head">
                  <h3 className="cinematic-builder-title">Новые карты</h3>
                  <p className="cinematic-builder-copy">Выберите {plan.requiredDomainCards === 1 ? 'карту' : `карты: ${plan.requiredDomainCards}`} уровня не выше {plan.domainCardMaxLevel}.</p>
                </header>
                {selectedDomainCardIds.map((selectedId, index) => {
                  const multiclassSlot = isMulticlass && index === 0;
                  const cardItems = domainCardOptions.filter((card) => {
                    const mapped = domainCardFromLibrary(card, true);
                    if (card.id === exchangeInCardId) return false;
                    if (multiclassSlot && mapped.domain !== multiclassDomain) return false;
                    return !selectedDomainCardIds.some((id, itemIndex) => itemIndex !== index && id === card.id);
                  }).map(domainCardPickerItem);
                  return (
                    <RichChoicePicker
                      key={`domain-card-${index}`}
                      label={multiclassSlot ? 'Карта домена мультикласса' : index === 0 ? 'Обязательная карта домена' : `Дополнительная карта домена ${index}`}
                      value={selectedId}
                      placeholder="Выберите карту"
                      items={cardItems}
                      onChange={(itemId) => setSelectedDomainCardIds((current) => current.map((id, itemIndex) => itemIndex === index ? itemId : id))}
                    />
                  );
                })}
                {overflowDomainCards.length > 0 && (
                  <Notice tone="info">Рука заполнена. Новые карты останутся в Хранилище, если сейчас бесплатно не заменить ими карты в Руке.</Notice>
                )}
                {overflowDomainCards.map((card) => (
                  <RichChoicePicker
                    key={`hand-replacement-${card.id}`}
                    label={`В Руку: ${card.name}`}
                    value={domainCardHandReplacements[card.id] ?? ''}
                    placeholder="Оставить в Хранилище"
                    emptyOptionLabel="Оставить в Хранилище"
                    items={handCards
                      .filter((candidate) => candidate.id !== exchangeOutCardId)
                      .filter((candidate) => domainCardHandReplacements[card.id] === candidate.id || !selectedHandReplacementIds.includes(candidate.id))
                      .map((candidate) => ({
                        id: candidate.id,
                        title: candidate.name,
                        subtitle: `${DOMAIN_LABELS[candidate.domain] ?? candidate.domain} — уровень ${candidate.level}`,
                        description: cleanRulesText(candidate.text),
                        imageUrl: candidate.imageUrl
                      }))}
                    onChange={(replacementId) => setDomainCardHandReplacements((current) => ({ ...current, [card.id]: replacementId }))}
                  />
                ))}
                {character.domainCards.length > 0 && (
                  <div className="grid-2">
                    <RichChoicePicker
                      label="Обменять карту из коллекции (необязательно)"
                      value={exchangeOutCardId}
                      placeholder="Без замены"
                      emptyOptionLabel="Без замены"
                      items={character.domainCards
                        .filter((card) => !selectedHandReplacementIds.includes(card.id))
                        .map((card) => ({
                        id: card.id,
                        title: card.name,
                        subtitle: `${DOMAIN_LABELS[card.domain] ?? card.domain} — уровень ${card.level}`,
                        description: cleanRulesText(card.text),
                        imageUrl: card.imageUrl
                      }))}
                      onChange={(itemId) => {
                        setExchangeOutCardId(itemId);
                        setExchangeInCardId('');
                      }}
                    />
                    {exchangeOutCard && (
                      <RichChoicePicker
                        label="Карта взамен"
                        value={exchangeInCardId}
                        placeholder="Выберите карту"
                        items={exchangeCardOptions.map(domainCardPickerItem)}
                        onChange={setExchangeInCardId}
                      />
                    )}
                  </div>
                )}
              </section>
            )}

            {step === 'review' && (
              <section className="cinematic-builder-step" role="group" aria-label="Шаг: Проверка">
                <header className="cinematic-builder-step-head">
                  <h3 className="cinematic-builder-title">Проверка</h3>
                </header>
                <div className={`stat-strip ${levelUpReviewStyles.summary}`}>
                  <InlineStat label="Уровень" value={`${character.level} → ${targetLevel}`} />
                  <InlineStat label="Мастерство" value={applicationInput.proficiency ?? character.proficiency} />
                  <InlineStat label="Пороги" value={`${character.thresholds.major} / ${character.thresholds.severe} → ${applicationInput.thresholdBonus?.major} / ${applicationInput.thresholdBonus?.severe}`} />
                  <InlineStat label="Карты" value={`${selectedDomainCards.length}/${plan.requiredDomainCards}`} />
                </div>
                <div className={levelUpReviewStyles.changes}>
                  {selections.map((selection, index) => (
                    <ListItem key={`${selection.choice}-${selection.rank}-${index}`} title={`Улучшение — ранг ${selection.rank}`} value={advancementChoiceLabel(selection.choice)} />
                  ))}
                  {plan.expectedHpMax !== character.hp.max && <ListItem title="Базовый максимум Ран" value={`${character.hp.max} → ${plan.expectedHpMax}`} />}
                  {plan.expectedStressMax !== character.stress.max && <ListItem title="Базовый максимум Стресса" value={`${character.stress.max} → ${plan.expectedStressMax}`} />}
                  {plan.expectedEvasion !== character.evasion && <ListItem title="Базовое уклонение" value={`${character.evasion} → ${plan.expectedEvasion}`} />}
                  {selectedTraits.map((trait) => <ListItem key={trait} title={TRAIT_LABELS[trait]} value="+1" />)}
                  {newExperienceName.trim() && <ListItem title="Новый Опыт" value={`${newExperienceName.trim()} +2`} />}
                  {experienceIncreaseIds.filter(Boolean).map((experienceId) => {
                    const experience = character.experiences.find((item) => item.id === experienceId);
                    return experience ? <ListItem key={experienceId} title={`Опыт: ${experience.name}`} value={`${experience.modifier} → ${experience.modifier + 1}`} /> : null;
                  })}
                  {selectedDomainCards.map((card) => {
                    const replacement = handCards.find((item) => item.id === domainCardHandReplacements[card.id]);
                    const placement = overflowDomainCards.some((item) => item.id === card.id)
                      ? replacement ? `Рука вместо «${replacement.name}»` : 'Хранилище'
                      : 'Рука';
                    return <ListItem key={card.id} title="Новая карта" value={`${card.name} — ${placement}`} />;
                  })}
                  {exchangeOutCard && exchangeInCard && (
                    <ListItem title={`Обмен карты: ${exchangeOutCard.name}`} value={exchangeInCard.name} />
                  )}
                  {isMulticlass && selectedMulticlassSubclass && (
                    <ListItem title="Мультикласс" value={`${CLASS_LABELS[multiclassClass as DaggerheartClass]} — ${selectedMulticlassSubclass.name}`} />
                  )}
                  {isMulticlass && multiclassClassCards.length > 0 && (
                    <ListItem title="Свойства класса" subtitle={multiclassClassCards.map((card) => card.name).join(' — ')} />
                  )}
                  {(multiclassFoundationCards.length > 0 || subclassUpgradeCards.length > 0) && (
                    <ListItem title="Карта подкласса" subtitle={[...multiclassFoundationCards, ...subclassUpgradeCards].map((card) => card.name).join(' — ')} />
                  )}
                </div>
                <TextAreaField label="Заметка (необязательно)" value={notes} rows={3} onInput={(event) => setNotes(event.currentTarget.value)} />
              </section>
            )}
          </div>

          {applyIssues.length > 0 && (
            <Notice tone="error" role="alert">
              {[...new Set(applyIssues)].join(' ')}
            </Notice>
          )}
          {step === 'review' && validation?.strictlyValid && <Notice tone="success">Всё готово к повышению.</Notice>}

          <div className="cinematic-builder-actions" role="toolbar" aria-label="Действия повышения уровня">
            <Button disabled={currentStepIndex === 0} onClick={goPrevious}>Назад</Button>
            <div className="button-row">
              {step !== 'review' && <Button variant="primary" onClick={goNext}>Дальше</Button>}
              {step === 'review' && <Button variant="primary" disabled={!canApply} onClick={applyLevelUp}>Применить повышение</Button>}
            </div>
          </div>
        </div>
    </Dialog>
  );
}

type ManagedCharacterRuleKind = 'handSize' | 'levelUpChoices' | 'levelUpDomainCards';

function updateCharacterRuleTotal(
  character: Character,
  kind: ManagedCharacterRuleKind,
  requestedTotal: number,
  baseTotal: number
): void {
  const managedId = `manual:${kind}`;
  const unmanaged = character.ruleModifiers.filter((modifier) => modifier.id !== managedId);
  const existingAdjustment = unmanaged.reduce((total, modifier) => (
    modifier.kind === kind ? total + modifier.amount : total
  ), 0);
  const safeTotal = Number.isFinite(requestedTotal) ? Math.max(0, Math.trunc(requestedTotal)) : baseTotal + existingAdjustment;
  const amount = safeTotal - baseTotal - existingAdjustment;
  const labels: Record<ManagedCharacterRuleKind, string> = {
    handSize: 'Ручной лимит Руки',
    levelUpChoices: 'Ручное число выборов повышения',
    levelUpDomainCards: 'Ручное число карт повышения'
  };
  const next: CharacterRuleModifier[] = amount === 0
    ? unmanaged
    : [...unmanaged, { id: managedId, kind, source: 'manual', label: labels[kind], amount }];
  characterService.updateRuleModifiers(character.id, next);
}

function PortraitPicker({ character, allowWorldAssets }: { character: Character; allowWorldAssets: boolean }) {
  const handlePortraitChange = async (file: File) => {
    const portraitUrl = await p2pSessionService.savePortraitFile(file, character.id);
    characterService.updateIdentity(character.id, { portraitUrl });
  };

  return (
    <ImageFilePicker
      className="character-portrait-picker"
      label="Портрет"
      hideLabel
      imageUrl={character.portraitUrl}
      onFileSelect={handlePortraitChange}
      selectedAssetId={assetIdFromReference(character.portraitUrl) ?? undefined}
      onAssetSelect={allowWorldAssets ? (asset) => characterService.updateIdentity(character.id, { portraitUrl: worldAssetImageSource(asset) }) : undefined}
      onClear={() => characterService.updateIdentity(character.id, { portraitUrl: '' })}
    />
  );
}

function domainCardPickerItem(item: GenericLibraryItem): RichChoicePickerItem {
  const card = domainCardFromLibrary(item, true);
  return {
    id: item.id,
    title: item.name,
    subtitle: `${DOMAIN_LABELS[card.domain] ?? card.domain} — уровень ${card.level}`,
    description: cleanRulesText(card.text || item.body),
    imageUrl: item.imageUrl
  };
}

function armorLabel(name: string): string {
  const labels: Record<string, string> = {
    'Leather Armor': 'Кожаная броня',
    'Chainmail Armor': 'Кольчуга',
    'Plate Armor': 'Латная броня'
  };
  return labels[name] ?? name;
}
