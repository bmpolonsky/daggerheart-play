import { useState } from 'preact/hooks';
import { TRAITS } from '../../domain/rules/constants';
import type { Character, TraitId } from '../../domain/rules/types';
import { characterService } from '../../services/serviceRegistry';
import { WizardDraft } from '../../services/WizardDraft';
import { Button, Notice } from '../components/common';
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
  const pending = TRAITS.some(t => draft[t.id] !== character.traits[t.id]);
  const saved = useWizardDraft(slot, { base, traits: draft }, pending);

  const updateTraitDraft = (trait: TraitId, value: string) => {
    const next: TraitDraft = { ...draft };
    if (value === '') {
      delete next[trait];
    } else {
      next[trait] = Number(value);
    }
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
      {TRAITS.map((trait) => (
        <label key={trait.id} className="trait-card">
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
      ))}
      {pending && <Notice tone={saved.error ? 'warning' : 'info'} role="status" className="trait-draft">
        {saved.status}. Пока не распределены все шесть значений, лист не изменится.
        <Button variant="ghost" size="sm" onClick={() => setDraft(character.traits)}>Сбросить выбор</Button>
      </Notice>}
    </div>
  );
}
