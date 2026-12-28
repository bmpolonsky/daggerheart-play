/** @jsxImportSource preact */
import { useMemo, useState } from "preact/hooks";
import type { DifficultyMode, EncounterSummary } from "@combat/lib/mechanics";
import { calculateAdversaryCost } from "@combat/lib/mechanics";
import type { EncounterBattleEntry } from "@combat/stores/encounter";
import {
  IconClose,
  IconMinus,
  IconPlus,
  IconRefresh,
  IconSettings,
  IconUsers,
} from "@combat/components/icons";
import { Button } from "../../../../ui/components/common/Button";
import { Checkbox } from "../../../../ui/components/common/Checkbox";
import { ConfirmDialog } from "../../../../ui/components/common/ConfirmDialog";
import { IconButton } from "../../../../ui/components/common/IconButton";
import { SegmentedControl } from "../../../../ui/components/common/SegmentedControl";
import { Surface } from "../../../../ui/components/common/Surface";

interface EncounterPanelProps {
  onClose: () => void;
  entries: EncounterBattleEntry[];
  summary: EncounterSummary;
  playerCount: number;
  difficultyMode: DifficultyMode;
  isDamageBoosted: boolean;
  isLowerTierUsed: boolean;
  onOpenDetails: (id: number) => void;
  onUpdateCount: (id: number, delta: number) => void;
  onAdjustHp: (id: number, unitId: string, delta: number) => void;
  onAdjustStress: (id: number, unitId: string, delta: number) => void;
  onClear: () => void;
  onSetPlayerCount: (count: number) => void;
  onSetDifficultyMode: (mode: DifficultyMode) => void;
  onToggleDamageBoosted: () => void;
  onToggleLowerTierUsed: () => void;
}

function getDifficultyColor(tone: EncounterSummary["difficulty"]["tone"]) {
  if (tone === "quiet") return "text-gray-400";
  if (tone === "good") return "text-green-400";
  if (tone === "balanced") return "text-dagger-gold";
  if (tone === "warning") return "text-orange-500";
  if (tone === "danger") return "text-red-500";
  return "text-purple-500";
}

function progressWidth(finalBudget: number, totalCost: number) {
  return `${Math.min(100, (totalCost / Math.max(1, finalBudget)) * 100)}%`;
}

interface TrackProps {
  label: string;
  labelClassName?: string;
  value: number;
  max: number;
  onDecrease: () => void;
  onIncrease: () => void;
}

function Track({
  label,
  labelClassName,
  value,
  max,
  onDecrease,
  onIncrease,
}: TrackProps) {
  return (
    <div className="flex items-center gap-2">
      <span className={`text-xs font-semibold ${labelClassName ?? "text-slate-400"}`}>
        {label}
      </span>
      <div className="ml-auto flex items-center gap-1">
        <IconButton
          type="button"
          onClick={onDecrease}
          size="sm"
          title={`Уменьшить ${label.toLowerCase()}`}
          aria-label={`Уменьшить ${label.toLowerCase()}`}
        >
          <IconMinus size={14} />
        </IconButton>
        <span className="w-10 text-center font-mono text-xs text-white">
          {value}/{max}
        </span>
        <IconButton
          type="button"
          onClick={onIncrease}
          size="sm"
          title={`Увеличить ${label.toLowerCase()}`}
          aria-label={`Увеличить ${label.toLowerCase()}`}
        >
          <IconPlus size={14} />
        </IconButton>
      </div>
    </div>
  );
}

export function EncounterPanel({
  entries,
  summary,
  playerCount,
  difficultyMode,
  isDamageBoosted,
  isLowerTierUsed,
  onOpenDetails,
  onUpdateCount,
  onAdjustHp,
  onClose, onAdjustStress,
  onClear,
  onSetPlayerCount,
  onSetDifficultyMode,
  onToggleDamageBoosted,
  onToggleLowerTierUsed,
}: EncounterPanelProps) {
  const [showModifiers, setShowModifiers] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const totalEntries = entries.reduce((sum, entry) => sum + entry.count, 0);

  const autoModifiers = useMemo(
    () => ({
      multipleSolos: summary.modifiers.some(
        (modifier) => modifier.id === "multiple-solos" && modifier.active
      ),
      noHeavies: summary.modifiers.some(
        (modifier) => modifier.id === "no-heavies" && modifier.active
      ),
    }),
    [summary.modifiers]
  );

  return (
    <div className="combat-encounter-panel flex h-full w-full flex-col bg-dagger-panel">
      <div className="combat-encounter-panel__header flex shrink-0 items-center justify-between gap-3 border-b border-slate-700 bg-slate-900 p-4 shadow-xs">
        <div className="combat-encounter-panel__title min-w-0 flex-1">
          <span className="combat-encounter-panel__heading">
            Исходный состав
          </span>
          <span className="block truncate text-xs text-slate-500">
            В бою {totalEntries}
          </span>
        </div>
        <div className="combat-encounter-panel__header-actions flex items-center gap-2">
          <IconButton
            type="button"
            onClick={() => setShowModifiers(!showModifiers)}
            variant="ghost"
            size="sm"
            title="Настройки боя"
            aria-label="Настройки боя"
            aria-pressed={showModifiers}
          >
            <IconSettings size={18} />
          </IconButton>
          <IconButton className="builder-dismiss" aria-label="Закрыть состав боя" onClick={onClose}><IconClose size={18} /></IconButton>
          {entries.length > 0 && (
            <IconButton
              type="button"
              onClick={() => setClearOpen(true)}
              variant="danger"
              size="sm"
              title="Очистить бой"
              aria-label="Очистить бой"
            >
              <IconRefresh size={18} />
            </IconButton>
          )}
        </div>
      </div>

      {clearOpen && (
        <ConfirmDialog
          title="Очистить бой?"
          body="Все добавленные противники и отмеченные ресурсы будут удалены из текущего боя. Это действие нельзя отменить."
          confirmLabel="Очистить"
          onCancel={() => setClearOpen(false)}
          onConfirm={() => {
            setClearOpen(false);
            onClear();
          }}
        />
      )}

      {showModifiers && (
        <div className="combat-encounter-panel__settings animate-in slide-in-from-top-2 space-y-4 border-b border-slate-700 bg-slate-800/50 p-4 duration-200">
          <div className="combat-encounter-panel__settings-group">
            <span className="mb-2 block text-xs font-bold uppercase tracking-wider text-slate-500">
              Настройка сложности
            </span>
            <SegmentedControl<DifficultyMode>
              className="combat-difficulty-tabs"
              layout="equal"
              label="Настройка сложности"
              value={difficultyMode}
              onChange={onSetDifficultyMode}
              options={[
                { value: "easy", label: "Легкий (-1)" },
                { value: "standard", label: "Норма" },
                { value: "hard", label: "Сложный (+2)" },
              ]}
            />
          </div>

          <div className="combat-encounter-panel__settings-group">
            <span className="mb-2 block text-xs font-bold uppercase tracking-wider text-slate-500">
              Ручные модификаторы
            </span>
            <div className="space-y-2">
              <Checkbox
                className="combat-modifier-checkbox"
                checked={isDamageBoosted}
                onChange={onToggleDamageBoosted}
                label="Усиленный урон (+1d4 или +2)"
                meta={<span className="font-mono text-xs text-red-400">-2 ОБ</span>}
              />
              <Checkbox
                className="combat-modifier-checkbox"
                checked={isLowerTierUsed}
                onChange={onToggleLowerTierUsed}
                label="Враги низкого ранга"
                meta={<span className="font-mono text-xs text-green-400">+1 ОБ</span>}
              />
            </div>
          </div>

          <div className="combat-encounter-panel__settings-group">
            <span className="mb-2 block text-xs font-bold uppercase tracking-wider text-slate-500">
              Авто-модификаторы
            </span>
            <div className="space-y-2">
              <div
                className={`flex items-center justify-between text-sm ${
                  autoModifiers.multipleSolos ? "text-dagger-gold" : "text-slate-600"
                }`}
              >
                <span>2+ Одиночки (Solo)</span>
                <span className="font-mono text-xs">-2 ОБ</span>
              </div>
              <div
                className={`flex items-center justify-between text-sm ${
                  autoModifiers.noHeavies ? "text-dagger-gold" : "text-slate-600"
                }`}
              >
                <span>Нет тяжелых типов</span>
                <span className="font-mono text-xs">+1 ОБ</span>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="combat-encounter-panel__entries custom-scrollbar grow space-y-3 overflow-y-auto p-4">
        {entries.length === 0 ? (
          <div className="combat-encounter-panel__empty mx-2 rounded-lg border-2 border-dashed border-slate-800 py-12 text-center italic text-slate-600">
            <p>Противники не выбраны.</p>
            <p className="mt-2 text-xs text-slate-700">
              Нажмите "Добавить в бой" на карточках.
            </p>
          </div>
        ) : (
          entries.map((entry) => {
            const cost = calculateAdversaryCost(entry.adversary.roleId);
            return (
              <Surface
                key={entry.adversary.id}
                tone="subtle"
                padding="none"
                className="combat-encounter-entry"
              >
                <div className="combat-encounter-entry__header flex items-center gap-2">
                  <Button
                    type="button"
                    onClick={() => onOpenDetails(entry.adversary.id)}
                    size="iconSm"
                    variant="secondary"
                    title="Посмотреть свойства"
                    aria-label="Посмотреть свойства"
                    className="combat-encounter-entry__cost shrink-0"
                  >
                    {cost}
                  </Button>

                  <div className="combat-encounter-entry__identity min-w-0 grow">
                    <Button
                      type="button"
                      variant="ghost"
                      size="md"
                      fullWidth
                      className="combat-encounter-entry__name"
                      onClick={() => onOpenDetails(entry.adversary.id)}
                    >
                      <span className="min-w-0">{entry.adversary.name}</span>
                    </Button>
                    <div className="truncate text-xs capitalize text-slate-500">
                      {entry.adversary.roleName}
                      {entry.count > 1 ? `, количество: ${entry.count}` : ""}
                    </div>
                  </div>

                  <div role="group" aria-label={entry.adversary.name} className="combat-encounter-entry__count flex shrink-0 items-center gap-1">
                    <IconButton
                      type="button"
                      onClick={() => onUpdateCount(entry.adversary.id, -1)}
                      size="action"
                      title="Уменьшить / Удалить"
                      aria-label="Уменьшить / Удалить"
                    >
                      <IconMinus size={14} />
                    </IconButton>
                    <span className="w-5 select-none text-center text-sm font-mono text-white">
                      {entry.count}
                    </span>
                    <IconButton
                      type="button"
                      onClick={() => onUpdateCount(entry.adversary.id, 1)}
                      size="action"
                      title="Увеличить"
                      aria-label="Увеличить"
                    >
                      <IconPlus size={14} />
                    </IconButton>
                  </div>
                </div>

                <div className="combat-encounter-entry__tracks mt-2 space-y-1.5">
                  {entry.instances.map((instance) => (
                    <div key={instance.id} className="combat-entry-tracks grid gap-2">
                        <Track
                          label="Раны"
                          labelClassName="text-red-300"
                          value={instance.currentHp}
                          max={entry.adversary.hp}
                          onDecrease={() => onAdjustHp(entry.adversary.id, instance.id, -1)}
                          onIncrease={() => onAdjustHp(entry.adversary.id, instance.id, 1)}
                        />
                        <Track
                          label="Стресс"
                          labelClassName="text-yellow-300"
                          value={instance.currentStress}
                          max={entry.adversary.stress}
                          onDecrease={() =>
                            onAdjustStress(entry.adversary.id, instance.id, -1)
                          }
                          onIncrease={() => onAdjustStress(entry.adversary.id, instance.id, 1)}
                        />
                    </div>
                  ))}
                </div>

              </Surface>
            );
          })
        )}
      </div>

      <div className="combat-encounter-panel__footer relative z-10 shrink-0 border-t border-dagger-gold/20 bg-slate-900 p-6 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.3)]">
        <div className="combat-encounter-panel__party flex items-center justify-between">
          <div className="flex items-center gap-2 text-slate-300">
            <IconUsers size={18} />
            <span className="text-sm font-medium">Героев</span>
          </div>
          <div className="flex items-center gap-2">
            <IconButton
              type="button"
              onClick={() => onSetPlayerCount(Math.max(1, playerCount - 1))}
              size="action"
              aria-label="Уменьшить размер группы"
            >
              <IconMinus size={16} />
            </IconButton>
            <span className="w-6 select-none text-center text-lg font-bold text-white">
              {playerCount}
            </span>
            <IconButton
              type="button"
              onClick={() => onSetPlayerCount(playerCount + 1)}
              size="action"
              aria-label="Увеличить размер группы"
            >
              <IconPlus size={16} />
            </IconButton>
          </div>
        </div>

        {summary.totalModifiers !== 0 && (
          <div className="flex justify-between text-sm text-slate-500">
            <span>База {summary.baseBudget} ОБ</span>
            <span className={summary.totalModifiers > 0 ? "text-green-500" : "text-red-500"}>
              {summary.totalModifiers > 0 ? "+" : ""}
              {summary.totalModifiers} ОБ
            </span>
          </div>
        )}

        <div className="combat-encounter-panel__budget" aria-label="Очки боя">
          <div className="flex flex-wrap items-center justify-between gap-2" role="status" aria-atomic="true">
            <strong>{summary.totalCost} / {summary.finalBudget} ОБ</strong>
            <span className={getDifficultyColor(summary.difficulty.tone)}>{summary.difficulty.label}</span>
          </div>
          <div className="combat-budget-track" aria-hidden="true">
            <div
              data-over={summary.totalCost > summary.finalBudget}
              style={{ width: progressWidth(summary.finalBudget, summary.totalCost) }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
