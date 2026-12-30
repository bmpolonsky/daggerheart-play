import { beforeEach, expect, it, vi } from 'vitest';
import { buildHeroPreparationUrl } from '../../src/domain/p2p/sessionLinks';
import { createCharacter } from '../../src/domain/rules/factories';
import { exportHero } from '../../src/domain/rules/localHeroFile';
import { isHeroTransfer, prepareHero, tableFile, type HeroOffer, type HeroTransfer } from '../../src/domain/rules/heroTransfer';
import { HeroTransferService } from '../../src/services/HeroTransferService';
import { SceneTableService } from '../../src/services/SceneTableService';
import { CharacterService } from '../../src/services/CharacterService';
import type { SyncService } from '../../src/services/SyncService';
import type { P2PSessionState } from '../../src/services/P2PSessionService';
import { charactersStore, gameStore, resetAllStores, sceneTableStore } from '../../src/stores/gameStores';

beforeEach(resetAllStores);

function local(name = 'Лада') {
  const secret = 'Личный текст';
  const character = createCharacter({
    name, level: 4, notes: secret, playerName: secret,
    description: { appearance: secret, demeanor: secret, backstory: secret },
    connections: [{ id: 'friend', prompt: 'Кто', answer: secret }],
    portraitUrl: 'data:image/png;base64,AAAA',
    sheetCards: [{ kind: 'note', name: secret, id: 'n' }, { kind: 'classFeature', name: 'Пение', id: 's' }],
    experiences: [{ id: 'x', name: 'Слух', modifier: 3, notes: secret }]
  });
  return { character, access: 'all' as const };
}

it('links only to the local player under the installation root', () => {
  expect(buildHeroPreparationUrl({ origin: 'https://play.test/?room=abc#/join/abc', basePath: '/play/' }))
    .toBe('https://play.test/play/#/local-player');
});

it('preserves the portable sheet including story, portrait, connections and notes, without editing the source', async () => {
  const source = local();
  const backup = exportHero(source);
  const file = tableFile(source);
  const hero = await prepareHero(backup, 'one');
  expect(backup).toContain('Личный текст');
  expect(exportHero(source)).toBe(backup);
  for (const text of [hero.file, file, JSON.stringify(hero.character)]) {
    expect(text).toContain('Личный текст');
    expect(text).toContain('data:image');
  }
  expect(hero.character).toMatchObject({
    level: 4, experiences: [{ name: 'Слух', modifier: 3 }], inventory: source.character.inventory,
    sheetCards: [{ name: 'Личный текст' }, { name: 'Пение' }],
    connections: source.character.connections, notes: 'Личный текст',
    description: source.character.description, portraitUrl: source.character.portraitUrl, playerName: ''
  });
  expect(hero.character.id).not.toBe(source.character.id);
  expect((await prepareHero(file, 'one')).character.id).toBe(hero.character.id);
  expect((await prepareHero(file, 'two')).character.id).not.toBe(hero.character.id);
  expect((await prepareHero(exportHero(local()), 'one')).character.id).not.toBe(hero.character.id);
});

it('allows a large embedded portrait in the local import without silently stripping it from a network offer', async () => {
  const source = local();
  source.character.portraitUrl = 'data:image/png;base64,' + 'A'.repeat(200000);
  const file = exportHero(source);
  await expect(prepareHero(file, 'game')).rejects.toThrow(/сетевой передачи/);
  expect((await prepareHero(file, 'game', 'file')).character.portraitUrl).toBe(source.character.portraitUrl);
});

it('rejects malformed sheets, excessive resources and non-offer messages', async () => {
  const source = local();
  for (const patch of [{ id: '__proto__' }, { hp: { marked: 0, max: 1e9 } }, { classDisplayName: {} }, { weapons: [null] }]) {
    await expect(prepareHero(JSON.stringify({ ...JSON.parse(exportHero(source)), character: { ...source.character, ...patch } }), 'game')).rejects.toThrow();
  }
  expect(isHeroTransfer({ type: 'playerCharacterCreate' })).toBe(false);
  expect(isHeroTransfer({ type: 'heroOffer', requestId: 'x', roomId: 'r', gameId: 'g', participantId: 'p', file: 'x'.repeat(150001) })).toBe(false);
});

function room() {
  const seats = new SceneTableService();
  const characters = new CharacterService();
  const participantId = seats.createPlayerSeat({ name: 'Игрок' }).id;
  const gameId = gameStore.get().id;
  const roomId = 'ABC123';
  let receive!: (value: HeroTransfer, event: unknown, context: unknown) => void;
  const reply = vi.fn(async (_message: HeroTransfer, _target: string) => true);
  const sync = { subscribeHeroTransfers: (fn: typeof receive) => { receive = fn; }, publishHeroTransfer: reply } as unknown as SyncService;
  const service = new HeroTransferService(sync, seats, characters,
    () => ({ role: 'gm', connected: true, roomId } as P2PSessionState), () => null, () => null, peer => peer !== 'gone', vi.fn());
  service.bind();
  const offer = (requestId = 'first'): HeroOffer => ({
    roomId, gameId, participantId, type: 'heroOffer', requestId, file: tableFile(local(requestId))
  });
  return { service, offer, seats, characters, reply, seat: () => sceneTableStore.get().participants[participantId],
    send: (value: HeroOffer, peer = 'a', verified = true) => receive(value, {}, { sourcePeerId: peer, verifiedSourcePeerId: verified }) };
}

it('ignores unverified, disconnected and foreign senders, rebinds a reconnect only for the unchanged sheet', async () => {
  const { service, offer, send, reply } = room();
  const request = offer();
  send(request, 'a', false);
  send(request, 'gone');
  send({ ...request, roomId: 'FOREIGN' });
  send({ ...request, gameId: 'foreign' });
  send(request);
  send(request);
  await vi.waitFor(() => expect(reply).toHaveBeenCalledTimes(2));
  expect(service.queue$.get()).toHaveLength(1);
  send({ ...request, file: offer('other').file }, 'b');
  expect(service.queue$.get()[0].peer).toBe('a');
  send(request, 'b');
  expect(service.queue$.get()[0].peer).toBe('b');
  expect(charactersStore.get().order).toHaveLength(0);
  service.review(service.queue$.get()[0], false);
  send(request);
  expect(reply).toHaveBeenLastCalledWith(expect.objectContaining({ decision: 'declined' }), 'a');
  expect(service.queue$.get()).toHaveLength(0);
});

it('two simultaneous offers, repeated approval and redelivery create one assigned copy', async () => {
  const { service, offer, send, reply, seat } = room();
  const request = offer();
  send(request);
  send(offer('second'), 'b');
  await vi.waitFor(() => expect(service.queue$.get()).toHaveLength(2));
  const first = service.queue$.get().find(i => i.peer === 'a')!;
  const other = service.queue$.get().find(i => i.peer === 'b')!;
  service.review(first, true);
  service.review(first, true);
  service.review(other, true);
  expect(reply).toHaveBeenLastCalledWith(expect.objectContaining({ decision: 'occupied' }), 'b');
  send(request, 'reloaded');
  await vi.waitFor(() => expect(reply).toHaveBeenLastCalledWith(expect.objectContaining({ decision: 'accepted' }), 'reloaded'));
  expect(() => service.importCopy(first.hero)).toThrow(/уже есть/);
  expect(seat().actorIds).toEqual([first.hero.character.id]);
  expect(charactersStore.get().order).toEqual(seat().actorIds);
  expect(service.queue$.get()).toHaveLength(0);
});

it('rechecks an occupied seat after the preview, for file and approval alike', async () => {
  const { service, seats, characters, seat, send, offer } = room();
  send(offer());
  await vi.waitFor(() => expect(service.queue$.get()).toHaveLength(1));
  const item = service.queue$.get()[0];
  const existing = characters.createCharacter({ name: 'Хозяин' });
  seats.updatePlayerSeat(seat().id, { characterId: existing.id });
  expect(() => service.importCopy(item.hero, seat().id)).toThrow(/занято/);
  service.review(item, true);
  expect(charactersStore.get().order).toEqual([existing.id]);
  expect(seat().actorIds).toEqual([existing.id]);
});

it('expires an abandoned confirmation without blocking a new request from the same player', async () => {
  const { service, send, offer, seat } = room();
  send(offer());
  await vi.waitFor(() => expect(service.queue$.get()).toHaveLength(1));
  const stale = service.queue$.get()[0];
  const clock = vi.spyOn(Date, 'now').mockReturnValue(stale.expires + 1);
  try {
    send(offer('renewed'));
    await vi.waitFor(() => expect(service.queue$.get()[0]?.offer.requestId).toBe('renewed'));
    service.review(stale, true);
    expect(seat().actorIds).toEqual([]);
    expect(charactersStore.get().order).toEqual([]);
  } finally { clock.mockRestore(); }
});
