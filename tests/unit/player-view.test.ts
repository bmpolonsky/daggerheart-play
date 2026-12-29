import { test } from "vitest";
import assert from "node:assert/strict";
import { buildPreparedHandoutRows, buildPresentedHandoutOverlay, selectPresentedHandout } from "../../src/domain/rules/handouts";
import { createGameHandout, createGameState, createInventoryItem } from "../../src/domain/rules/factories";
import { ActorStatus } from "../../src/domain/rules/statuses";
import { buildCharacterSummary, buildPlayerTokens, buildPlayerViewModel, groupPlayerViewFeatures } from "../../src/domain/tabletop/playerView";
import { defaultCharacterPortraitUrl, defaultSceneImageUrl } from "../../src/domain/tabletop/defaultArt";
import { createLocalParticipant, createMapAsset, createTableScene, createTokenState } from "../../src/domain/tabletop/factories";
import { resetAllStores, charactersStore, sceneTableStore } from "../../src/stores/gameStores";
import { gameService, characterService, encounterService, sceneTableService } from "../../src/services/serviceRegistry";
import { buildSessionRosterActors } from "../../src/ui/vtt/playerView/helpers";
import { resolveMiniDiceLauncherMode, resolveMiniDiceTrayBonusMode } from "../../src/ui/vtt/MiniDiceLauncher";
import { firstCharacter } from "./helpers";

test('session presentation state tracks live scene and presented handout', () => {
  resetAllStores();
  const scene = sceneTableService.createScene({ name: 'Сцена в таверне' });
  assert.equal(sceneTableService.publishScene(scene.id), true);
  assert.equal(sceneTableStore.get().liveSceneId, scene.id);

  const handout = gameService.addHandout({ title: 'Письмо', visibleToPlayers: false });
  assert.equal(gameService.presentHandout(handout.id), true);
  assert.equal(gameService.game$.get().presentedHandoutId, handout.id);
  assert.equal(gameService.game$.get().handouts.find((item) => item.id === handout.id)?.visibleToPlayers, true);

  gameService.updateHandout(handout.id, { visibleToPlayers: false });
  assert.equal(gameService.game$.get().presentedHandoutId, null);
});

test('handout presentation selector exposes only player-visible live handouts', () => {
  const game = createGameState();
  const hidden = createGameHandout();
  game.handouts = [hidden];
  hidden.visibleToPlayers = false;
  game.presentedHandoutId = hidden.id;
  assert.equal(selectPresentedHandout(game), null);
  assert.equal(buildPresentedHandoutOverlay(game), null);

  hidden.visibleToPlayers = true;
  hidden.title = '  ';
  hidden.body = ' First clue. \n\n Second clue. ';
  hidden.imageUrl = ' https://example.test/handout.png ';

  assert.equal(selectPresentedHandout(game)?.id, hidden.id);
  assert.deepEqual(buildPresentedHandoutOverlay(game), {
    id: hidden.id,
    title: 'Материал',
    body: 'First clue. \n\n Second clue.',
    imageUrl: 'https://example.test/handout.png',
    hasBody: true,
    hasImage: true
  });

  game.presentedHandoutId = 'missing';
  assert.equal(buildPresentedHandoutOverlay(game), null);
});

test('prepared handout rows filter title and body and expose delivery status', () => {
  const draft = createGameHandout({ id: 'draft', title: 'Письмо', body: 'След ведёт к башне' });
  const visible = createGameHandout({ id: 'visible', title: 'Карта', body: 'Старый тракт', visibleToPlayers: true });
  const presented = createGameHandout({ id: 'presented', title: 'Печать', body: 'Королевская улика', visibleToPlayers: true });

  assert.deepEqual(buildPreparedHandoutRows([draft, visible, presented], presented.id).map(({ handout, status }) => [handout.id, status]), [
    ['draft', 'draft'],
    ['visible', 'visible'],
    ['presented', 'presented']
  ]);
  assert.deepEqual(buildPreparedHandoutRows([draft, visible, presented], presented.id, 'башне').map(({ handout }) => handout.id), ['draft']);
  assert.deepEqual(buildPreparedHandoutRows([draft, visible, presented], presented.id, 'КАРТА').map(({ handout }) => handout.id), ['visible']);
});

test('character summaries clean legacy Markdown before sheet, preview, or inventory rendering', () => {
  resetAllStores();
  const character = firstCharacter();
  character.armor.feature = 'Очень тяжёлое: −2 к [Уклонению](/rule/evasion)';
  character.inventory = [createInventoryItem({ name: 'Зелье', text: 'Излечите 1d4 [Ран](/rule/hit-points). ![](https://example.test/art.png)' })];
  character.domainCards = [{
    id: 'clean-card',
    name: 'Свет',
    domain: 'Splendor',
    level: 1,
    text: 'Дайте [Надежду](/rule/hope).',
    inLoadout: true,
    tokens: { value: 0, max: 0 }
  }];
  character.sheetCards = [{
    id: 'clean-feature',
    kind: 'classFeature',
    name: 'Свойство',
    subtitle: 'Основа',
    text: 'Отметьте [Стресс](/rule/stress).'
  }];

  const summary = buildCharacterSummary(character);

  assert.equal(summary.armor.feature.includes('/rule/'), false);
  assert.equal(summary.inventory[0]?.text, 'Излечите 1d4 **Ран**.');
  assert.equal(summary.domainCards[0]?.text, 'Дайте **Надежду**.');
  assert.equal(summary.features[0]?.text, 'Отметьте **Стресс**.');
});

test('player view model exposes only public live scene state', () => {
  resetAllStores();
  const character = firstCharacter();
  const game = createGameState();
  const handout = createGameHandout();
  game.handouts = [handout];
  handout.visibleToPlayers = true;
  handout.title = 'Карта руин';
  game.presentedHandoutId = handout.id;
  game.fear = 3;

  const scene = createTableScene({
    name: 'Публичная сцена',
    backgroundUrl: 'https://example.test/scene.webp',
    allowTokenOverflow: true,
    tokens: [
      createTokenState({ kind: 'character', id: character.id }, { id: 'visible-token', x: 120, y: 220 }),
      createTokenState({ kind: 'character', id: character.id }, { id: 'hidden-token', hidden: true }),
      createTokenState({ kind: 'character', id: character.id }, { id: 'gm-token', ownership: { ownerId: null, editableBy: ['gm'], visibility: 'gm' } })
    ]
  });

  const model = buildPlayerViewModel({
    game,
    characters: charactersStore.get(),
    encounter: encounterService.encounter$.get(),
    liveScene: scene,
    assets: {},
    assetUrls: {},
    rollLog: [{ id: 'log-1', type: 'manual', createdAt: '2026-05-21T00:00:00.000Z', title: 'Сводка', text: 'Игроки входят в зал.' }]
  });

  assert.equal(model.scene.imageUrl, 'https://example.test/scene.webp');
  assert.equal(model.scene.allowTokenOverflow, true);
  assert.equal(model.fear.value, 3);
  assert.deepEqual(model.tokens.map((token) => token.id), ['visible-token']);
  assert.equal(model.handout?.title, 'Карта руин');
  assert.equal(model.latestRoll?.title, 'Сводка');
  assert.equal(model.character, null);

  const assigned = characterService.createCharacter({
    name: 'Назначенный герой',
    className: 'Sorcerer',
    thresholds: { major: 8, severe: 16 },
    experiences: [{ id: 'exp-pyro', name: 'Pyromaniac', modifier: 2 }],
    weapons: [{ id: 'weapon-bow', name: 'Shortbow', trait: 'finesse', range: 'Far', damageFormula: '1d8+1', damageType: 'physical' }],
    domainCards: [{
      id: 'card-flight',
      name: 'Flight',
      domain: 'Grace',
      level: 1,
      cost: '1 Hope',
      text: 'Take flight for a scene.',
      inLoadout: true,
      tokens: { value: 2, max: 6 }
    }, {
      id: 'card-archive',
      name: 'Archived Spell',
      domain: 'Codex',
      level: 2,
      cost: '1 Stress',
      text: 'Kept outside the loadout.',
      inLoadout: false,
      tokens: { value: 0, max: 0 }
    }],
    sheetCards: [
      { id: 'sheet-ancestry-ribbet', kind: 'ancestry', name: 'Ribbet', subtitle: 'Ancestry', text: 'The ancestry card is not a feature row.' },
      { id: 'feature-ribbet', kind: 'ancestryFeature', name: 'Ribbet Leap', subtitle: 'Ancestry', text: 'Leap with ease.' },
      { id: 'sheet-community-wildborne', kind: 'community', name: 'Wildborne', subtitle: 'Community', text: 'The community card is not a feature row.' },
      { id: 'sheet-subclass-beastbound', kind: 'subclass', name: 'Beastbound', subtitle: 'Subclass', text: 'The subclass card is not a feature row.' },
      { id: 'feature-subclass', kind: 'subclassFeature', name: 'Companion', subtitle: 'Foundation', text: 'Work with a companion.' },
      { id: 'feature-specialization', kind: 'subclassFeature', name: 'Advanced Companion', subclassTier: 'specialization', text: 'Improve the companion.' },
      { id: 'feature-mastery', kind: 'subclassFeature', name: 'Master Companion', subclassTier: 'mastery', text: 'Perfect the companion.' },
      { id: 'sheet-domain-flight', kind: 'domainCard', name: 'Flight', subtitle: 'Grace', text: 'Take flight for a scene.' },
      { id: 'sheet-item-lantern', kind: 'item', name: 'Lantern', text: 'A reliable light.' },
      { id: 'sheet-note-background', kind: 'note', name: 'Background', text: 'Private sheet note.' }
    ],
    inventory: [createInventoryItem({ name: 'Lantern' }), createInventoryItem({ name: 'Rope' })],
    conditions: [{ id: 'condition-hidden', name: ActorStatus.Hidden, notes: 'Hard to spot.' }]
  });
  sceneTableService.assignLocalPlayerCharacter(assigned.id);
  assert.deepEqual(sceneTableStore.get().participants['local-player']?.actorIds, [assigned.id]);
  const seat = sceneTableService.createPlayerSeat({ name: 'Лея', characterId: assigned.id });
  assert.equal(sceneTableStore.get().participants[seat.id]?.name, 'Лея');
  assert.deepEqual(sceneTableStore.get().participants[seat.id]?.actorIds, [assigned.id]);
  sceneTableService.updatePlayerSeat(seat.id, { name: 'Лея Шторм', characterId: null });
  assert.equal(sceneTableStore.get().participants[seat.id]?.name, 'Лея Шторм');
  assert.deepEqual(sceneTableStore.get().participants[seat.id]?.actorIds, []);
  sceneTableService.removePlayerSeat(seat.id);
  assert.equal(sceneTableStore.get().participants[seat.id], undefined);
  const assignedModel = buildPlayerViewModel({
    game,
    characters: charactersStore.get(),
    encounter: encounterService.encounter$.get(),
    liveScene: scene,
    assets: {},
    assetUrls: {},
    rollLog: [],
    playerCharacterId: assigned.id
  });
  assert.equal(assignedModel.character?.id, assigned.id);
  assert.equal(assignedModel.character?.className, 'Sorcerer');
  assert.equal(assignedModel.character?.subtitle.includes('Чародей'), true);
  assert.equal(assignedModel.character?.thresholds.major, 8);
  assert.deepEqual(assignedModel.character?.weapons.map((weapon) => weapon.name), ['Shortbow']);
  assert.deepEqual(assignedModel.character?.experiences.map((experience) => experience.name), ['Pyromaniac']);
  assert.deepEqual(assignedModel.character?.loadoutCards.map((card) => card.name), ['Flight']);
  assert.deepEqual(assignedModel.character?.loadoutCards.map((card) => card.domain), ['Grace']);
  assert.deepEqual(assignedModel.character?.loadoutCards.map((card) => card.domainLabel), ['Грация']);
  assert.deepEqual(assignedModel.character?.domainCards.map((card) => [card.name, card.inHand]), [
    ['Flight', true],
    ['Archived Spell', false]
  ]);
  assert.deepEqual(assignedModel.character?.features.map((feature) => feature.name), ['Ribbet Leap', 'Companion', 'Advanced Companion', 'Master Companion']);
  assert.deepEqual(assignedModel.character?.features.map((feature) => feature.subtitle), ['Ancestry', 'Основа', 'Специализация', 'Мастерство']);
  assert.deepEqual(assignedModel.character?.features.map((feature) => feature.sourceLabel), [
    'Родословная',
    'Подкласс — Основа',
    'Подкласс — Специализация',
    'Подкласс — Мастерство'
  ]);
  assert.deepEqual(groupPlayerViewFeatures([
    { id: 'other', name: 'Другое', subtitle: '', sourceLabel: 'Особенность', text: '' },
    ...(assignedModel.character?.features ?? [])
  ]).map((group) => [group.label, group.features.map((feature) => feature.name)]), [
    ['Подкласс', ['Companion', 'Advanced Companion', 'Master Companion']],
    ['Родословная', ['Ribbet Leap']],
    ['Остальное', ['Другое']]
  ]);
  assert.deepEqual(assignedModel.character?.inventory.map((item) => item.name), ['Lantern', 'Rope']);
  assert.deepEqual(assignedModel.character?.conditions.map((condition) => condition.name), [ActorStatus.Hidden]);
});

test('player view exposes a ranger companion as its own scene token', () => {
  resetAllStores();
  const character = firstCharacter();
  characterService.ensureRangerCompanion(character.id, {
    name: 'Искра',
    imageUrl: 'https://example.test/spark.webp'
  });
  const scene = createTableScene({
    tokens: [
      createTokenState({ kind: 'companion', id: character.id }, { id: 'companion-token', x: 240, y: 320 })
    ]
  });

  const model = buildPlayerViewModel({
    game: createGameState(),
    characters: charactersStore.get(),
    encounter: encounterService.encounter$.get(),
    liveScene: scene,
    assets: {},
    assetUrls: {},
    rollLog: [],
    playerCharacterId: character.id
  });

  assert.deepEqual(model.tokens.map((token) => ({
    id: token.id,
    actorId: token.actorId,
    kind: token.kind,
    name: token.name,
    imageUrl: token.imageUrl
  })), [{
    id: 'companion-token',
    actorId: character.id,
    kind: 'companion',
    name: 'Искра',
    imageUrl: 'https://example.test/spark.webp'
  }]);
});

test('player view omits orphaned scene tokens whose actors no longer exist', () => {
  const scene = createTableScene({
    tokens: [createTokenState({ kind: 'character', id: 'deleted-character' }, { x: 240, y: 320 })]
  });
  const model = buildPlayerViewModel({
    game: createGameState(),
    characters: { entities: {}, order: [], selectedId: null, updatedAt: '2026-08-01T00:00:00.000Z' },
    encounter: encounterService.encounter$.get(),
    liveScene: scene,
    assets: {},
    assetUrls: {},
    rollLog: []
  });

  assert.deepEqual(model.tokens, []);
});

test('mini dice launcher mode follows role and selected actor', () => {
  assert.equal(resolveMiniDiceLauncherMode({ role: 'player', selectedActorKind: null }), 'duality');
  assert.equal(resolveMiniDiceLauncherMode({ role: 'gm', selectedActorKind: 'character' }), 'duality');
  assert.equal(resolveMiniDiceLauncherMode({ role: 'gm', selectedActorKind: 'adversary' }), 'd20');
  assert.equal(resolveMiniDiceLauncherMode({ role: 'gm', selectedActorKind: null }), 'd20');
});

test('mini dice tray bonus mode follows actual tray dice', () => {
  assert.equal(resolveMiniDiceTrayBonusMode({ hasHope: true, hasFear: true, dieSides: [] }), 'duality');
  assert.equal(resolveMiniDiceTrayBonusMode({ hasHope: false, hasFear: false, dieSides: [20] }), 'd20');
  assert.equal(resolveMiniDiceTrayBonusMode({ hasHope: true, hasFear: true, dieSides: [20] }), 'mixed');
  assert.equal(resolveMiniDiceTrayBonusMode({ hasHope: false, hasFear: false, dieSides: [20, 20] }), 'mixed');
});

test('default table art uses one stable scene fallback and character ancestry', () => {
  resetAllStores();
  const tavernScene = createTableScene({ name: 'Сцена в таверне', backgroundUrl: '' });
  const tacticalScene = createTableScene({ name: 'Безымянная схватка', mode: 'tactical', backgroundUrl: '' });
  assert.equal(defaultSceneImageUrl(tavernScene), './image/environment/hallow-temple.webp');
  assert.equal(defaultSceneImageUrl(tacticalScene), './image/environment/hallow-temple.webp');

  const elf = characterService.createCharacter({ name: 'Лея', ancestry: 'Эльф', portraitUrl: '' });
  const unknown = characterService.createCharacter({ name: 'Без портрета', ancestry: '', portraitUrl: '' });
  assert.equal(defaultCharacterPortraitUrl(elf), './image/ancestry/card/elf.jpg');
  assert.notEqual(defaultCharacterPortraitUrl(unknown), './image/ancestry/card/ribbet.jpg');

  const model = buildPlayerViewModel({
    game: createGameState(),
    characters: charactersStore.get(),
    encounter: encounterService.encounter$.get(),
    liveScene: createTableScene({
      name: 'Лесная засада',
      backgroundUrl: '',
      tokens: [createTokenState({ kind: 'character', id: elf.id })]
    }),
    assets: {},
    assetUrls: {},
    rollLog: [],
    playerCharacterId: elf.id
  });
  assert.equal(model.scene.imageUrl, './image/environment/hallow-temple.webp');
  assert.equal(model.character?.portraitUrl, './image/ancestry/card/elf.jpg');
  assert.equal(model.tokens[0]?.imageUrl, './image/ancestry/card/elf.jpg');
});

test('player view waits for referenced scene asset instead of showing fallback art', () => {
  resetAllStores();
  const asset = createMapAsset({
    id: 'scene-bg-asset',
    name: 'Сцена мастера',
    mimeType: 'image/webp',
    storage: 'indexeddb'
  });
  const scene = createTableScene({
    backgroundAssetId: asset.id,
    backgroundUrl: ''
  });

  const pendingModel = buildPlayerViewModel({
    game: createGameState(),
    characters: charactersStore.get(),
    encounter: encounterService.encounter$.get(),
    liveScene: scene,
    assets: { [asset.id]: asset },
    assetUrls: {},
    rollLog: []
  });
  assert.equal(pendingModel.scene.imageUrl, '');

  const readyModel = buildPlayerViewModel({
    game: createGameState(),
    characters: charactersStore.get(),
    encounter: encounterService.encounter$.get(),
    liveScene: scene,
    assets: { [asset.id]: asset },
    assetUrls: { [asset.id]: 'blob:http://localhost/scene-bg-asset' },
    rollLog: []
  });
  assert.equal(readyModel.scene.imageUrl, 'blob:http://localhost/scene-bg-asset');
});

test('player view model does not fall back to GM-selected or unassigned characters', () => {
  resetAllStores();
  const selected = firstCharacter();
  const unassigned = characterService.createCharacter({ name: 'Неназначенный герой' });
  characterService.selectCharacter(selected.id);

  const game = createGameState();
  const privateHandout = createGameHandout();
  game.handouts = [privateHandout];
  privateHandout.visibleToPlayers = false;
  privateHandout.title = 'Секрет GM';
  privateHandout.body = 'Не показывать игрокам.';
  game.presentedHandoutId = privateHandout.id;

  const scene = createTableScene({
    tokens: [
      createTokenState({ kind: 'character', id: selected.id }, { id: 'selected-public-token' }),
      createTokenState({ kind: 'character', id: unassigned.id }, { id: 'unassigned-hidden-token', hidden: true })
    ]
  });

  const model = buildPlayerViewModel({
    game,
    characters: charactersStore.get(),
    encounter: encounterService.encounter$.get(),
    liveScene: scene,
    assets: {},
    assetUrls: {},
    rollLog: []
  });

  assert.equal(model.character, null);
  assert.equal(model.handout, null);
  assert.deepEqual(model.tokens.map((token) => token.id), ['selected-public-token']);

  const assignedModel = buildPlayerViewModel({
    game,
    characters: charactersStore.get(),
    encounter: encounterService.encounter$.get(),
    liveScene: scene,
    assets: {},
    assetUrls: {},
    rollLog: [],
    playerCharacterId: unassigned.id
  });

  assert.equal(assignedModel.character?.id, unassigned.id);
});

test('player session roster exposes only the assigned character', () => {
  resetAllStores();
  const own = firstCharacter();
  const other = characterService.createCharacter({ name: 'Чужой герой' });
  const scene = createTableScene({
    tokens: [
      createTokenState({ kind: 'character', id: own.id }, { id: 'own-token' }),
      createTokenState({ kind: 'character', id: other.id }, { id: 'other-token' })
    ]
  });
  const model = buildPlayerViewModel({
    game: createGameState(),
    characters: charactersStore.get(),
    encounter: encounterService.encounter$.get(),
    liveScene: scene,
    assets: {},
    assetUrls: {},
    rollLog: [],
    playerCharacterId: own.id,
    role: 'player'
  });

  assert.deepEqual(model.tokens.map((token) => token.id), ['own-token', 'other-token']);
  const playerRoster = buildSessionRosterActors({
    tokens: model.tokens,
    characters: charactersStore.get(),
    adversaries: encounterService.encounter$.get().adversaries,
    role: 'player',
    playerCharacterId: own.id,
    activationQueue: [],
    presence: {}
  });
  assert.deepEqual(playerRoster.map((actor) => actor.actorId), [own.id]);

  const gmRoster = buildSessionRosterActors({
    tokens: model.tokens,
    characters: charactersStore.get(),
    adversaries: encounterService.encounter$.get().adversaries,
    role: 'gm',
    playerCharacterId: own.id,
    activationQueue: [],
    presence: {}
  });
  assert.ok(gmRoster.some((actor) => actor.actorId === other.id));
  const ownGmActor = gmRoster.find((actor) => actor.actorId === own.id);
  assert.deepEqual(ownGmActor?.hope, own.hope);
  assert.deepEqual(ownGmActor?.hp, own.hp);
  assert.deepEqual(ownGmActor?.stress, own.stress);
});

test('GM roster nests a lightweight companion under its owner with scene controls and stress', () => {
  resetAllStores();
  const owner = firstCharacter();
  characterService.ensureRangerCompanion(owner.id, {
    name: 'Дружок',
    imageUrl: '/companion.png',
    evasion: 12,
    stress: { marked: 1, max: 3 }
  });
  const characters = charactersStore.get();
  const scene = createTableScene({
    tokens: [
      createTokenState({ kind: 'character', id: owner.id }, { id: 'owner-token' }),
      createTokenState({ kind: 'companion', id: owner.id }, { id: 'companion-token' })
    ]
  });
  const model = buildPlayerViewModel({
    game: createGameState(),
    characters,
    encounter: encounterService.encounter$.get(),
    liveScene: scene,
    assets: {},
    assetUrls: {},
    rollLog: [],
    role: 'gm'
  });
  const roster = buildSessionRosterActors({
    tokens: model.tokens,
    characters,
    adversaries: encounterService.encounter$.get().adversaries,
    role: 'gm',
    activationQueue: [],
    presence: {}
  });
  const ownerIndex = roster.findIndex((actor) => actor.kind === 'character' && actor.actorId === owner.id);
  const companion = roster[ownerIndex + 1];

  assert.equal(companion?.kind, 'companion');
  assert.equal(companion?.name, 'Дружок');
  assert.equal(companion?.subtitle, 'Уклонение 12');
  assert.equal(companion?.ownerName, owner.name);
  assert.equal(companion?.tokenId, 'companion-token');
  assert.equal(companion?.isOnScene, true);
  assert.deepEqual(companion?.stress, { marked: 1, max: 3 });
  assert.equal(companion?.hope, undefined);
  assert.equal(companion?.hp, undefined);
  assert.equal(companion?.presence, undefined);
});

test('GM roster keeps adversary tracks beside the shared participant list', () => {
  resetAllStores();
  const adversary = encounterService.createAdversary({
    name: 'Страж ворот',
    hp: { marked: 2, max: 5 },
    stress: { marked: 1, max: 3 }
  });
  const scene = createTableScene({
    tokens: [createTokenState({ kind: 'adversary', id: adversary.id }, { id: 'adversary-token' })]
  });
  const model = buildPlayerViewModel({
    game: createGameState(),
    characters: charactersStore.get(),
    encounter: encounterService.encounter$.get(),
    liveScene: scene,
    assets: {},
    assetUrls: {},
    rollLog: [],
    role: 'gm'
  });
  const roster = buildSessionRosterActors({
    tokens: model.tokens,
    characters: charactersStore.get(),
    adversaries: encounterService.encounter$.get().adversaries,
    role: 'gm',
    activationQueue: [],
    presence: {}
  });
  const actor = roster.find((item) => item.kind === 'adversary' && item.actorId === adversary.id);

  assert.equal(actor?.subtitle, 'Ранг 1 / Рядовой');
  assert.deepEqual(actor?.hp, { marked: 2, max: 5 });
  assert.deepEqual(actor?.stress, { marked: 1, max: 3 });
});

test('player view model exposes adversary details only to GM role', () => {
  resetAllStores();
  const adversary = encounterService.createAdversary({
    name: 'Ржавый рыцарь',
    tier: 2,
    difficulty: 14,
    imageUrl: 'https://example.test/knight.png',
    summary: 'Хранит [старые ворота](/rule/far).',
    features: [{
      id: 'rust-call',
      name: 'Ржавый зов',
      kind: 'fear',
      cost: 'Страх',
      text: '[Потратьте Страх](/rule/spending-fear), чтобы **активировать** стражей.'
    }]
  });
  const scene = createTableScene({
    tokens: [
      createTokenState({ kind: 'adversary', id: adversary.id }, { id: 'adversary-token' })
    ]
  });
  const baseInput = {
    game: createGameState(),
    characters: charactersStore.get(),
    encounter: encounterService.encounter$.get(),
    liveScene: scene,
    assets: {},
    assetUrls: {},
    rollLog: []
  };

  const playerModel = buildPlayerViewModel({ ...baseInput, role: 'player' });
  const gmModel = buildPlayerViewModel({ ...baseInput, role: 'gm' });

  assert.deepEqual(playerModel.tokens.map((token) => token.name), ['Ржавый рыцарь']);
  assert.equal(playerModel.adversaries[adversary.id], undefined);
  assert.equal(gmModel.adversaries[adversary.id]?.name, 'Ржавый рыцарь');
  assert.equal(gmModel.adversaries[adversary.id]?.portraitUrl, 'https://example.test/knight.png');
  assert.equal(gmModel.adversaries[adversary.id]?.notes, 'Хранит **старые ворота**.');
  assert.equal(gmModel.adversaries[adversary.id]?.features[0]?.text, '**Потратьте Страх**, чтобы **активировать** стражей.');
});

test('player view model exposes environment tokens but keeps environment details GM-only', () => {
  resetAllStores();
  const environment = encounterService.createEnvironment({
    name: 'Штормовой мост',
    tier: 2,
    difficulty: 15,
    typeName: 'Опасное окружение',
    summary: 'Мост раскачивается над бездной.',
    featureText: '**Потратьте Страх**, чтобы сорвать крепление.',
    imageUrl: 'https://example.test/bridge.png'
  });
  const scene = createTableScene({
    tokens: [
      createTokenState({ kind: 'environment', id: environment.id }, { id: 'environment-token' })
    ]
  });
  const baseInput = {
    game: createGameState(),
    characters: charactersStore.get(),
    encounter: encounterService.encounter$.get(),
    liveScene: scene,
    assets: {},
    assetUrls: {},
    rollLog: []
  };

  const playerModel = buildPlayerViewModel({ ...baseInput, role: 'player' });
  const gmModel = buildPlayerViewModel({ ...baseInput, role: 'gm' });

  assert.deepEqual(playerModel.tokens.map((token) => `${token.kind}:${token.name}`), ['environment:Штормовой мост']);
  assert.equal(playerModel.tokens[0]?.subtitle, '');
  assert.equal(gmModel.tokens[0]?.subtitle, '');
  const gmRoster = buildSessionRosterActors({
    tokens: gmModel.tokens,
    characters: charactersStore.get(),
    adversaries: encounterService.encounter$.get().adversaries,
    environments: encounterService.encounter$.get().environments,
    role: 'gm',
    activationQueue: [],
    presence: {}
  });
  assert.equal(gmRoster.find((actor) => actor.actorId === environment.id)?.subtitle, 'Сложность 15');
  assert.equal(encounterService.encounter$.get().environments[environment.id]?.featureText, '**Потратьте Страх**, чтобы сорвать крепление.');
});

test('player view model leaves adversary portrait empty when library art is missing', () => {
  resetAllStores();
  const adversary = encounterService.createAdversary({
    name: 'Гигантская Крыса',
    notes: 'Грызун размером с кошку, мастер выживания'
  });
  const scene = createTableScene({
    tokens: [
      createTokenState({ kind: 'adversary', id: adversary.id }, { id: 'rat-token' })
    ]
  });

  const model = buildPlayerViewModel({
    game: createGameState(),
    characters: charactersStore.get(),
    encounter: encounterService.encounter$.get(),
    liveScene: scene,
    assets: {},
    assetUrls: {},
    rollLog: [],
    role: 'gm'
  });

  assert.equal(model.tokens[0]?.imageUrl, '');
  assert.equal(model.adversaries[adversary.id]?.portraitUrl, '');
});

test('table token identifies the assigned player instead of repeating the character level', () => {
  resetAllStores();
  const character = characterService.createCharacter({ name: 'Hero', playerName: 'Previous player', level: 4 });
  const tokens = [createTokenState({ kind: 'character', id: character.id })];
  const characters = charactersStore.get().entities;
  const encounter = encounterService.encounter$.get();
  const seat = createLocalParticipant({ id: 'current-seat', role: 'player', name: 'Current player', actorIds: [character.id], connected: true });
  for (const role of ['gm','player'] as const) {
    assert.equal(buildPlayerTokens(tokens, characters, encounter, role, { [seat.id]: seat })[0].subtitle, 'Current player');
    assert.equal(buildPlayerTokens(tokens, characters, encounter, role)[0].subtitle, 'Previous player');
  }
});

test('roll feed exposes the actor and assigned player even away from the live scene', () => {
  resetAllStores();
  const hero = characterService.createCharacter({ name: 'Вейл', playerName: 'Старое имя' });
  const seat = createLocalParticipant({ role: 'player', name: 'Саша', actorIds: [hero.id], connected: true });
  const manual = { type: 'manual' as const, createdAt: '2026-12-29T00:00:00Z', title: 'Проверка', text: '1d6 = 4',
    formula: '1d6', actorId: hero.id, actorName: hero.name,
    terms: [{ sign: 1 as const, count: 1, sides: 6, rolls: [4], subtotal: 4 }], total: 4,
    visibility: 'public' as const, publication: 'public' as const };
  for (const role of ['gm','player'] as const) {
    const model = buildPlayerViewModel({
      game: createGameState(), characters: charactersStore.get(), encounter: encounterService.encounter$.get(),
      liveScene: createTableScene(), assets: {}, assetUrls: {}, participants: { [seat.id]: seat }, role,
      rollLog: [{ ...manual, id: 'hero-roll' }, { ...manual, id: 'gm-roll', actorId: undefined, actorName: 'Мастер' }]
    });
    assert.equal(model.activity[0].roll?.actorName, 'Вейл');
    assert.equal(model.activity[0].playerName, 'Саша');
    assert.equal(model.activity[1].roll?.actorName, 'Мастер');
    assert.equal(model.activity[1].playerName, undefined);
  }
});
