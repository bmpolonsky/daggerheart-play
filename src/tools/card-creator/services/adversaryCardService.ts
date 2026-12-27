import { contentService, assetService, persistenceService, p2pSessionService } from '../../../services/serviceRegistry';
import { assetIdFromReference } from '../../../domain/game/assetReferences';
import type { CustomContentDraft } from '../../../domain/content/customContentDraft';
import type { RawAdversary } from '../../../domain/content/types';
import { buildSafeFileName } from '../lib/exportUtils';
import { cardFormat, checkCardRevision, validatedCard } from '../lib/adversaryCard';

export async function saveWorldAdversary(worldId: string, draft: CustomContentDraft, original?: RawAdversary) {
  const raw = validatedCard(draft);
  const world = (await persistenceService.listStoredWorlds()).find(w => w.active);
  if (!world || world.id !== worldId) throw new Error('Активный мир изменился. Откройте редактор заново.');
  const item = original ? { ...raw, id: original.id, slug: original.slug }
    : { ...contentService.createCustomCopy('adversaries', raw), name: raw.name };
  return await contentService.saveCustomContent('adversaries', item, existing => {
    if (p2pSessionService.isConnectedPlayerSession() ||
        persistenceService.storedWorlds$.get().find(w => w.active)?.id !== worldId) {
      throw new Error('Мир недоступен для записи.');
    }
    checkCardRevision(original, existing as RawAdversary | undefined);
  }) as RawAdversary;
}

export async function downloadAdversary(draft: CustomContentDraft) {
  const adversary = validatedCard(draft);
  const id = assetIdFromReference(adversary.image_url ?? '');
  if (id) {
    const blob = await assetService.getBlob(id);
    if (!blob) throw new Error('Не удалось прочитать портрет из мира.');
    adversary.image_url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }
  const json = JSON.stringify({ format: cardFormat, adversary }, null, 2);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  link.download = `${buildSafeFileName(adversary.name)}.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
