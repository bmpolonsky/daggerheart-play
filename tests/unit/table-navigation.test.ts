import { createGameState } from '../../src/domain/rules/factories';
import { parseRoutedPlayerViewState, resolvePlayerLibraryTarget } from '../../src/ui/vtt/playerView/routedUiState';
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { mapRawAdversary, mapRawRuleItem } from '../../src/domain/content/mappers';
import { createGameHandout, createSceneTableState } from '../../src/domain/rules/factories';
import { createMapAsset, createTableScene } from '../../src/domain/tabletop/factories';
import { createContentState } from '../../src/stores/contentStore';
import { sceneChoices, searchTableLinks, tableLinks } from '../../src/ui/vtt/playerView/tableNavigation';

test('working scenes and live scenes are distinct and thumbnails use portable asset references', () => {
  const local = createMapAsset({ name: 'Файл', mimeType: 'image/webp', storage: 'indexeddb' });
  const a = createTableScene({ name: 'Площадь', backgroundAssetId: local.id });
  const b = createTableScene({ name: 'Башня', backgroundUrl: './image/environment/mountain.webp' });
  const table = createSceneTableState({
    scenes: { [a.id]: a, [b.id]: b }, sceneOrder: [a.id, b.id],
    liveSceneId: b.id, activeSceneId: a.id, assets: { [local.id]: local }
  });
  assert.deepEqual(sceneChoices(table), [
    { title: a.name, image: `asset:${local.id}`, id: a.id, live: false },
    { title: b.name, image: b.backgroundUrl, id: b.id, live: true }
  ]);
});

test('quick navigation respects the role, selected character, drafts and source choices', () => {
  const content = createContentState();
  content.adversaries.push(mapRawAdversary({ name: 'Шпион' }));
  content.rules.push(
    mapRawRuleItem({ name: 'Полёт' }),
    mapRawRuleItem({ name: 'Дополнение', source_slugs: ['hope-and-fear'] }),
    mapRawRuleItem({ name: 'Скрытая статья', hidden: true }),
    mapRawRuleItem({ name: 'Тестовое правило', source_slugs: ['playtest-the-void'] })
  );
  const input = {
    table: createSceneTableState(), content, access: 'core' as const, characterId: 'mine',
    handouts: [
      createGameHandout({ title: 'Письмо', visibleToPlayers: true }),
      createGameHandout({ title: 'Ответ', visibleToPlayers: false })
    ],
    tokens: ['mine', 'other'].map((actorId) => ({
      actorId, id: actorId, kind: 'character' as const, name: actorId, subtitle: '', imageUrl: '', x: 1, y: 1, width: 1, height: 1
    }))
  };
  const player = tableLinks({ ...input, role: 'player' });
  const gm = tableLinks({ ...input, role: 'gm' });
  assert.equal(player.some((link) => link.target.kind === 'scene'), false);
  for (const name of ['Шпион', 'Ответ', 'other', 'Заметки', 'Сцены']) {
    assert.equal(player.some((link) => link.title === name), false);
    assert.ok(gm.some((link) => link.title === name));
  }
  assert.ok(player.some((link) => link.title === 'mine'));
  assert.ok(player.some((link) => link.title === 'Письмо'));
  assert.equal(searchTableLinks(player, 'полет')[0].title, 'Полёт');
  assert.equal(gm.some((link) => link.title === 'Тестовое правило'), false);
  assert.equal(gm.some((link) => link.title === 'Дополнение'), false);
  assert.equal(searchTableLinks(gm, ' ').some((link) => link.target.kind === 'entry'), false);
  const supplement = tableLinks({ ...input, access: 'hope-and-fear', role: 'gm' });
  assert.ok(supplement.some((link) => link.title === 'Дополнение'));
  assert.equal(supplement.some((link) => link.title === 'Тестовое правило'), false);
  const expanded = tableLinks({ ...input, access: 'all', role: 'gm' });
  assert.equal(expanded.some((link) => link.title === 'Скрытая статья'), false);
  assert.ok(expanded.some((link) => link.title === 'Тестовое правило'));
});

test('player library filters hidden and disabled articles, preserves valid deep links on reconnect and finds an offstage hero', () => {
  const content = createContentState();
  content.lastLoadedAt = 'ready';
  content.rules = [
    mapRawRuleItem({ name: 'Открытая', slug: 'visible', source_slugs: ['core'] }),
    mapRawRuleItem({ name: 'Скрытая', slug: 'hidden', hidden: true }),
    mapRawRuleItem({ name: 'Дополнение', slug: 'expansion', source_slugs: ['hope-and-fear'] })
  ];
  const game = { ...createGameState(), contentAccess: 'core' as const };
  for (const slug of ['visible', 'hidden', 'expansion']) {
    const route = parseRoutedPlayerViewState('/library/compendium/rules/' + slug, 'player');
    assert.equal(resolvePlayerLibraryTarget(route, content, game, false).libraryEntrySlug, slug);
    assert.equal(resolvePlayerLibraryTarget(route, content, game, true).libraryEntrySlug, slug === 'visible' ? slug : null);
  }
  const links = tableLinks({ role: 'player', table: createSceneTableState(), content, access: 'core',
    tokens: [], characterId: 'mine', characterName: 'Аврора', handouts: [] });
  assert.equal(searchTableLinks(links, 'Аврора')[0]?.target.kind, 'actor');
});
