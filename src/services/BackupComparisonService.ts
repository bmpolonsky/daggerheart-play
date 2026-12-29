import type { StoredWorld, StoredWorldSummary } from '../core/persistence/gameDocumentStore';
import { assetResourcePath } from '../domain/game/gameDocument';
import { compareSides, describeWorld, fingerprint, sourceOf, type WorldComparison } from '../domain/game/worldComparison';
import type { ImportExportService } from './ImportExportService';
import type { PersistenceService } from './PersistenceService';
import type { AssetService } from './AssetService';

export type BackupInput = {
  file: Blob;
  source: 'Файл' | 'Папка' | 'Облако';
  expectedId?: string;
  replace?: StoredWorldSummary;
  account?: string;
};

export interface BackupPreview extends BackupInput {
  comparison: WorldComparison;
  choices: StoredWorldSummary[];
  localId?: string;
  exact: boolean;
}

export class BackupComparisonService {
  constructor(
    private archives: Pick<ImportExportService, 'readWorldDocumentFromFile' | 'importFile'>,
    private persistence: Pick<PersistenceService, 'listStoredWorlds' | 'readCommittedWorld' | 'flushPersistNow' | 'isPlayerWorkspace'>,
    private assets: Pick<AssetService, 'getBlob'>
  ) {}

  private async localSide(world: StoredWorld) {
    const hashes: Record<string, string> = Object.create(null);
    for (const asset of Object.values(world.shared.assets)) {
      if (asset.storage !== 'indexeddb') continue;
      const blob = await this.assets.getBlob(asset.id);
      hashes[asset.id] = blob ? await fingerprint(await blob.arrayBuffer()) : 'missing';
    }
    return describeWorld(world, world.updatedAt, hashes);
  }

  async preview(input: BackupInput, localId?: string): Promise<BackupPreview> {
    if (this.persistence.isPlayerWorkspace) throw new Error('Сравнение доступно только мастеру.');
    const read = await this.archives.readWorldDocumentFromFile(input.file);
    if (!read.ok) throw new Error(read.message);
    const { world, exportedAt } = read.document;
    if (input.expectedId && input.expectedId !== world.id) throw new Error('Архив относится к другому миру.');
    const files = new Map(read.entries.map(entry => [entry.path, entry.bytes]));
    const hashes: Record<string, string> = Object.create(null);
    for (const asset of Object.values(world.shared.assets)) {
      if (asset.storage !== 'indexeddb') continue;
      const bytes = files.get(assetResourcePath(asset));
      if (!bytes) throw new Error('В архиве не хватает файлов.');
      hashes[asset.id] = await fingerprint(bytes.slice().buffer);
    }
    const backup = await describeWorld(world, exportedAt, hashes);
    await this.persistence.flushPersistNow();
    const source = sourceOf(world).world;
    const choices = (await this.persistence.listStoredWorlds()).filter(w =>
      w.id === world.id || (w.sourceId || w.id) === source);
    const choice = localId ? choices.find(w => w.id === localId)
      : choices.find(w => w.id === world.id) ?? (choices.length === 1 ? choices[0] : undefined);
    if (localId && !choice) throw new Error('Список миров изменился. Откройте сравнение заново.');
    const local = choice && (await this.persistence.readCommittedWorld(choice.id))?.world;
    if (choice && !local) throw new Error('Локальный мир больше недоступен.');
    const comparison = compareSides(local && await this.localSide(local), backup);
    return { ...input, choices, localId: local?.id, exact: local?.id === world.id, comparison };
  }

  // Never apply a preview to a changed local snapshot. Restore uses the
  // inspected Blob itself, not a second fetch from a mutable path.
  async recheck(preview: BackupPreview): Promise<void> {
    if (this.persistence.isPlayerWorkspace) throw new Error('Сменился режим игры.');
    await this.persistence.flushPersistNow();
    if (!preview.localId) return;
    const current = await this.persistence.readCommittedWorld(preview.localId);
    if (!current || (await this.localSide(current.world)).fingerprint !== preview.comparison.local?.fingerprint) {
      throw new Error('Мир изменился после сравнения. Сравните версии ещё раз.');
    }
  }

  async restore(preview: BackupPreview) {
    await this.recheck(preview);
    const result = await this.archives.importFile(preview.file, { expectedKind: 'world' });
    if (!result.ok) throw new Error(result.message);
  }
}
