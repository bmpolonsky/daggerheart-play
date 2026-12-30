import { worldContent } from '../domain/game/worldComparison';
import { Store } from '../core/store/Store';
import { createKeyValueStore } from '../core/persistence/keyValueStore';
import type { ImportExportService } from './ImportExportService';
import type { PersistenceService } from './PersistenceService';

const INTERVAL = 15 * 60_000;
const KEY = 'folders';
const permission = { mode: 'readwrite' } as const;
type Folder = FileSystemDirectoryHandle & {
  queryPermission(options: typeof permission): Promise<PermissionState>;
  requestPermission(options: typeof permission): Promise<PermissionState>;
};
type PickerWindow = Window & { showDirectoryPicker?: (options: typeof permission) => Promise<Folder> };

interface Version {
  name: string;
  digest: string;
  size: number;
  modified: number;
  saved: number;
}
interface Binding {
  id: string;
  folder: Folder;
  versions: Version[];
  signature?: string;
  checked?: number;
}
interface BackupStatus {
  folder?: string;
  versions: Version[];
  busy?: boolean;
  needsPermission?: boolean;
  error?: string;
}

async function digest(blob: Blob): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}

function backupError(error: unknown) {
  switch ((error as DOMException)?.name) {
    case 'NotAllowedError':
    case 'SecurityError': return 'Нет доступа к папке. Разрешите запись или выберите другую папку.';
    case 'QuotaExceededError': return 'Недостаточно места. Освободите место и повторите попытку.';
    case 'NotFoundError': return 'Папка недоступна. Подключите диск или выберите другую папку.';
    case 'NoModificationAllowedError': return 'Файл занят или доступен только для чтения.';
    default: return 'Не удалось записать или проверить копию. Проверьте папку, свободное место и файлы мира.';
  }
}

async function existing(folder: Folder, name: string) {
  try {
    return await folder.getFileHandle(name);
  } catch (error) {
    if ((error as DOMException).name === 'NotFoundError') return null;
    throw error;
  }
}

// Never enumerate a user's folder. Only a version from this binding with unchanged
// metadata AND bytes is eligible for rotation. Replaced files are left alone.
async function owned(folder: Folder, version: Version) {
  if (!/^play-\d{4}-\d\d-\d\dT[\d-]+Z-[a-f0-9-]{36}\.dhworld$/.test(version.name)) return false;
  const handle = await existing(folder, version.name);
  if (!handle) return false;
  const file = await handle.getFile();
  return file.size === version.size && file.lastModified === version.modified && await digest(file) === version.digest;
}

async function writeNewFile(folder: Folder, name: string, archive: Blob) {
  const handle = await folder.getFileHandle(name, { create: true });
  let stream: FileSystemWritableFileStream | undefined;
  try {
    stream = await handle.createWritable();
    await stream.write(archive);
    await stream.close();
    return await handle.getFile();
  } catch (error) {
    await stream?.abort().catch(() => undefined);
    // On failure create:true may have left an empty placeholder. Never remove
    // a non-empty file here, even if it looks like a partial backup.
    try {
      const current = await existing(folder, name);
      if (current && await handle.isSameEntry(current) && (await current.getFile()).size === 0) {
        await folder.removeEntry(name);
      }
    } catch { /* Preserve the original write failure. */ }
    throw error;
  }
}

export class LocalWorldBackupService {
  private readonly db = createKeyValueStore('daggerheart-play-backup-folders', 'settings');
  private readonly status = new Store<Record<string, BackupStatus>>({});
  readonly status$ = this.status.toStream();
  private bindings: Binding[] = [];
  private started = false;
  private timer?: number;
  private retryAfter = new Map<string, number>();
  private pending = new Set<string>();

  constructor(
    private persistence: Pick<PersistenceService, 'exportWorldDocument' | 'readCommittedWorld'>,
    private archives: Pick<ImportExportService, 'packWorld' | 'verifyWorldBundle'>,
    private local: () => boolean
  ) {}

  get supported() {
    return Boolean(this.db && typeof window !== 'undefined' && window.isSecureContext &&
      typeof (window as PickerWindow).showDirectoryPicker === 'function' && navigator.locks && crypto.subtle);
  }

  start() {
    if (this.started || !this.supported || !this.local()) return;
    this.started = true;
    this.db!.subscribe<Binding[]>(KEY, rows => {
      this.bindings = rows ?? [];
      const next: Record<string, BackupStatus> = {};
      for (const row of this.bindings) {
        next[row.id] = { ...this.status.get()[row.id], folder: row.folder.name, versions: row.versions };
        void this.checkAccess(row);
      }
      this.status.set(next);
      this.schedule();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.local()) this.bindings.forEach(row => void this.checkAccess(row));
      this.schedule();
    });
  }

  private async checkAccess(row: Binding) {
    const granted = await row.folder.queryPermission(permission).catch(() => 'denied') === 'granted';
    if (!this.bindings.includes(row) || this.pending.has(row.id)) return;
    if (granted && this.status.get()[row.id]?.needsPermission) this.patch(row.id, { needsPermission: false, error: undefined });
    if (!granted) this.patch(row.id, { needsPermission: true, error: backupError(new DOMException('', 'NotAllowedError')) });
  }

  private schedule() {
    window.clearTimeout(this.timer);
    if (document.hidden || !this.bindings.length || !this.local() || this.pending.size) return;
    const now = Date.now();
    const due = this.bindings.map(row => {
      const checked = row.checked ?? 0;
      return Math.max(checked > now ? 0 : checked + INTERVAL, this.retryAfter.get(row.id) ?? 0);
    });
    this.timer = window.setTimeout(async () => {
      for (const [index, row] of this.bindings.entries()) {
        if (due[index] <= Date.now()) await this.run(row.id, 'auto');
      }
      this.schedule();
    }, Math.max(100, Math.min(...due) - now));
  }

  private patch(id: string, patch: Partial<BackupStatus>) {
    this.status.update(current => ({ ...current, [id]: { ...(current[id] ?? { versions: [] }), ...patch } }));
  }

  async choose(id: string) {
    if (!this.supported || !this.local()) return;
    try {
      const folder = await (window as PickerWindow).showDirectoryPicker!(permission);
      await this.run(id, 'choose', folder);
    } catch (error) {
      if ((error as DOMException).name !== 'AbortError') this.patch(id, { error: backupError(error) });
    }
  }

  async resume(id: string) {
    const row = this.bindings.find(item => item.id === id);
    if (!row || !this.local()) return;
    try {
      // Keep the browser gesture. Do not await a DB lookup or a Web Lock first.
      await row.folder.requestPermission(permission);
      await this.run(id, 'manual');
    } catch (error) {
      this.patch(id, { error: backupError(error), needsPermission: true });
    }
  }

  async readVersion(id: string, name: string): Promise<File> {
    const row = this.bindings.find(item => item.id === id);
    const version = row?.versions.find(item => item.name === name);
    if (!row || !version || !this.local()) throw new Error('Копия недоступна.');
    if (await row.folder.queryPermission(permission) !== 'granted') {
      await this.checkAccess(row);
      throw new Error('Для восстановления разрешите доступ к папке.');
    }
    const file = await (await existing(row.folder, name))?.getFile();
    if (!file || file.size !== version.size || await digest(file) !== version.digest) {
      throw new Error('Копия была изменена или перемещена. Выберите другую версию.');
    }
    return file;
  }

  save(id: string) { return this.run(id, 'manual'); }
  /** Use an existing granted folder before background maintenance, without asking for access. */
  async beforeAssetMaintenance(id: string) {
    if (!this.supported || !this.local()) return true;
    if (this.pending.has(id)) return false;
    const row = (await this.db!.get<Binding[]>(KEY) ?? []).find(item => item.id === id);
    if (row && await row.folder.queryPermission(permission).catch(() => 'denied') === 'granted') {
      if (this.pending.has(id)) return false;
      await this.run(id, 'maintenance');
    }
    return true;
  }
  disconnect(id: string) { return this.run(id, 'disconnect'); }

  private async run(id: string, action: 'choose' | 'auto' | 'manual' | 'maintenance' | 'disconnect', selected?: Folder) {
    if (!this.supported || !this.local() || (this.pending.has(id) && action !== 'disconnect')) return;
    this.pending.add(id);
    this.patch(id, { busy: true, error: undefined });
    try {
      // All mappings share one IDB key. Serialize only backups, never gameplay.
      await navigator.locks.request('daggerheart-play:folder-backups', async () => {
        if (!this.local()) return;
        const rows = await this.db!.get<Binding[]>(KEY) ?? [];
        const other = rows.filter(row => row.id !== id);
        let row = rows.find(item => item.id === id);
        if (action === 'disconnect') {
          if (row) await this.db!.put(KEY, other);
          this.retryAfter.delete(id);
          this.patch(id, { folder: undefined, versions: [], needsPermission: false });
          return;
        }
        if (selected && (!row || !(await selected.isSameEntry(row.folder)))) {
          row = { id, folder: selected, versions: [] };
          await this.db!.put(KEY, [...other, row]);
        }
        if (!row) return;
        const now = Date.now();
        if (action === 'auto' && row.checked && now >= row.checked && now - row.checked < INTERVAL) return;
        if (await row.folder.queryPermission(permission) !== 'granted') throw new DOMException('', 'NotAllowedError');
        this.patch(id, { needsPermission: false });
        const snapshot = action === 'auto' || action === 'maintenance'
          ? await this.persistence.readCommittedWorld(id)
          : await this.persistence.exportWorldDocument(id);
        if (!snapshot || snapshot.world.id !== id) throw new Error('Missing world');
        const signature = await digest(new Blob([worldContent(snapshot.world)]));
        if ((action === 'auto' || action === 'maintenance') && signature === row.signature && row.versions.length && await owned(row.folder, row.versions[0])) {
          await this.db!.put(KEY, [...other, { ...row, checked: now }]);
          return;
        }
        const archive = await this.archives.packWorld(snapshot);
        const name = 'play-' + new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomUUID() + '.dhworld';
        if (!this.local() || await existing(row.folder, name)) throw new Error('Cannot create version');
        const file = await writeNewFile(row.folder, name, archive);
        const hash = await digest(file);
        if (archive.size !== file.size || hash !== await digest(archive)) throw new Error('Readback mismatch');
        await this.archives.verifyWorldBundle(file, id);
        const saved = Date.now();
        const versions: Version[] = [{ name, digest: hash, size: file.size, modified: file.lastModified, saved }];
        for (const old of row.versions) {
          if (await owned(row.folder, old)) versions.push(old);
        }
        // A failed settings write must preserve every previous backup.
        await this.db!.put(KEY, [...other, { ...row, checked: saved, signature, versions: versions.slice(0, 3) }]);
        for (const old of versions.slice(3)) {
          if (await owned(row.folder, old)) await row.folder.removeEntry(old.name);
        }
        this.retryAfter.delete(id);
      });
    } catch (error) {
      this.retryAfter.set(id, Date.now() + INTERVAL);
      this.patch(id, { error: backupError(error), needsPermission: (error as DOMException).name === 'NotAllowedError' });
    } finally {
      this.pending.delete(id);
      this.patch(id, { busy: false });
      this.schedule();
    }
  }
}
