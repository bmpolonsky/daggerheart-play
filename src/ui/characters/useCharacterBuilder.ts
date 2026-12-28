import { type ContentAccessInput } from '../../domain/content/access';
import { useMemo } from 'preact/hooks';
import { useStream } from '../../core/hooks/useStream';
import type { ContentState, LibraryClassItem, LibraryEquipmentItem } from '../../domain/content/types';
import { WizardDraft } from '../../services/WizardDraft';
import { useWizardDraft } from './builder/useWizardDraft';
import { CharacterBuilderService, createDefaultCharacterBuilderDraft, isCharacterBuilderDraft } from './CharacterBuilderService';

export function useCharacterBuilder({
  draftKey,
  content,
  classes,
  equipment,
  includePlaytest = false
}: {
  draftKey: string;
  content: ContentState['generic'];
  classes: LibraryClassItem[];
  equipment: LibraryEquipmentItem[];
  includePlaytest?: ContentAccessInput;
}) {
  const slot = useMemo(() => new WizardDraft(draftKey, createDefaultCharacterBuilderDraft(), isCharacterBuilderDraft), [draftKey]);
  const service = useMemo(() => new CharacterBuilderService(slot.initial), [slot]);
  const draft = useStream(service.draft$);
  const saved = useWizardDraft(slot, draft);
  return {
    ...service.buildModel({ content, classes, equipment, includePlaytest, draft }),
    saved,
    reset: () => { if (saved.clear()) service.reset(); }
  };
}
