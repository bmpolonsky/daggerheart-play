import Dexie from 'dexie';
import { isWorldLibraryDocument, withWorldLibraryLock } from './gameDocumentStore';
import { CUSTOM_CONTENT_STORAGE, GAME_DOCUMENT_STORAGE, P2P_CHARACTER_OUTBOX_STORAGE } from './storageKeys';

const lifetime = 'daggerheart-play:asset-lifetime';
const client = 'daggerheart-play:open-workspace';

// Each open workspace can hold an unsaved draft. No heartbeat, durable lease or
// takeover. With another tab open, retain the bytes rather than risk its edits.
export function markOpenWorkspace() {
  if (typeof window === 'undefined' || !navigator.locks) return;
  void navigator.locks.request(client, { mode: 'shared' }, () => new Promise<void>(() => {})).catch(() => {});
}

// 0d70278 takes this lock before reading the world library, but does not
// participate in the asset lock. Its delete can race a staged import.
const legacyOwner = 'daggerheart-play:recovery-owner:';
function legacyOpen(snapshot: LockManagerSnapshot) {
  return [...(snapshot.held ?? []), ...(snapshot.pending ?? [])].some(lock => lock.name?.startsWith(legacyOwner));
}

export async function canShareArchiveAssets(): Promise<boolean> {
  if (typeof window === 'undefined') return true;
  try {
    // The old client skips its ownership lock if localStorage is blocked.
    if (!window.localStorage) return false;
    const snapshot = await navigator.locks.query();
    return !!snapshot.held?.some(lock => lock.name === client) && !legacyOpen(snapshot);
  } catch { return false; }
}

/** A world-wide maintenance operation can replace catalog references only
 * while this is the sole new-format workspace and no legacy writer is open. */
export async function canMaintainWorldAssets(): Promise<boolean> {
  try {
    if (!navigator.locks || !window.localStorage) return false;
    const snapshot = await navigator.locks.query();
    return snapshot.held?.filter(lock => lock.name === client).length === 1 &&
      !snapshot.pending?.some(lock => lock.name === client) && !legacyOpen(snapshot);
  } catch { return false; }
}

// Lock order: file import / collection, then the existing library lock.
// Ordinary autosaves never need to wait for large archives to be read.
export async function withAssetLock<T>(work: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks) return navigator.locks.request(lifetime, work);
  return work();
}

const documents = new Set<string>([
  GAME_DOCUMENT_STORAGE.dbName, CUSTOM_CONTENT_STORAGE.dbName, P2P_CHARACTER_OUTBOX_STORAGE.dbName,
  'daggerheart-local-player', 'daggerheart-play-game-project', 'daggerheart-play'
]);

// Walk only persisted Play documents, never the blob database. Include old
// layouts, direct scene IDs, asset: references, undo, heroes and pending edits.
export function retainReferenced(ids: Set<string>, value: unknown) {
  if (typeof value === 'string') {
    ids.delete(value);
    if (value.startsWith('asset:')) ids.delete(value.slice(6));
  } else if (value && typeof value === 'object' && !(value instanceof Blob) && !ArrayBuffer.isView(value)) {
    for (const [key, child] of Object.entries(value)) {
      if (!ids.size) return;
      ids.delete(key);
      retainReferenced(ids, child);
    }
  }
}

async function unreferenced(candidates: string[]) {
  const ids = new Set(candidates);
  const names = await Dexie.getDatabaseNames();
  if (!names.includes(GAME_DOCUMENT_STORAGE.dbName)) return [];
  let libraryRead = false;
  for (const name of names.filter(n => documents.has(n))) {
    const db = new Dexie(name);
    try {
      await db.open();
      for (const table of db.tables) {
        await table.each((value, cursor) => {
          if (name === GAME_DOCUMENT_STORAGE.dbName && cursor.primaryKey === GAME_DOCUMENT_STORAGE.key) {
            if (!isWorldLibraryDocument(value)) throw new Error('Unknown library format');
            libraryRead = true;
            // Import aliases describe provenance, not physical references.
            for (const world of Object.values(value.worlds)) {
              retainReferenced(ids, world.shared);
              retainReferenced(ids, world.games);
            }
          } else retainReferenced(ids, value);
        });
        if (!ids.size) return [];
      }
    } finally { db.close(); }
  }
  if (!libraryRead) return [];
  for (const storage of [localStorage, sessionStorage]) {
    for (const key of Object.keys(storage)) {
      if (!/^(daggerheart|dh[-:])/i.test(key)) continue;
      const raw = storage.getItem(key);
      if (!raw) continue;
      try { retainReferenced(ids, JSON.parse(raw)); }
      catch { for (const id of ids) if (raw.includes(id)) ids.delete(id); }
    }
  }
  return [...ids];
}

// A failed scan, unavailable Web Locks or an unfinished write leaves at most
// extra bytes. Never treat a failed read as proof that the file is unused.
export async function collectOrphans(candidates: string[], remove: (id: string) => Promise<void>) {
  if (!candidates.length || typeof navigator === 'undefined' || !navigator.locks?.query) return;
  try {
    await withAssetLock(() => withWorldLibraryLock(async () => {
      const snapshot = await navigator.locks.query();
      if (legacyOpen(snapshot) || snapshot.held?.filter(lock => lock.name === client).length !== 1) return;
      for (const id of await unreferenced(candidates)) await remove(id);
    }));
  } catch { /* A successful unlink must never trigger a destructive fallback. */ }
}
