import { sceneResourceIssues } from './sceneResources';
import type { StoredWorld, WorldGameState } from '../../core/persistence/gameDocumentStore';
import { contentAccessForGame } from '../content/access';

// Imported IDs are fresh, even on a second import. These aliases are used for
// comparison only. Data supplied by an archive never selects a write target.
export type BackupSource = { world: string; games: Record<string, string>; assets: Record<string, string> };

function aliases(ids: string[], supplied?: Record<string, string>) {
  const pairs = ids.map(id => [id, supplied && Object.hasOwn(supplied, id) && typeof supplied[id] === 'string' && supplied[id] || id]);
  // Invalid mappings must never silently collapse two distinct games or files.
  return Object.fromEntries(new Set(pairs.map(pair => pair[1])).size === ids.length ? pairs : ids.map(id => [id, id])) as Record<string, string>;
}

export function sourceOf(world: StoredWorld): BackupSource {
  const source = world.backupSource;
  return {
    world: typeof source?.world === 'string' && source.world || world.id,
    games: aliases(world.order, source?.games),
    assets: aliases(Object.keys(world.shared.assets), source?.assets)
  };
}

export function forkSource(world: StoredWorld, games: Record<string, string>, assets: Record<string, string>): BackupSource {
  const source = sourceOf(world);
  const remap = (ids: Record<string, string>, prior: Record<string, string>) =>
    Object.fromEntries(Object.entries(ids).map(([oldId, id]) => [id, prior[oldId]]));
  // Unchanged IDs require no secondary index or per-world alias copy.
  const changed = Object.entries(remap(assets, source.assets)).filter(([key, original]) => key !== original);
  return { world: source.world, games: remap(games, source.games), assets: Object.fromEntries(changed) };
}

// Preserve array order, event identities, state and user data.
// Ignore update clocks and export paths, never arbitrary date-like text.
function canonical(value: unknown, assets: Record<string, string> = {}): string {
  return JSON.stringify(value, (key, item) => {
    if (key === 'music' && item && typeof item === 'object' && 'deliveryMode' in item) {
      const { revision: _revision, startedAt: _started, ...music } = item;
      item = music;
    }
    if (key === 'updatedAt' || key === 'createdAt' || key === 'resourcePath') return undefined;
    if (typeof item === 'string') {
      if (item.startsWith('asset:') && Object.hasOwn(assets, item.slice(6))) return 'asset:' + assets[item.slice(6)];
      if ((key === 'backgroundAssetId' || key === 'assetId') && Object.hasOwn(assets, item)) return assets[item];
    }
    return item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map(k => [k, item[k]])) : item;
  });
}

function gameData(state: WorldGameState, id: string, assets: Record<string, string>) {
  const { ui: _ui, characters, sceneTable, game, ...rest } = state;
  const { selectedId: _character, ...roster } = characters;
  const { selectedTokenId: _token, bardLibrary, ...table } = sceneTable;
  return {
    ...rest, characters: roster,
    game: { ...game, id, contentAccess: contentAccessForGame(game) },
    sceneTable: {
      ...table, ...(bardLibrary && { bardLibrary: { ...bardLibrary,
        localIds: bardLibrary.localIds.map(key => Object.hasOwn(assets, key) ? assets[key] : key) } })
    }
  };
}

export function worldContent(world: StoredWorld, fileHashes: Record<string, string> = {}): string {
  const source = sourceOf(world);
  const files = Object.fromEntries(Object.entries(world.shared.assets).map(([id, file]) => {
    const key = source.assets[id];
    return [key, { ...file, id: key, hash: fileHashes[id] }];
  }));
  const games = Object.fromEntries(world.order.map(key => {
    const id = source.games[key];
    return [id, gameData(world.games[key].state, id, source.assets)];
  }));
  return canonical({ name: world.name, games, files, catalog: world.shared.customContent }, source.assets);
}

export async function fingerprint(input: string | ArrayBuffer) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const result = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(result), n => n.toString(16).padStart(2, '0')).join('');
}

type Entry = { label: string; value: string };
type Inventory = Map<string, Map<string, Entry>>;
const catalogNames: Record<keyof StoredWorld['shared']['customContent'], string> = {
  adversaries: 'Авторские противники', environments: 'Авторские окружения', classes: 'Классы',
  equipment: 'Снаряжение', ancestries: 'Народы', communities: 'Сообщества', subclasses: 'Подклассы',
  domainCards: 'Карты доменов', cardDomains: 'Домены', beastforms: 'Звериные формы'
};

function inventory(world: StoredWorld, hashes: Record<string, string>): Inventory {
  const groups: Inventory = new Map();
  const source = sourceOf(world);
  const add = (category: string, id: string, label: string, value: unknown) => {
    const group = groups.get(category) ?? new Map<string, Entry>();
    // Duplicate labels are not identity. Keep repeated legacy keys visible.
    let unique = id, n = 1;
    while (group.has(unique)) unique = JSON.stringify([id, n++]);
    group.set(unique, { label: label || 'Без названия', value: canonical(value, source.assets) });
    groups.set(category, group);
  };
  for (const slot of world.order) {
    const id = source.games[slot];
    const state = gameData(world.games[slot].state, id, source.assets);
    const { game, sceneTable, characters, encounter } = state;
    const { handouts, ...details } = game;
    const title = game.name || 'Без названия';
    const name = (label: string) => world.order.length > 1 ? title + ' · ' + label : label;
    const key = (value: string) => JSON.stringify([id, value]);
    add('Игры', id, title, details);
    for (const scene of Object.values(sceneTable.scenes)) add('Сцены', key(scene.id), name(scene.name), scene);
    for (const hero of Object.values(characters.entities)) add('Герои', key(hero.id), name(hero.name), hero);
    for (const item of handouts) add('Раздатки', key(item.id), name(item.title), item);
    for (const enemy of Object.values(encounter.adversaries)) add('Противники в бою', key(enemy.id), name(enemy.name), enemy);
    for (const env of Object.values(encounter.environments)) add('Окружения в бою', key(env.id), name(env.name), env);
    for (const clock of encounter.countdowns) add('Отсчёты', key(clock.id), name(clock.name), clock);
  }
  for (const [key, asset] of Object.entries(world.shared.assets)) {
    const type = asset.mimeType.startsWith('audio/') ? 'Музыка и звуки' : asset.mimeType.startsWith('image/') ? 'Изображения' : 'Другие файлы';
    const id = source.assets[key];
    add(type, id, asset.name, { ...asset, id, hash: hashes[key] });
  }
  for (const [key, category] of Object.entries(catalogNames)) {
    const items = world.shared.customContent[key as keyof typeof catalogNames];
    for (const raw of items) {
      const item = raw as { name?: unknown; slug?: unknown; id?: unknown; title?: unknown } | null;
      const label = String(item?.name || item?.title || item?.slug || (typeof raw === 'string' ? raw : 'Без названия'));
      add(category, String(item?.id ?? item?.slug ?? canonical(raw, source.assets)), label, raw);
    }
  }
  return groups;
}

function differences(a: Inventory, b: Inventory) {
  const keys = new Set([...a.keys(), ...b.keys()]);
  return [...keys].map(category => {
    const left = a.get(category) ?? new Map<string, Entry>();
    const right = b.get(category) ?? new Map<string, Entry>();
    const rows: { here?: string; there?: string }[] = [];
    for (const [key, entry] of left) {
      const peer = right.get(key);
      if (entry.value !== peer?.value) rows.push({ here: entry.label, there: peer?.label });
    }
    for (const [key, entry] of right) if (!left.has(key)) rows.push({ there: entry.label });
    return { category, left: left.size, right: right.size, rows };
  }).filter(group => group.rows.length);
}

export interface WorldSide {
  inventory: Inventory;
  issues: string[];
  name: string;
  date: string;
  fingerprint: string;
  games: number;
  characters: number;
  scenes: number;
  assets: number;
  rolls: number;
  feed: number;
  history: number;
  events: Map<string, string>;
  gamesById: Map<string, { name: string; scene: string; fear: number; roster: string[]; content: string }>;
  shared: string;
}

export async function describeWorld(world: StoredWorld, date: string, hashes: Record<string, string> = {}): Promise<WorldSide> {
  const source = sourceOf(world);
  const result: WorldSide = {
    issues: sceneResourceIssues(world, new Set(Object.keys(hashes).filter(id => hashes[id] === 'missing'))),
    inventory: inventory(world, hashes), name: world.name, date, fingerprint: await fingerprint(worldContent(world, hashes)),
    games: world.order.length, characters: 0, scenes: 0, assets: Object.keys(world.shared.assets).length,
    rolls: 0, feed: 0, history: 0, events: new Map(), gamesById: new Map(),
    shared: await fingerprint(worldContent({ ...world, name: '', order: [] }, hashes))
  };
  for (const key of world.order) {
    const state = world.games[key].state;
    const id = source.games[key];
    const { sceneTable, game, rollLog, feed, characters } = state;
    const roster = Object.values(characters.entities);
    result.gamesById.set(id, {
      name: game.name || 'Без названия', fear: game.fear,
      scene: sceneTable.scenes[sceneTable.liveSceneId]?.name || sceneTable.scenes[sceneTable.activeSceneId]?.name || '—',
      roster: roster.map(c => c.name + ' · ур. ' + c.level),
      content: await fingerprint(canonical(gameData(state, id, source.assets), source.assets))
    });
    result.characters += roster.length;
    result.scenes += Object.keys(sceneTable.scenes).length;
    result.rolls += rollLog.length;
    result.feed += feed.length;
    for (const roll of rollLog) {
      const title = 'title' in roll ? roll.title : roll.actorName;
      result.events.set(JSON.stringify([id, 'roll', roll.id]), 'Бросок · ' + (title || 'Кости') + ('total' in roll ? ' · ' + roll.total : ''));
    }
    for (const item of feed) {
      if (item.type !== 'roll') result.events.set(JSON.stringify([id, 'feed', item.id]), 'Лента · ' + (item.title || item.authorName || 'Событие'));
    }
    for (const character of roster) {
      for (const change of character.changeHistory ?? []) {
        result.history++;
        result.events.set(JSON.stringify([id, 'history', character.id, change.id]), character.name + ' · ' + change.summary);
      }
    }
  }
  return result;
}

export function compareSides(local: WorldSide | undefined, backup: WorldSide) {
  const unique = (side: WorldSide, other: WorldSide) => [...side.events].filter(([id]) => !other.events.has(id)).map(([, label]) => label);
  const rows: { label: string; here: string; there: string }[] = [];
  if (local) {
    for (const id of new Set([...local.gamesById.keys(), ...backup.gamesById.keys()])) {
      const a = local.gamesById.get(id), b = backup.gamesById.get(id);
      if (a?.content === b?.content) continue;
      if (!a || !b || a.name !== b.name) rows.push({ label: 'Игра', here: a?.name ?? '—', there: b?.name ?? '—' });
      if (!a || !b) continue;
      if (a.scene !== b.scene) rows.push({ label: a.name + ' · Сцена', here: a.scene, there: b.scene });
      if (a.fear !== b.fear) rows.push({ label: a.name + ' · Страх', here: String(a.fear), there: String(b.fear) });
      const names = (left: string[], right: string[]) => left.filter(n => !right.includes(n)).join(', ') || '—';
      if (a.roster.join() !== b.roster.join()) rows.push({ label: a.name + ' · Герои', here: names(a.roster, b.roster), there: names(b.roster, a.roster) });
    }
  }
  const groups = local ? differences(local.inventory, backup.inventory) : [];
  const items = groups.flatMap(group => group.rows);
  const counts = {
    here: items.filter(item => !item.there).length,
    there: items.filter(item => !item.here).length,
    changed: items.filter(item => item.here && item.there).length
  };
  return {
    groups, counts, local, backup, rows, same: local?.fingerprint === backup.fingerprint,
    materialsDiffer: !!local && local.shared !== backup.shared,
    onlyHere: local ? unique(local, backup) : [], onlyThere: local ? unique(backup, local) : []
  };
}
export type WorldComparison = ReturnType<typeof compareSides>;
