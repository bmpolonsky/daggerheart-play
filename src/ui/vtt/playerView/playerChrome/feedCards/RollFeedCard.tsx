/** @jsxImportSource preact */
import type { ComponentChildren } from 'preact';
import { Eye, Info, LockKeyhole, Trophy } from 'lucide-react';
import { useState } from 'preact/hooks';
import { TRAIT_LABELS } from '../../../../../domain/rules/constants';
import type { TraitId } from '../../../../../domain/rules/types';
import { actionOutcomeLabel, formatKeptDiceValues } from '../../../../../domain/rules/rollPresentation';
import type { TableFeedDiceSummary, TableFeedItem } from '../../../../../domain/tabletop/feed';
import { Button } from '../../../../components/common/Button';
import { IconButton } from '../../../../components/common/IconButton';
import { compactDamageTypeLabel } from '../../helpers';
import type { TableViewRole } from '../../types';
import { DiceIcon } from './DiceIcon';

export function RollFeedCard({
  item,
  waitingForResult,
  role,
  onRevealToPublic
}: {
  item: TableFeedItem;
  waitingForResult: boolean;
  role: TableViewRole;
  onRevealToPublic: (item: TableFeedItem) => void;
}) {
  const roll = item.roll;
  const [detailsOpen, setDetailsOpen] = useState(false);
  const canReveal = role === 'gm' && item.publication === 'private' && !waitingForResult;
  const rollDetails = roll ? rollDetailRows(roll) : [];
  const actorName = roll?.actorName || item.authorName || 'Игра';
  const header = roll?.rollType === 'action' || roll?.rollType === 'damage' ? undefined
    : roll?.rollType === 'reaction' ? 'Реакция'
    : item.kicker === actorName ? 'Бросок костей' : item.kicker;
  return (
    <>
      <FeedActorHeader item={item} name={actorName} label={header} className="feed-roll-author">
        {canReveal && (
          <Button
            className="feed-card-action"
            variant="ghost"
            size="xs"
            type="button"
            aria-label={`Показать всем бросок ${item.title}`}
            title="Показать всем"
            onClick={() => onRevealToPublic(item)}
            iconBefore={<Eye size={13} aria-hidden="true" />}
          >
            Всем
          </Button>
        )}
      </FeedActorHeader>
      <div className="feed-roll-card">
        {waitingForResult ? <PendingDiceSummary /> : roll?.dice && <DiceSummary dice={roll.dice} />}
        {waitingForResult ? (
          <b className="feed-roll-total feed-roll-total--pending" aria-label="Итог появится после броска">
            <span className="feed-roll-total__value">...</span>
          </b>
        ) : (
          <div className="feed-roll-result">
            {typeof roll?.total === 'number' && <RollTotalBadge roll={roll} />}
            {rollDetails.length > 0 && <RollDetailsToggle open={detailsOpen} onToggle={() => setDetailsOpen(current => !current)} />}
          </div>
        )}
        {!waitingForResult && detailsOpen && rollDetails.length > 0 && <RollDetailsPanel rows={rollDetails} />}
      </div>
    </>
  );
}

export function FeedActorHeader({ item, name, label, className, children }: {
  item: TableFeedItem;
  name: string;
  label?: string;
  className?: string;
  children?: ComponentChildren;
}) {
  return (
    <div className={['feed-actor-header', className].filter(Boolean).join(' ')}>
      <div className="feed-actor-header__identity">
        <strong>{name}</strong>
        {item.playerName && <span className="feed-actor-header__player">{item.playerName}</span>}
      </div>
      {label && <span className="feed-actor-header__type">{label}</span>}
      {item.publication === 'private' && !item.ephemeral && (
        <span className="feed-actor-header__privacy"><LockKeyhole size={11} aria-hidden="true" />Приватно</span>
      )}
      {children}
    </div>
  );
}

export function FeedCardHeader({
  item,
  label,
  children
}: {
  item: TableFeedItem;
  label: string;
  children?: ComponentChildren;
}) {
  return (
    <span className="player-activity-event__kicker">
      <span>{label}</span>
      {item.publication === 'private' && !item.ephemeral && (
        <b>
          <LockKeyhole size={10} />
          Приватно
        </b>
      )}
      {children}
    </span>
  );
}

function RollDetailsToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return <IconButton
    className="feed-roll-details-toggle" variant={open ? 'primary' : 'ghost'} size="xs" type="button"
    aria-expanded={open} aria-label="Подробности броска" title="Подробности броска" onClick={onToggle}>
    <Info size={13} aria-hidden="true" />
  </IconButton>;
}

function RollDetailsPanel({ rows }: { rows: Array<{ label: string; value: string }> }) {
  return <dl className="feed-roll-details-panel">
    {rows.map(row => <div key={row.label}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}
  </dl>;
}

function PendingDiceSummary() {
  return (
    <div className="feed-dice-row feed-dice-row--pending" aria-label="Ожидание броска костей">
      <span className="feed-roll-pending-dice">В процессе...</span>
    </div>
  );
}

function DiceSummary({ dice }: { dice: TableFeedDiceSummary }) {
  if (dice.kind === 'duality') {
    const staticModifierTotal = dualityStaticModifierTotal(dice);
    return (
      <div className="feed-dice-row" role="group" aria-label="Кости Надежды и Страха">
        <DieChip tone="hope" iconKind="hope-d12" iconLabel="Надежда" label="Надежда" value={dice.hope.value} />
        <DieChip tone="fear" iconKind="fear-d12" iconLabel="Страх" label="Страх" value={dice.fear.value} />
        {dice.keptExtraDie !== 0 && (
          <DieChip tone="neutral" iconKind={`${dice.keptExtraDie > 0 ? 'adv' : 'dis'}-d6`} iconLabel={dice.keptExtraDie > 0 ? 'Преимущество' : 'Помеха'} label={dice.keptExtraDie > 0 ? 'Преимущество' : 'Помеха'} value={Math.abs(dice.keptExtraDie)} sign={dice.keptExtraDie > 0 ? '+' : '-'} />
        )}
        {dice.extraDiceTerms?.flatMap((term, termIndex) => term.rolls.map((value, rollIndex) => (
          <DieChip key={`extra-${termIndex}-${rollIndex}`} tone="neutral" iconKind={`d${term.sides}`} iconLabel={`Дополнительный d${term.sides}`} label={`Дополнительный d${term.sides}`} value={value} sign={term.sign < 0 ? '-' : undefined} />
        )))}
        {staticModifierTotal !== 0 && <ModifierChip label="Модификатор" value={staticModifierTotal} />}
      </div>
    );
  }
  return (
    <div className="feed-formula-dice" role="group" aria-label={`Формула ${dice.formula}`}>
      {formulaDiceChips(dice)}
    </div>
  );
}

function DieChip({
  tone,
  iconKind,
  iconLabel,
  label,
  value,
  sign
}: {
  tone: 'hope' | 'fear' | 'neutral';
  iconKind: string;
  iconLabel: string;
  label: string;
  value: number;
  sign?: string;
}) {
  return (
    <span className={`feed-die-chip feed-die-chip--${tone}`} title={label}>
      <DiceIcon kind={iconKind} label={iconLabel} mark={`${sign ?? ''}${value}`} />
    </span>
  );
}

function ModifierChip({ label, value }: { label: string; value: number }) {
  return <span className="feed-mod-chip" title={label}>{value > 0 ? '+' : ''}{value}</span>;
}

function RollTotalBadge({ roll }: { roll: NonNullable<TableFeedItem['roll']> }) {
  const presentation = rollTotalPresentation(roll);
  return (
    <b className={`feed-roll-total feed-roll-total--${rollTotalTone(roll)}`} aria-label={`Итог ${presentation.accessibleLabel}`} title={presentation.accessibleLabel}>
      <span className="feed-roll-total__value">{presentation.value}</span>
      {roll.dice?.kind === 'duality' && roll.dice.isCritical && <Trophy size={13} aria-hidden="true" />}
      {presentation.caption && <span className="feed-roll-total__caption">{presentation.caption}</span>}
    </b>
  );
}

function formulaDiceChips(dice: Extract<TableFeedDiceSummary, { kind: 'formula' }>): ComponentChildren[] {
  let diceIndex = 0;
  let flatModifierTotal = 0;
  const chips = dice.terms.flatMap((term, termIndex) => {
    if (!('sides' in term)) {
      flatModifierTotal += term.sign * term.value;
      return [];
    }
    const sign = term.sign < 0 ? '-' : '';
    return term.rolls.map((value, rollIndex) => {
      const tone = dice.diceTones?.[diceIndex++] ?? 'neutral';
      const chipTone = tone === 'hope' || tone === 'fear' ? tone : 'neutral';
      return (
        <span className={`feed-die-chip feed-die-chip--${chipTone}`} title={`${sign}${term.count}d${term.sides}`} key={`dice-${termIndex}-${rollIndex}`}>
          <DiceIcon kind={formulaDieIconKind(tone, term.sides)} label={`d${term.sides}`} mark={`${sign}${value}`} />
        </span>
      );
    });
  });
  if (flatModifierTotal !== 0) {
    chips.push(<ModifierChip label="Модификатор" value={flatModifierTotal} key="flat-total" />);
  }
  if (dice.critical && dice.criticalBonus) {
    chips.push(<span className="feed-mod-chip" title="Критический бонус" key="critical-bonus">Крит {dice.criticalBonus > 0 ? '+' : ''}{dice.criticalBonus}</span>);
  }
  return chips;
}

function formulaDieIconKind(tone: string, sides: number): string {
  if (tone === 'hope') return `hope-d${sides}`;
  if (tone === 'fear') return `fear-d${sides}`;
  if (tone === 'advantage') return `adv-d${sides}`;
  if (tone === 'disadvantage') return `dis-d${sides}`;
  return `d${sides}`;
}

function rollDetailRows(roll: NonNullable<TableFeedItem['roll']>): Array<{ label: string; value: string }> {
  const rows: Array<{ label: string; value: string }> = [];
  const dice = roll.dice;
  const context = rollContextNote(roll.note);
  if (dice?.kind === 'duality') {
    const staticModifiers = dualityStaticModifiers(dice);
    rows.push({ label: 'Формула', value: dualityFormula(dice) });
    if (dice.advantageRolls.length > 1) rows.push({ label: 'Преимущество', value: formatKeptDiceValues(dice.advantageRolls, Math.max(0, dice.keptExtraDie)) });
    if (dice.disadvantageRolls.length > 1) rows.push({ label: 'Помеха', value: formatKeptDiceValues(dice.disadvantageRolls, Math.min(0, dice.keptExtraDie)) });
    if (staticModifiers.length > 0) rows.push({ label: 'Модификаторы', value: modifierSummary(staticModifiers) });
    if (dice.difficulty > 0) rows.push({ label: 'Сложность', value: String(dice.difficulty) });
    rows.push({ label: 'Бросок', value: roll.rollType === 'reaction' ? 'Реакция' : 'Действие' });
    const result = dualityOutcomeDescription(roll);
    if (result) rows.push({ label: 'Исход', value: result });
  } else if (dice?.kind === 'formula') {
    rows.push({ label: 'Бросок', value: roll.rollType === 'damage' ? 'Урон' : roll.kind });
    const baseFormula = formulaFromTerms(dice) || dice.formula;
    rows.push({ label: 'Формула', value: dice.critical && dice.criticalBonus ? `${baseFormula} ${formatSignedTerm(dice.criticalBonus)} (крит)` : baseFormula });
    for (const term of dice.terms) {
      if ('sides' in term && keepSuffixForTerm(term)) rows.push({ label: `${term.count}d${term.sides}`, value: formatKeptDiceValues(term.rolls, term.subtotal) });
    }
    if (dice.critical) rows.push({ label: 'Крит', value: dice.criticalBonus ? `+${dice.criticalBonus}` : 'да' });
    if (dice.damageType) rows.push({ label: 'Тип', value: compactDamageTypeLabel(dice.damageType) });
  }
  if (context) rows.push({ label: 'Источник', value: context });
  return rows;
}

function dualityFormula(dice: Extract<TableFeedDiceSummary, { kind: 'duality' }>): string {
  const parts = ['2d12'];
  dice.extraDiceTerms?.forEach((term) => parts.push(`${term.sign < 0 ? '-' : '+'} ${term.count}d${term.sides}`));
  if (dice.advantageRolls.length > 0) {
    parts.push(`+ ${dice.advantageRolls.length}d6kh1`);
  }
  if (dice.disadvantageRolls.length > 0) {
    parts.push(`- ${dice.disadvantageRolls.length}d6kh1`);
  }
  const flatModifier = dualityStaticModifierTotal(dice);
  if (flatModifier !== 0) parts.push(formatSignedTerm(flatModifier));
  return parts.join(' ');
}

function dualityStaticModifiers(dice: Extract<TableFeedDiceSummary, { kind: 'duality' }>): Array<{ label: string; value: number }> {
  return dice.modifiers.filter((modifier) => modifier.label !== 'Преимущество' && modifier.label !== 'Помеха' && modifier.label !== 'Дополнительные кости');
}

function dualityStaticModifierTotal(dice: Extract<TableFeedDiceSummary, { kind: 'duality' }>): number {
  return dualityStaticModifiers(dice).reduce((sum, modifier) => sum + modifier.value, 0);
}

function formulaFromTerms(dice: Extract<TableFeedDiceSummary, { kind: 'formula' }>): string {
  const parts = dice.terms.map((term, index) => {
    const sign = term.sign < 0 ? '-' : index === 0 ? '' : '+';
    if (!('sides' in term)) {
      return `${sign ? `${sign} ` : ''}${term.value}`;
    }
    const keepSuffix = keepSuffixForTerm(term);
    return `${sign ? `${sign} ` : ''}${term.count}d${term.sides}${keepSuffix}`;
  });
  return parts.join(' ').trim();
}

function keepSuffixForTerm(term: Extract<Extract<TableFeedDiceSummary, { kind: 'formula' }>['terms'][number], { sides: number }>): string {
  if (term.rolls.length <= 1) return '';
  const rolledTotal = term.rolls.reduce((sum, value) => sum + value, 0) * term.sign;
  if (term.subtotal === rolledTotal) return '';
  const kept = Math.abs(term.subtotal);
  if (kept === Math.max(...term.rolls)) return 'kh1';
  if (kept === Math.min(...term.rolls)) return 'kl1';
  return '';
}

function formatSignedTerm(value: number): string {
  return `${value > 0 ? '+' : '-'} ${Math.abs(value)}`;
}

function modifierSummary(modifiers: Array<{ label: string; value: number }>): string {
  return modifiers.map((modifier) => `${modifierLabel(modifier.label)} ${modifier.value > 0 ? '+' : ''}${modifier.value}`).join(', ');
}

function modifierLabel(label: string): string {
  return isTraitId(label) ? TRAIT_LABELS[label] : label;
}

function isTraitId(value: string): value is TraitId {
  return value === 'agility' || value === 'strength' || value === 'finesse' || value === 'instinct' || value === 'presence' || value === 'knowledge';
}

function rollContextNote(note: string | undefined): string {
  const normalized = note?.trim().replace(/\s+/g, ' ');
  if (!normalized) return '';
  const withoutServiceText = normalized
    .replace(/(?:^|[.]\s*)Сложность определяет мастер[.]?$/i, '')
    .trim();
  if (!withoutServiceText || /^Бросок Дуальности$/i.test(withoutServiceText)) return '';
  return withoutServiceText.replace(/[.]\s+/g, ' / ');
}

function dualityOutcomeDescription(roll: NonNullable<TableFeedItem['roll']>): string {
  const dice = roll.dice;
  if (dice?.kind !== 'duality') return '';
  if (dice.isCritical) return 'Критический успех';
  if (roll.rollType === 'reaction') return dice.difficulty > 0 ? (dice.success ? 'Успех' : 'Провал') : '';
  if (dice.difficulty > 0) return actionOutcomeLabel(dice.outcome);
  return dice.hope.value >= dice.fear.value ? 'С Надеждой' : 'Со Страхом';
}

function rollTotalPresentation(roll: NonNullable<TableFeedItem['roll']>): { value: string; caption?: string; accessibleLabel: string } {
  const value = String(roll.total);
  if (roll.rollType === 'damage') return { value, caption: 'урона', accessibleLabel: `${value} урона` };
  const result = dualityOutcomeDescription(roll);
  return { value, accessibleLabel: result ? `${value}, ${result}` : value };
}

function rollTotalTone(roll: NonNullable<TableFeedItem['roll']>): 'neutral' | 'hope' | 'fear' | 'critical' {
  if (roll.dice?.kind !== 'duality') return 'neutral';
  if (roll.dice.isCritical) return 'critical';
  if (roll.rollType === 'reaction') return 'neutral';
  return roll.dice.hope.value >= roll.dice.fear.value ? 'hope' : 'fear';
}
