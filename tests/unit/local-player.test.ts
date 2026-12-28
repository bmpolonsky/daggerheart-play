import { expect, test } from 'vitest';
import { localPlayerLocation, localPlayerTarget, routePathFromLocation } from '../../src/app/routing';
import { createCharacter } from '../../src/domain/rules/factories';
import { exportHero, importHero, roomHeroCopy } from '../../src/domain/rules/localHeroFile';
import { parseRoutedPlayerViewState } from '../../src/ui/vtt/playerView/routedUiState';

test('local hero links retain the same player-only tools and constrain direct navigation', () => {
  for (const path of ['/game', '/library/characters', '/library/compendium/rules/agility', '/library/settings/connection']) {
    const location = localPlayerLocation('pc_123_ab', path);
    const route = routePathFromLocation(location);
    expect(localPlayerTarget(route)).toEqual({ id: 'pc_123_ab', path });
    expect(parseRoutedPlayerViewState(route, 'player')).toEqual(parseRoutedPlayerViewState(path, 'player'));
  }
  const parse = (tail: string) => parseRoutedPlayerViewState('/local-player/pc_a/library/' + tail, 'player');
  expect(parse('compendium/adversaries/dragon').libraryCollection).toBe('rules');
  expect(parse('compendium/environments').libraryCollection).toBe('rules');
  expect(parse('settings/backups').settingsSection).toBe('connection');
  expect(parse('scenes').toolsOpen).toBe(false);
  expect(localPlayerTarget('/local-player/not-a-pc')).toEqual({ id: null, path: '/game' });
});

test('hero file gives each import its own id and contains no session, history or journal', () => {
  const character = createCharacter({ name: 'Кай', notes: 'путь', portraitUrl: 'data:image/webp;base64,eA==',
    playerSyncRevision: { participantId: 'seat', revision: 4, receipts: [] } });
  for (const access of ['all', 'core', 'hope-and-fear'] as const) {
    const text = exportHero({ character, access });
    expect(text).not.toMatch(/playerSyncRevision|changeHistory|participantId|journal/);
    const first = importHero(text);
    const second = importHero(text);
    expect(first.access).toBe(access);
    expect(first.character.id).not.toBe(character.id);
    expect(first.character.id).not.toBe(second.character.id);
    expect(first.character.notes).toBe(character.notes);
    expect(first.character.portraitUrl).toBe(character.portraitUrl);
  }
});

test('invalid, foreign and non-portable hero files are rejected', () => {
  const hero = { character: createCharacter(), access: 'core' as const };
  const valid = JSON.parse(exportHero(hero));
  for (const file of [null, {}, { ...valid, version: 2 }, { ...valid, access: 'custom' },
    ...[{ portraitUrl: 'asset:1' }, { portraitUrl: 'https://example.invalid/photo.jpg' },
      { weapons: [null] }, { name: [] }, { traits: {} }, { level: 0 }, { className: 'constructor' }]
      .map(patch => ({ ...valid, character: { ...hero.character, ...patch } }))]) {
    expect(() => importHero(JSON.stringify(file))).toThrow();
  }
});

test('post-session copy preserves progress without notes, room assets or seat identity', () => {
  const character = createCharacter({
    name: 'Лис', level: 3, playerName: 'Private seat', notes: 'Private notes', portraitUrl: 'asset:private',
    playerSyncRevision: { participantId: 'private-id', revision: 4, receipts: [] }
  });
  character.sheetCards.push({ id: 'note', kind: 'note', name: 'Private card' },
    { id: 'feature', kind: 'classFeature', name: 'Выступление' });
  character.weapons[0].notes = 'Private room weapon note';
  const before = JSON.stringify(character);
  const copy = roomHeroCopy({ character, access: 'hope-and-fear' });
  expect(JSON.stringify(character)).toBe(before);
  expect(JSON.stringify(copy)).not.toMatch(/private|playerSyncRevision/i);
  const withNotes = roomHeroCopy({ character, access: 'hope-and-fear' }, true);
  expect(withNotes.character.notes).toBe(character.notes);
  expect(JSON.stringify(withNotes)).not.toMatch(/Private card|Private room weapon|Private seat|private-id/);
  expect(copy.access).toBe('hope-and-fear');
  expect(copy.character).toMatchObject({ name: 'Лис', level: 3, notes: '', portraitUrl: '', changeHistory: [] });
  expect(copy.character.id).not.toBe(character.id);
  expect(copy.character.sheetCards.map(card => card.name)).toEqual(['Выступление']);
  expect(copy.character.weapons[0].name).toBe(character.weapons[0].name);
});
