import { ArrowLeftRight, X } from 'lucide-react';
import { useState } from 'preact/hooks';
import { TRAIT_LABELS } from '../../../domain/rules/constants';
import type { TraitId } from '../../../domain/rules/types';
import { IconButton } from '../../components/common';
import type { useCharacterBuilder } from '../useCharacterBuilder';
import { formatTraitValue } from '../traitDistribution';
import { EditableBuilderStat } from './EditableBuilderStat';
import { BUILDER_TRAIT_IDS } from './traits';
import styles from './TraitDistribution.module.css';

type Props = Pick<ReturnType<typeof useCharacterBuilder>, 'fields' | 'handlers'>;

export function TraitSelection({ fields, handlers }: Props) {
  const [swap, setSwap] = useState<{ trait: TraitId; values: typeof fields.traits } | null>(null);
  const source = swap?.values === fields.traits ? swap.trait : null;
  const value = source && fields.traits[source];
  return <section className="cinematic-builder-step" role="group" aria-label="Шаг: Характеристики">
    <header className="cinematic-builder-step-head">
      <h3 className="cinematic-builder-title">Характеристики</h3>
      <p className={styles.explanation}>Распределите +2, +1, +1, 0, 0 и −1. Если значение занято, другая ячейка станет пустой.</p>
      <p className={styles.swapHelp} role="status">
        <ArrowLeftRight size={17} aria-hidden="true" />
        {source && value != null ? `С чем поменять «${TRAIT_LABELS[source]}» (${formatTraitValue(value)})?`
          : 'Чтобы обменять значения, нажмите стрелки у двух характеристик.'}
      </p>
      <p className={styles.announcement} role="status" aria-live="polite" aria-atomic="true">{!source && fields.traitAnnouncement}</p>
    </header>
    <div className="dh-stat-grid cinematic-builder-choice-area dh-scroll">
      {BUILDER_TRAIT_IDS.map(trait => {
        const label = TRAIT_LABELS[trait];
        const cancel = source === trait;
        const action = cancel ? 'Отменить обмен' : 'Обменять значение — ' + label;
        return <div key={trait} className={styles.pair} data-selected={cancel}>
          <EditableBuilderStat label={label} trait={trait} cleared={fields.clearedTraits.includes(trait)} values={fields.traits}
            onChange={next => { setSwap(null); handlers.setTrait(trait, next); }} />
          <IconButton variant="ghost" size="action" title={action} aria-label={action} aria-pressed={cancel}
            disabled={fields.traits[trait] === undefined || (!cancel && value != null && value === fields.traits[trait])}
            onClick={() => {
              if (source && !cancel) handlers.swapTraits(source, trait);
              setSwap(source ? null : { trait, values: fields.traits });
            }}>{cancel ? <X size={17} /> : <ArrowLeftRight size={17} />}</IconButton>
        </div>;
      })}
    </div>
  </section>;
}
