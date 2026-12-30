import type { FeedEntry, GameHandout, HandoutFeedEntry } from './types';

export interface PreparedHandoutRow {
  handout: GameHandout;
  status: 'draft' | 'visible';
}

export function buildPreparedHandoutRows(
  handouts: GameHandout[],
  query = ''
): PreparedHandoutRow[] {
  const normalizedQuery = query.trim().toLocaleLowerCase('ru');
  return handouts.flatMap((handout) => {
    if (normalizedQuery && !`${handout.title} ${handout.body}`.toLocaleLowerCase('ru').includes(normalizedQuery)) return [];
    return [{
      handout,
      status: handout.visibleToPlayers
          ? 'visible'
          : 'draft'
    }];
  });
}

/** Legacy snapshots are public only if their handout was already open. */
export function isSharedHandoutEntry(entry: HandoutFeedEntry, visibleIds: ReadonlySet<string>): boolean {
  return entry.sharedSnapshot ?? visibleIds.has(entry.handout.id);
}

/** Freeze legacy access against the pre-mutation library state; never open an old draft's chat copy. */
export function normalizeHandoutFeed(feed: FeedEntry[], handouts: GameHandout[]): FeedEntry[] {
  const visibleIds = new Set(handouts.filter(h => h.visibleToPlayers).map(h => h.id));
  return feed.map(entry => entry.type === 'handout' && entry.sharedSnapshot === undefined
    ? { ...entry, sharedSnapshot: visibleIds.has(entry.handout.id) }
    : entry);
}
