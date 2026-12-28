import { useLayoutEffect, useState } from 'preact/hooks';
import type { WizardDraft } from '../../../services/WizardDraft';

export function useWizardDraft<T>(slot: WizardDraft<T>, value: T, dirty = true) {
  const [error, setError] = useState(false);
  const json = dirty ? JSON.stringify(value) : slot.empty;
  const active = json !== slot.empty;
  useLayoutEffect(() => {
    setError(!slot.save(json));
  }, [slot, json]);
  return {
    json,
    error,
    status: error ? 'Не удалось сохранить черновик' : !active ? '' :
      slot.restored && json === JSON.stringify(slot.initial) ? 'Черновик восстановлен' : 'Черновик сохранён',
    clear: () => {
      const cleared = slot.clear();
      setError(!cleared);
      return cleared;
    }
  };
}
