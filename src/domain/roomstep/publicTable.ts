import { roomMediaPlan, type RoomMediaPlan } from './roomMedia';
import { readRoomBard, type RoomBard } from './roomBard';
import { createSceneMusicState } from '../audio/sceneAudio';
import { assetIdFromReference } from '../game/assetReferences';
import type { PersistedState, RollLogEntry } from '../rules/types';
import type { MapAsset, TableScene } from '../tabletop/types';

function publicRoll(roll: RollLogEntry) {
  return (!('visibility' in roll) || roll.visibility === 'public') &&
    (!('publication' in roll) || !roll.publication || roll.publication === 'public');
}

// Embedded files were named after the GM's scene by normalizeEmbeddedSceneAssets.
// The title may have changed since import. Cover optimized copies and binary transfers too.
export function publicRoomAsset({ resourcePath, ...asset }: MapAsset): MapAsset {
  if (asset.storage === 'indexeddb') {
    if (/ background(?:\.webp)?$/.test(asset.name)) asset.name = 'Фон сцены';
    if (asset.name.endsWith(' music')) asset.name = 'Музыка сцены';
  }
  return asset;
}

/** A player's view is disposable. Never hydrate this back into the GM's document. */
export function publicTable(source: PersistedState, frame?: RoomBard | null, preloadRoomMedia = false): PersistedState & { bard?: RoomBard; roomMediaV1?: RoomMediaPlan } {
  const { schemaVersion, sceneTable: table, encounter, game, characters } = source;
  const live = table.scenes[table.liveSceneId];
  // A missing live scene must never reveal the GM's current preview.
  if (!live) throw new Error('Сначала покажите сцену игрокам.');
  const scene: TableScene = {
    ...live, name: 'Сцена', notes: '', music: { ...live.music, deliveryMode: 'download' },
    layers: live.layers.filter(layer => layer.visible && layer.kind !== 'annotation'),
    tokens: live.tokens.filter(token => !token.hidden && token.ownership.visibility === 'public')
  };
  const bard = readRoomBard({ bard: frame }, source);
  // Only the ephemeral frame drives playback. Do not also publish an old scene selection.
  if (frame !== undefined) scene.music = createSceneMusicState({ updatedAt: live.updatedAt });
  const visible = new Set(scene.tokens.map(token => token.actor.id));
  const handouts = game.handouts.filter(item => item.visibleToPlayers);
  const published = new Set(handouts.map(item => item.id));
  const feed = source.feed.filter(item =>
    item.visibility === 'public' && (!item.publication || item.publication === 'public') &&
    (item.type !== 'handout' || published.has(item.handout.id)) &&
    (item.type !== 'roll' || publicRoll(item.roll))
  ).slice(0, 200);
  const seats = Object.values(table.participants).filter(p => p.role === 'player');
  const actors = new Set([...seats.flatMap(seat => seat.actorIds), ...visible]);
  const order = characters.order.filter(id => actors.has(id) && Object.hasOwn(characters.entities, id));
  const enemies = encounter.order.filter(id => visible.has(id) && Object.hasOwn(encounter.adversaries, id));
  const view: PersistedState = {
    schemaVersion,
    game: {
      ...game, safetyNotes: '', tableNotes: '', sceneTitle: scene.name, handouts,
      presentedHandoutId: game.presentedHandoutId && published.has(game.presentedHandoutId)
        ? game.presentedHandoutId : null
    },
    ui: { activeScreen: 'dashboard', sidebarCollapsed: false },
    characters: {
      order, selectedId: null, updatedAt: characters.updatedAt,
      entities: Object.fromEntries(order.map(id => {
        // Players share the complete current sheet, including their own notes and relationships.
        // Historical edits may contain removed values and remain local.
        const { changeHistory, ...sheet } = characters.entities[id];
        return [id, sheet];
      }))
    },
    encounter: {
      ...encounter, name: '', environmentNotes: '', order: enemies,
      activeAdversaryId: enemies.includes(encounter.activeAdversaryId ?? '') ? encounter.activeAdversaryId : null,
      adversaries: Object.fromEntries(enemies.map(id => [id, {
        ...encounter.adversaries[id], notes: '', motives: '', summary: '', mainBody: '', features: [], experiences: []
      }])),
      environments: Object.fromEntries(Object.entries(encounter.environments)
        .filter(([id]) => visible.has(id))
        .map(([id, e]) => [id, {
          ...e, notes: '', summary: '', body: '', featureText: '', impulses: '', potentialAdversaries: ''
        }])),
      countdowns: encounter.countdowns.filter(c => c.visibility === 'public').map(({ notes, ...clock }) => clock)
    },
    feed, rollLog: source.rollLog.filter(publicRoll).slice(0, 200),
    sceneTable: {
      schemaVersion: table.schemaVersion, activeSceneId: scene.id, liveSceneId: scene.id, selectedTokenId: null,
      scenes: { [scene.id]: scene }, sceneOrder: [scene.id], assets: {}, musicDeliveryMode: 'download',
      participants: table.participants, updatedAt: table.updatedAt
    }
  };
  const ids = new Set([scene.backgroundAssetId, scene.music.assetId, bard?.snapshot.assetId, ...scene.layers.map(layer => layer.assetId)]);
  // Portraits, handouts, cards and companions can use asset: references.
  // A chat message or note that happens to contain "asset:<id>" cannot grant file access.
  JSON.stringify(view, (field, value) => {
    if (typeof value === 'string' && ['portraitUrl', 'imageUrl', 'backgroundUrl', 'sourceUrl', 'url'].includes(field)) {
      const ref = assetIdFromReference(value);
      if (ref) ids.add(ref);
    }
    return value;
  });
  view.sceneTable.assets = Object.fromEntries(Object.entries(table.assets)
    .filter(([id]) => ids.has(id) && !id.startsWith('bard:')).map(([id, asset]) => [id, publicRoomAsset(asset)]));
  const advertised = { ...view, heroOffersV1: true, ...(preloadRoomMedia ? { roomMediaV1: roomMediaPlan(source) } : {}) };
  return bard ? { ...advertised, bard } : advertised;
}
