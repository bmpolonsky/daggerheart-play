import { useState } from 'preact/hooks';
import { ArrowLeftRight, X } from 'lucide-react';
import styles from './CharacterEditor.module.css';
import { TRAITS, TRAIT_LABELS } from '../../domain/rules/constants';
import type { Character, TraitId } from '../../domain/rules/types';
import { characterService } from '../../services/serviceRegistry';
import { WizardDraft } from '../../services/WizardDraft';
import { Button, IconButton, Notice } from '../components/common';
import { useWizardDraft } from './builder/useWizardDraft';
import { SelectControl } from '../components/common/Field';
import { formatTraitValue, isCompleteStartingTraitDistribution, traitOptionsFor, type TraitDraft } from './traitDistribution';

// Only an incomplete allocation is local. A changed level or trait array
// invalidates it, while unrelated edits and live updates keep it intact.
export function TraitGrid({ character, draftKey }: { character: Character; draftKey: string }) {
  const base = JSON.stringify([character.level, ...TRAITS.map(t => character.traits[t.id])]);
  return <Allocation key={draftKey + base} character={character} base={base} draftKey={draftKey} />;
}

function Allocation({ character, base, draftKey }: { character: Character; base: string; draftKey: string }) {
  const [slot] = useState(() => new WizardDraft(draftKey + ':traits', { base, traits: character.traits as TraitDraft },
    (value): value is { base: string; traits: TraitDraft } => {
      const d = value as { base?: string; traits?: TraitDraft } | null;
      return d?.base === base && !!d.traits && typeof d.traits === 'object' && !Array.isArray(d.traits)
        && Object.entries(d.traits).every(([key, n]) => TRAITS.some(t => t.id === key) && Number.isInteger(n))
        && !isCompleteStartingTraitDistribution(d.traits);
    }));
  const [draft, setDraft] = useState<TraitDraft>(slot.initial.traits);
  const [source, setSource] = useState<TraitId | null>(null);
  const canSwap = isCompleteStartingTraitDistribution(draft);
  const pending = TRAITS.some(t => draft[t.id] !== character.traits[t.id]);
  const saved = useWizardDraft(slot, { base, traits: draft }, pending);

  const updateTraitDraft = (trait: TraitId, value: string) => {
    const next: TraitDraft = { ...draft };
    if (value === '') {
      delete next[trait];
    } else {
      next[trait] = Number(value);
    }
    commitAllocation(next);
  };

  const commitAllocation = (next: TraitDraft) => {
    setSource(null);
    if (!isCompleteStartingTraitDistribution(next)) {
      setDraft(next);
      return;
    }
    saved.clear();
    setDraft(next);
    for (const { id } of TRAITS) {
      if (next[id] !== character.traits[id]) characterService.updateTrait(character.id, id, next[id]);
    }
  };

  return (
    <div className="trait-grid trait-grid--compact">
      {canSwap && <span role="status" className={styles.hint}>
        {source ? `Выберите вторую характеристику для обмена с «${TRAIT_LABELS[source]}»` : 'Нажмите стрелки у двух характеристик, чтобы обменять значения.'}
      </span>}
      {TRAITS.map((trait) => (
        <div className={styles.stat} key={trait.id} data-selected={source === trait.id}>
          <label className="trait-card">
            <span>{trait.label}</span>
            <SelectControl
              value={draft[trait.id] ?? ''}
              onChange={(event) => updateTraitDraft(trait.id as TraitId, event.currentTarget.value)}
            >
              <option value="">—</option>
              {draft[trait.id] != null && !traitOptionsFor(draft, trait.id).includes(draft[trait.id]!) && (
                <option value={draft[trait.id]}>{formatTraitValue(draft[trait.id]!)}</option>
              )}
              {traitOptionsFor(draft, trait.id).map((value) => <option key={value} value={value}>{formatTraitValue(value)}</option>)}
            </SelectControl>
          </label>
          {canSwap && <IconButton variant="ghost" size="action"
            aria-label={source === trait.id ? 'Отменить обмен' : 'Обменять значение — ' + trait.label}
            title={source === trait.id ? 'Отменить обмен' : 'Обменять значение — ' + trait.label}
            disabled={!!source && source !== trait.id && draft[trait.id] === draft[source]}
            onClick={() => {
              if (!source || source === trait.id) setSource(source ? null : trait.id);
              else commitAllocation({ ...draft, [source]: draft[trait.id], [trait.id]: draft[source] });
            }}>{source === trait.id ? <X size={17} /> : <ArrowLeftRight size={17} />}</IconButton>}
        </div>
      ))}
      {pending && <Notice tone={saved.error ? 'warning' : 'info'} role="status" className="trait-draft">
        {saved.status}. Пока не распределены все шесть значений, лист не изменится.
        <Button variant="ghost" size="sm" onClick={() => { setSource(null); setDraft(character.traits); }}>Сбросить выбор</Button>
      </Notice>}
    </div>
  );
}
