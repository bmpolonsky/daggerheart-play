/** @jsxImportSource preact */
import { SlidersHorizontal, ExternalLink, Minus, Plus, Shield, Trash2, Users } from 'lucide-react';
import { useMemo, useState } from 'preact/hooks';
import type { Adversary } from '@combat/lib/api';
import { buildEncounterSummary, calculateAdversaryCost, type DifficultyMode } from '@combat/lib/mechanics';
import { adversariesService } from '@combat/services/adversariesService';
import { encounterService } from '@combat/services/encounterService';
import type { EncounterBattleEntry } from '@combat/stores/encounter';
import { useStream } from '../../../../core/hooks/useStream';
import {
  AssetImage,
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Notice,
  SearchField,
  SegmentedControl,
  ViewModeSwitch,
  SelectControl,
  Surface
} from '../../../components/common';
import { LibraryDetailPanel } from '../library/LibraryDetailPanel';
import type { LibraryEntry } from '../library/libraryDetailTypes';
import { openWorkspaceInNewTab } from '../helpers';

const difficultyOptions: Array<{ value: DifficultyMode; label: string }> = [
  { value: 'easy', label: 'Легко' },
  { value: 'standard', label: 'Норма' },
  { value: 'hard', label: 'Сложно' }
];

function sourceLabel(adversary: Adversary) {
  if (adversary.isCustom) return 'Свой';
  if (adversary.sourceSlugs.includes('hope-and-fear')) return 'Hope & Fear';
  if (adversary.sourceSlugs.includes('playtest-the-void')) return 'The Void';
  return 'Основная книга';
}

export function SharedToolsCombatTab() {
  adversariesService.ensureLoaded();
  encounterService.ensureHydrated();

  const adversariesState = useStream(adversariesService.adversaries$);
  const encounter = useStream(encounterService.encounter$);
  const [selectedAdversaryId, setSelectedAdversaryId] = useState<number | null>(null);
  const [compact, setCompact] = useState(true);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [showParty, setShowParty] = useState(false);
  const [detailMessage, setDetailMessage] = useState('');
  const [clearEncounterOpen, setClearEncounterOpen] = useState(false);
  const { filteredItems, roleOptions } = adversariesService.buildBrowserView();
  const tierOptions = useMemo(
    () => Array.from(new Set(adversariesState.items.map((item) => item.tier))).sort((left, right) => left - right),
    [adversariesState.items]
  );
  const summary = buildEncounterSummary(encounter.entries, {
    playerCount: encounter.playerCount,
    difficultyMode: encounter.difficultyMode,
    isDamageBoosted: encounter.isDamageBoosted,
    isLowerTierUsed: encounter.isLowerTierUsed
  });
  const budgetPercent = summary.finalBudget > 0
    ? Math.min(100, Math.round((summary.totalCost / summary.finalBudget) * 100))
    : 0;
  const activeModifiers = summary.modifiers.filter((modifier) => modifier.active);
  const selectedAdversary = adversariesState.items.find((item) => item.id === selectedAdversaryId) ?? null;
  const selectedEntry = selectedAdversary ? combatAdversaryEntry(selectedAdversary) : null;

  return (
    <section className="player-tools-section player-tools-section--embedded-combat" aria-label="Бой">
      <div className="player-combat-workspace-actions">
        <h2>Бой</h2>
        <ViewModeSwitch label="Вид противников" compact={compact} onChange={setCompact} />
        <Button
          variant="secondary"
          size="action"
          iconBefore={<ExternalLink size={17} aria-hidden="true" />}
          onClick={() => openWorkspaceInNewTab('combat')}
        >
          Развернуть бой
        </Button>
      </div>
      <div className="combat-summary">
        <span role="status" aria-live="polite">
          <strong>{summary.totalCost} / {summary.finalBudget} ОБ</strong>
          {summary.totalCost > summary.finalBudget ? `Перерасход ${summary.totalCost - summary.finalBudget} ОБ` : summary.difficulty.label}
        </span>
        <div className="player-combat-budget__bar" data-over={summary.totalCost > summary.finalBudget} aria-hidden="true"><span style={{ width: `${budgetPercent}%` }} /></div>
        <Button size="action" aria-pressed={showParty} onClick={() => setShowParty(!showParty)}>
          {showParty ? 'К подбору' : 'Состав боя'}{!showParty && <span aria-hidden="true">{encounter.entries.reduce((sum, item) => sum + item.count, 0)}</span>}
        </Button>
      </div>
      <div className={`player-combat-layout ${showParty ? 'combat-party' : ''} ${compact ? 'combat-compact' : ''} ${selectedEntry ? 'player-combat-layout--with-detail' : ''}`}>
        <Surface tone="subtle" className="player-combat-catalog" padding="none">
          <header className="player-combat-panel-header">
            <div>
              <span>Противники</span>
            </div>
            {adversariesState.isLoading && <Badge tone="blue">Загрузка</Badge>}
          </header>

          <div className={`player-combat-filters ${filtersOpen ? 'is-open' : ''}`}>
            <SearchField
              size="sm"
              placeholder="Поиск противников"
              value={adversariesState.searchTerm}
              aria-label="Поиск противников"
              onInput={(event) => adversariesService.setSearchTerm(event.currentTarget.value)}
            />
            <Button className="battle-filters-toggle" size="action" iconBefore={<SlidersHorizontal size={17} aria-hidden="true" />} aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen(!filtersOpen)}>Фильтры{adversariesState.tierFilter !== 'all' || adversariesState.roleFilter !== 'all' ? ' ✓' : ''}</Button>
            <SelectControl
              value={String(adversariesState.tierFilter)}
              aria-label="Фильтр ранга"
              onChange={(event) => {
                const value = event.currentTarget.value;
                adversariesService.setTierFilter(value === 'all' ? 'all' : Number(value));
              }}
            >
              <option value="all">Любой ранг</option>
              {tierOptions.map((tier) => <option key={tier} value={tier}>Ранг {tier}</option>)}
            </SelectControl>
            <SelectControl
              value={adversariesState.roleFilter}
              aria-label="Фильтр роли"
              onChange={(event) => adversariesService.setRoleFilter(event.currentTarget.value)}
            >
              <option value="all">Любая роль</option>
              {roleOptions.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
            </SelectControl>
          </div>

          {adversariesState.error && <Notice tone="error">{adversariesState.error}</Notice>}

          <div className="player-combat-cards" aria-label="Список противников">
            {filteredItems.map((adversary) => (
              <AdversaryChoice
                key={adversary.id}
                adversary={adversary}
                selected={selectedAdversaryId === adversary.id}
                onSelect={() => {
                  setSelectedAdversaryId(adversary.id);
                  setDetailMessage('');
                }}
              />
            ))}
            {filteredItems.length === 0 && !adversariesState.isLoading && (
              <EmptyState
                tone="subtle"
                size="sm"
                icon={<Shield size={18} />}
                title="Ничего не найдено"
                body="Попробуйте другой поиск, ранг или роль."
              />
            )}
          </div>
        </Surface>

        {selectedEntry && (
          <div className="player-combat-detail">
            <LibraryDetailPanel
              actionMessage={detailMessage}
              entry={selectedEntry}
              onAction={setDetailMessage}
              onClose={() => {
                setSelectedAdversaryId(null);
                setDetailMessage('');
              }}
            />
          </div>
        )}

        <Surface tone="subtle" className="player-combat-encounter" padding="none">
          <header className="player-combat-panel-header player-combat-panel-header--encounter">
            <div>
              <span>Исходный состав</span>
            </div>
            <Button
              variant="ghost"
              size="sm"
              iconBefore={<Trash2 size={16} />}
              disabled={encounter.entries.length === 0}
              onClick={() => setClearEncounterOpen(true)}
            >
              Очистить
            </Button>
          </header>

          <div className="player-combat-budget" aria-label="Бюджет исходного состава, включая побеждённых">
            <div className="player-combat-budget__top" role="status" aria-atomic="true">
              <span className={`player-combat-difficulty player-combat-difficulty--${summary.difficulty.tone}`}>
                {summary.difficulty.label}
              </span>
              <strong>{summary.totalCost} / {summary.finalBudget} ОБ</strong>

            </div>
            <div className="player-combat-budget__bar" data-over={summary.totalCost > summary.finalBudget} aria-hidden="true">
              <span style={{ width: `${budgetPercent}%` }} />
            </div>
          </div>
          <div className="player-combat-settings">
            <div className="player-combat-setting-row">
              <span title="Героев для расчёта бюджета">Героев</span>
              <div className="player-combat-stepper" role="group" aria-label="Количество героев">
                <IconButton
                  size="action"
                  aria-label="Уменьшить количество героев"
                  onClick={() => encounterService.setPlayerCount(encounter.playerCount - 1)}
                >
                  <Minus size={18} aria-hidden="true" />
                </IconButton>
                <strong>{encounter.playerCount}</strong>
                <IconButton
                  size="action"
                  aria-label="Увеличить количество героев"
                  onClick={() => encounterService.setPlayerCount(encounter.playerCount + 1)}
                >
                  <Plus size={18} aria-hidden="true" />
                </IconButton>
              </div>
            </div>
            <SegmentedControl
              label="Сложность сцены"
              layout="equal"
              tone="gold"
              value={encounter.difficultyMode}
              options={difficultyOptions}
              onChange={(value) => encounterService.setDifficultyMode(value)}
            />
            <details className="battle-modifiers">
              <summary>Модификаторы <strong>{summary.totalModifiers >= 0 ? '+' : ''}{summary.totalModifiers} ОБ</strong></summary>
            <div className="player-combat-modifiers">
              <Checkbox
                size="sm"
                layout="row"
                label="Усиленный урон (+1d4 или +2)"
                meta="-2 ОБ"
                checked={encounter.isDamageBoosted}
                onChange={() => encounterService.toggleDamageBoosted()}
              />
              <Checkbox
                size="sm"
                layout="row"
                label="Враги ниже ранга"
                meta="+1 ОБ"
                checked={encounter.isLowerTierUsed}
                onChange={() => encounterService.toggleLowerTierUsed()}
              />
            </div>
            <div className="player-combat-budget__modifiers">
              {activeModifiers.map((modifier) => (
                <Badge key={modifier.id} tone={modifier.value < 0 ? 'danger' : 'success'}>
                  {modifier.value >= 0 ? '+' : ''}{modifier.value} {modifier.label}
                </Badge>
              ))}
            </div>
            </details>
          </div>

          <div className="player-combat-entries" aria-label="Состав боя">
            {encounter.entries.map((entry) => <EncounterEntryCard key={entry.adversary.id} entry={entry} />)}
            {encounter.entries.length === 0 && (
              <EmptyState
                tone="subtle"
                size="sm"
                icon={<Users size={18} />}
                title="Состав пуст"
                body="Добавьте противников кнопками плюс в каталоге."
              />
            )}
          </div>
        </Surface>
      </div>
      {clearEncounterOpen && (
        <ConfirmDialog
          title="Очистить состав боя?"
          body="Все противники будут удалены из подготовленного состава. Это действие нельзя отменить."
          confirmLabel="Очистить"
          onCancel={() => setClearEncounterOpen(false)}
          onConfirm={() => {
            setClearEncounterOpen(false);
            encounterService.clear();
          }}
        />
      )}
    </section>
  );
}

function AdversaryChoice({ adversary, selected, onSelect }: { adversary: Adversary; selected: boolean; onSelect: () => void }) {
  const cost = calculateAdversaryCost(adversary.roleId);

  return (
    <article className={`player-combat-card ${selected ? 'dh-is-selected' : ''}`}>
      <Button
        className="player-combat-card__open"
        variant="ghost"
        aria-pressed={selected}
        aria-label={`Открыть описание: ${adversary.name}`}
        onClick={onSelect}
      >
        <div className="player-combat-card__media" aria-hidden="true">
          {adversary.image ? <AssetImage src={adversary.image} alt="" /> : <Shield size={28} />}
        </div>
        <div className="player-combat-card__body">
          <div className="player-combat-card__meta">
            <Badge tone={adversary.isCustom ? 'blue' : 'neutral'}>{sourceLabel(adversary)}</Badge>
            <span>{cost} ОБ</span>
          </div>
          <h3>{adversary.name}</h3>
          <p>{adversary.summary || 'Описание пока не заполнено.'}</p>
          <div className="player-combat-card__tags">
            <span>Ранг {adversary.tier} / {adversary.roleName}</span>
          </div>
        </div>
      </Button>
      <IconButton
        className="player-combat-card__add"
        size="action"
        aria-label={`Добавить ${adversary.name}`}
        title="Добавить в бой"
        onClick={() => encounterService.addAdversary(adversary)}
      >
        <Plus size={18} aria-hidden="true" />
      </IconButton>
    </article>
  );
}

function combatAdversaryEntry(adversary: Adversary): LibraryEntry {
  const attackBonus = Number(adversary.attackBonus);
  const signedAttack = Number.isFinite(attackBonus) && attackBonus >= 0 ? `+${adversary.attackBonus}` : adversary.attackBonus;
  const damage = adversary.damageDieCount > 0 && adversary.damageDieSize > 0
    ? `${adversary.damageDieCount}d${adversary.damageDieSize}${adversary.damageBonus > 0 ? `+${adversary.damageBonus}` : adversary.damageBonus < 0 ? adversary.damageBonus : ''}`
    : '—';
  const sections = [
    { title: 'Кратко', body: adversary.summary },
    {
      title: 'Боевые параметры',
      body: [
        `Тип: ${adversary.roleName}`,
        `Сложность: ${adversary.difficulty}`,
        `Раны: ${adversary.hp}`,
        `Стресс: ${adversary.stress}`,
        `Пороги: ${adversary.damageThresholds?.join(' / ') || '—'}`,
        `Бонус атаки: ${signedAttack}`,
        `Атака: ${adversary.weaponName || '—'}`,
        `Урон: ${damage} ${adversary.damageType}`,
        `Дистанция: ${adversary.attackRange || '—'}`
      ].join('\n')
    },
    { title: 'Мотивы и тактика', body: adversary.motives },
    { title: 'Опыт', body: adversary.experiences },
    { title: 'Описание', body: adversary.mainBody },
    {
      title: 'Особенности',
      body: adversary.features.map((feature) => `### ${feature.name}\n${feature.text}`).join('\n\n')
    }
  ].filter((section) => section.body.trim().length > 0);

  return {
    id: `combat-adversary-${adversary.id}`,
    title: adversary.name,
    kicker: `Ранг ${adversary.tier} / ${adversary.roleName}`,
    preview: adversary.summary,
    imageUrl: adversary.image,
    stats: [
      `Сложность ${adversary.difficulty}`,
      `Раны ${adversary.hp}`,
      `Стресс ${adversary.stress}`,
      `Атака ${signedAttack}`,
      `${adversary.weaponName || 'Урон'}: ${damage}`
    ],
    sections,
    actions: [{
      label: 'Добавить в бой',
      onClick: () => {
        encounterService.addAdversary(adversary);
        return `${adversary.name} добавлен в состав боя`;
      }
    }]
  };
}

function EncounterEntryCard({ entry }: { entry: EncounterBattleEntry }) {
  const adversary = entry.adversary;
  const cost = calculateAdversaryCost(adversary.roleId);

  return (
    <article className="player-combat-entry">
      <header>
        <div className="player-combat-entry__title">
          <strong>{adversary.name}</strong>
          <span>{cost} ОБ / Ранг {adversary.tier} / {adversary.roleName}</span>
        </div>
        <div className="player-combat-stepper" role="group" aria-label={`Количество ${adversary.name}`}>
          <IconButton
            size="action"
            aria-label={`Уменьшить количество ${adversary.name}`}
            onClick={() => encounterService.updateCount(adversary.id, -1)}
          >
            <Minus size={18} aria-hidden="true" />
          </IconButton>
          <strong>{entry.count}</strong>
          <IconButton
            size="action"
            aria-label={`Увеличить количество ${adversary.name}`}
            onClick={() => encounterService.updateCount(adversary.id, 1)}
          >
            <Plus size={18} aria-hidden="true" />
          </IconButton>
        </div>
      </header>
    </article>
  );
}
