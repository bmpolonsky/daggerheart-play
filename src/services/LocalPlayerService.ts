import { hasProcessedImageMarker, markProcessedImage } from '../core/images/imageProcessingMarker';
import { localLevelDraftKey } from './WizardDraft';
import { roomHeroCopy } from '../domain/rules/localHeroFile';
import type { CharacterService } from './CharacterService';
import Dexie, { liveQuery, type Table } from 'dexie';
import { currentHeroCreation, localPlayerLocation, localPlayerTarget } from '../app/routing';
import { batchStoreUpdates, Store } from '../core/store/Store';
import { createId } from '../core/utils/id';
import type { ContentAccess } from '../domain/content/access';
import type { Character, FeedEntry } from '../domain/rules/types';
import { charactersStore, feedStore, gameStore, rollLogStore } from '../stores/gameStores';
import { toastService } from './ToastService';
import { unifiedRollDraftService } from './UnifiedRollDraftService';

export interface LocalHero { character: Character; access: ContentAccess }
interface SavedHero extends LocalHero { revision: number }
interface LocalJournal { hero: string; entries: FeedEntry[] }

const pendingRollsKey = 'daggerheart:local-pending-rolls:v1';

function isRecoverableRoll(entry: FeedEntry) {
  if (entry?.type !== 'roll' || typeof entry.createdAt !== 'string') return false;
  const roll = entry.roll;
  if (typeof roll?.id !== 'string' || entry.id !== 'feed-' + roll.id ||
      !('total' in roll) || !Number.isFinite(roll.total)) return false;
  if (roll.type === 'action' || roll.type === 'reaction') {
    return Array.isArray(roll.modifiers) && Array.isArray(roll.advantageRolls) && Array.isArray(roll.disadvantageRolls);
  }
  return (roll.type === 'damage' || roll.type === 'manual') && Array.isArray(roll.terms);
}

class PlayerDatabase extends Dexie {
  heroes!: Table<SavedHero, string>;
  journals!: Table<LocalJournal, string>;

  constructor() {
    super('daggerheart-local-player');
    this.version(1).stores({ heroes: 'character.id', journals: 'hero' });
  }
}

// This document owns the normal in-memory Play stores. Never hydrate or save
// a world, participant, session or another tab's selection through this adapter.
export class LocalPlayerService {
  constructor(private characters: Pick<CharacterService, 'createCharacter'>) {}

  // Explicit action from a disconnected room. Do not attach local observers
  // to room stores. A fresh local boot opens the newly committed row.
  async copyFromRoom(hero: LocalHero, includeSheetNotes: boolean) {
    const row = roomHeroCopy(hero, includeSheetNotes);
    const db = new PlayerDatabase();
    try {
      await db.heroes.add({ ...row, revision: 1 });
      return row.character.id;
    } finally { db.close(); }
  }

  // Read only on an explicit choice. Never attach the local store subscriptions to a room.
  async listForTransfer(): Promise<LocalHero[]> {
    const db = new PlayerDatabase();
    try { return await db.heroes.toArray(); }
    finally { db.close(); }
  }

  private db!: PlayerDatabase;
  private saved = new Map<string, SavedHero>();
  // IDs are never reused. Ignore an older read finishing after a deletion.
  private removed = new Set<string>();
  private pending = new Map<string, LocalHero>();
  private writing = new Set<string>();
  private writes = new Set<Promise<void>>();
  private status = new Store<string | null>(null);
  readonly error$ = this.status.toStream();
  private journal?: { unsubscribe(): void };
  private previousFeed: FeedEntry[] = [];
  private feedWrites = 0;
  private pendingRolls = new Set<LocalJournal>();
  private defaultAccess: ContentAccess = 'all';
  private activeId: string | null = null;

  async start() {
    this.db = new PlayerDatabase();
    gameStore.update(game => ({ ...game, autoApplyRollConsequences: false }));
    window.addEventListener('beforeunload', event => {
      if (!this.pending.size && !this.feedWrites) return;
      event.preventDefault();
      event.returnValue = '';
    });
    // Navigation can abort IndexedDB after a local roll is already on screen.
    // Only carry uncommitted rolls across a navigation in this tab.
    window.addEventListener('pagehide', () => {
      if (!this.pendingRolls.size) return;
      try { sessionStorage.setItem(pendingRollsKey, JSON.stringify([...this.pendingRolls])); }
      catch { /* The existing unsaved-work warning still applies. */ }
    });
    await this.recoverRolls().catch(() => this.fail());
    try {
      this.receive(await this.db.heroes.toArray());
      const route = localPlayerTarget();
      const { order } = charactersStore.get();
      const id = route.id ?? (order.length === 1 ? order[0] : null);
      this.select(id, route.path);
      liveQuery(() => this.readRoster()).subscribe({
        next: roster => this.receiveRoster(roster), error: () => this.fail()
      });
      window.addEventListener('pageshow', () => {
        void this.readRoster().then(roster => this.receiveRoster(roster)).catch(() => this.fail());
      });
    } catch { this.fail(); }
    charactersStore.subscribe(state => {
      for (const id of state.order) {
        const current = this.pending.get(id) ?? this.saved.get(id);
        if (current?.character !== state.entities[id]) {
          this.save({ character: state.entities[id], access: current?.access ?? this.defaultAccess });
        }
      }
    });
    feedStore.subscribe(entries => this.append(entries));
  }

  private fail() {
    this.status.set('Не удалось записать или прочитать данные браузера. Скачайте копию героя перед выходом.');
  }

  private async readRoster() {
    // Only compare IDs already saved when the full read began. Other reads
    // (e.g. after an edit conflict) return just a subset of the roster.
    const known = [...this.saved.keys()];
    return { known, rows: await this.db.heroes.toArray() };
  }

  private receiveRoster({ known, rows }: { known: string[]; rows: SavedHero[] }) {
    const present = new Set(rows.map(row => row.character.id));
    this.receive(rows);
    for (const id of known) {
      if (!present.has(id) && !this.pending.has(id)) this.forget(id);
    }
  }

  private forget(id: string) {
    if (this.removed.has(id)) return;
    this.removed.add(id);
    try {
      const draftKey = localLevelDraftKey(id);
      for (const key of Object.keys(localStorage)) {
        if (key === draftKey || key.startsWith(draftKey + ':')) localStorage.removeItem(key);
      }
    } catch { /* Optional browser storage may be unavailable. */ }
    this.saved.delete(id);
    this.pending.delete(id);
    batchStoreUpdates(() => {
      if (this.activeId === id) this.select(null);
      charactersStore.update(state => {
        const entities = { ...state.entities };
        delete entities[id];
        return { ...state, entities, order: state.order.filter(key => key !== id) };
      });
    });
  }

  async deleteHero(target: LocalHero) {
    const id = target.character.id;
    try {
      if (!await this.finishSaving()) return;
      const expected = this.saved.get(id);
      const result = await this.db.transaction('rw', this.db.heroes, this.db.journals, async () => {
        const current = await this.db.heroes.get(id);
        if (!current) return 'missing';
        if (expected?.character !== target.character || expected.access !== target.access ||
            current.revision !== expected.revision || this.pending.has(id)) return 'changed';
        await this.db.journals.delete(id);
        await this.db.heroes.delete(id);
        return 'deleted';
      });
      if (result === 'changed') {
        toastService.show('Герой изменился. Проверьте лист и подтвердите удаление заново.', 'warning');
        return;
      }
      this.forget(id);
    } catch {
      toastService.show('Не удалось удалить героя и журнал. Попробуйте ещё раз.', 'error');
    }
  }

  private receive(rows: SavedHero[]) {
    const state = charactersStore.get();
    const entities = { ...state.entities };
    let changed = false;
    for (const row of rows) {
      const id = row.character.id;
      if (this.removed.has(id) || this.pending.has(id) || row.revision <= (this.saved.get(id)?.revision ?? 0)) continue;
      this.saved.set(id, row);
      entities[id] = row.character;
      changed = true;
    }
    if (!changed) return;
    batchStoreUpdates(() => {
      charactersStore.set({ ...state, entities, order: Object.keys(entities).sort() });
      this.applyAccess();
    });
  }

  private track(write: Promise<void>) {
    this.writes.add(write);
    void write.finally(() => this.writes.delete(write));
  }

  async finishSaving(): Promise<boolean> {
    // A conflict may queue another write while the first one is committing.
    while (this.writes.size) await Promise.all(this.writes);
    return !this.status.get() && !this.pending.size && !this.feedWrites;
  }

  private save(hero: LocalHero) {
    const id = hero.character.id;
    this.pending.set(id, hero);
    if (!this.writing.has(id)) this.track(this.flush(id));
  }

  private async flush(id: string) {
    this.writing.add(id);
    try {
      while (this.pending.has(id)) {
        const work = this.pending.get(id)!;
        const expected = this.saved.get(id)?.revision ?? 0;
        const next = { ...work, revision: expected + 1 };
        const conflict = await this.db.transaction('rw', this.db.heroes, async () => {
          const latest = await this.db.heroes.get(id);
          if ((latest?.revision ?? 0) !== expected) {
            if (!latest) return 'deleted';
            // Resolve inside the same transaction. Neither concurrent edit is dropped.
            const other = this.pending.get(id)!;
            const copy: SavedHero = { ...other, revision: 1, character: {
              ...other.character, id: createId('pc'), name: other.character.name + ' (копия)', changeHistory: []
            } };
            await this.db.heroes.add(copy);
            return { latest, copy, other };
          }
          await this.db.heroes.put(next);
          return null;
        });
        if (conflict === 'deleted') {
          this.forget(id);
          toastService.show('Герой удалён в другой вкладке. Изменения не сохранены.', 'warning');
          return;
        }
        if (conflict) {
          const additional = this.pending.get(id)!;
          this.pending.delete(id);
          this.receive([conflict.latest, conflict.copy]);
          const copyId = conflict.copy.character.id;
          if (additional !== conflict.other) {
            const character = { ...additional.character, id: copyId, name: conflict.copy.character.name, changeHistory: [] };
            this.save({ ...additional, character });
            charactersStore.update(s => ({ ...s, entities: { ...s.entities, [copyId]: character } }));
          }
          if (this.activeId === id) this.select(copyId, localPlayerTarget().path);
          toastService.show('Другая вкладка изменила героя. Ваши правки сохранены отдельной копией.', 'warning', 12000);
          break;
        }
        this.saved.set(id, next);
        if (this.pending.get(id) === work) this.pending.delete(id);
      }
      // A liveQuery delivery may have raced a pending write.
      const latest = await this.db.heroes.get(id);
      if (latest) this.receive([latest]);
      else this.forget(id);
    } catch { this.fail(); }
    finally {
      this.writing.delete(id);
      if (this.pending.has(id) && !this.status.get()) this.track(this.flush(id));
    }
  }

  select(id: string | null, path = '/game') {
    if (id && !charactersStore.get().entities[id]) {
      toastService.show('Герой не найден в этом браузере.', 'warning');
      id = null;
    }
    const url = localPlayerLocation(id, path);
    // A restored wizard still belongs to this local roster or selected hero.
    if (window.location.hash !== url.hash && currentHeroCreation()?.parent !== url.routePath) {
      window.history.replaceState({}, '', url.url);
    }
    if (this.journal && this.activeId === id) return;
    this.activeId = id;
    this.journal?.unsubscribe();
    const hero = id ?? 'free';
    batchStoreUpdates(() => {
      unifiedRollDraftService.clear();
      charactersStore.update(s => ({ ...s, selectedId: id }));
      this.applyAccess();
      this.showFeed([]);
    });
    this.journal = liveQuery(() => this.db.journals.get(hero)).subscribe({
      next: row => {
        if ((this.activeId ?? 'free') === hero && !this.feedWrites) this.showFeed(row?.entries ?? []);
      }, error: () => this.fail()
    });
  }

  private showFeed(entries: FeedEntry[]) {
    this.previousFeed = entries;
    feedStore.set(entries);
    rollLogStore.set(entries.flatMap(e => e.type === 'roll' ? [e.roll] : []));
  }

  private async recoverRolls() {
    let batches: LocalJournal[];
    try { batches = JSON.parse(sessionStorage.getItem(pendingRollsKey) ?? '[]'); }
    catch { return; }
    if (!Array.isArray(batches) || !batches.length) return;
    for (const batch of batches) {
      if (typeof batch?.hero !== 'string' || !Array.isArray(batch.entries)) continue;
      const rolls = batch.entries.filter(isRecoverableRoll);
      if (rolls.length) await this.writeJournal(batch.hero, rolls);
    }
    try { sessionStorage.removeItem(pendingRollsKey); } catch { /* Replay is idempotent. */ }
  }

  private writeJournal(hero: string, added: FeedEntry[], updated?: Map<string, FeedEntry>) {
    return this.db.transaction('rw', this.db.heroes, this.db.journals, async () => {
      // A roll queued by another tab must not recreate a deleted journal.
      if (hero !== 'free' && !(await this.db.heroes.where(':id').equals(hero).count())) return;
      const current = (await this.db.journals.get(hero))?.entries ?? [];
      // A commit may reach disk before the old tab gets its completion event.
      if (updated === undefined) {
        const seen = new Set(current.map(entry => entry.id));
        added = added.filter(entry => !seen.has(entry.id));
        if (!added.length) return;
      }
      const previous = updated ? current.map(e => updated.get(e.id) ?? e) : current;
      await this.db.journals.put({ hero, entries: [...added, ...previous].slice(0, 200) });
    });
  }

  private append(entries: FeedEntry[]) {
    if (entries === this.previousFeed) return;
    const hero = this.activeId ?? 'free';
    const previous = new Map(this.previousFeed.map(entry => [entry.id, entry]));
    const added = entries.filter(e => !previous.has(e.id));
    const updated = new Map(entries.filter(e => previous.has(e.id) && previous.get(e.id) !== e).map(e => [e.id, e]));
    this.previousFeed = entries;
    if (!added.length && !updated.size) return;
    this.feedWrites++;
    const pending = { hero, entries: added.filter(entry => entry.type === 'roll') };
    if (pending.entries.length) this.pendingRolls.add(pending);
    this.track(this.writeJournal(hero, added, updated).catch(() => this.fail()).finally(() => {
      this.pendingRolls.delete(pending);
      this.feedWrites--;
      if (!this.feedWrites) {
        const key = this.activeId ?? 'free';
        void this.db.journals.get(key).then(row => {
          if (key === (this.activeId ?? 'free') && !this.feedWrites && row) this.showFeed(row.entries);
        }).catch(() => this.fail());
      }
    }));
  }

  hero(id: string): LocalHero {
    return this.pending.get(id) ?? this.saved.get(id)!;
  }

  private applyAccess() {
    const access = this.activeId ? this.hero(this.activeId).access : this.defaultAccess;
    if (gameStore.get().contentAccess !== access) gameStore.update(game => ({
      ...game, contentAccess: access, includeVoidContent: access === 'all'
    }));
  }

  setAccess(access: ContentAccess) {
    if (this.activeId) this.save({ ...this.hero(this.activeId), access });
    else this.defaultAccess = access;
    this.applyAccess();
  }

  add(input: Partial<Character>, access: ContentAccess) {
    batchStoreUpdates(() => {
      const character = this.characters.createCharacter(input);
      this.save({ character, access });
      this.select(character.id);
    });
  }
}

export async function localPortrait(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type) || file.size > 8_000_000) {
    throw new Error('Нужен PNG, JPEG, WebP или GIF до 8 МБ.');
  }
  const bitmap = await createImageBitmap(file);
  let result: Blob = file;
  try {
    const scale = Math.min(1, 640 / Math.max(bitmap.width, bitmap.height));
    if (!(scale === 1 && await hasProcessedImageMarker(file))) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', 0.85));
      if (!blob) throw Error('Не удалось обработать портрет.');
      result = await markProcessedImage(blob);
    }
  } finally { bitmap.close(); }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(result);
  });
}
