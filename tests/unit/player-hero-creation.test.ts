import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createCharacter } from '../../src/domain/rules/factories';
import { createLocalParticipant } from '../../src/domain/tabletop/factories';
import { PlayerHeroCreation, createdHeroId, creationDraftKey } from '../../src/services/p2p/PlayerHeroCreation';
import { wizardDraftKey } from '../../src/services/WizardDraft';

const scope = { roomId: 'ROOM01', gameId: 'world', participantId: 'seat' };
const key = creationDraftKey(scope);
const form = JSON.stringify({ name: 'Тень', step: 'loadout' });
const draft = { name: 'Тень', id: 'existing' };
const seat = createLocalParticipant({ id: 'seat', role: 'player' });

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, value: string) => values.set(k, value),
    removeItem: (k: string) => values.delete(k)
  });
  localStorage.setItem(key, form);
});
afterEach(() => vi.unstubAllGlobals());

test('only a matching authoritative assigned hero clears the request and its original form', () => {
  const q = new PlayerHeroCreation();
  expect(q.enqueue(scope, form, draft)).toBe(true);
  expect(q.enqueue(scope, form, draft)).toBe(false);
  const msg = q.reconcile(scope, seat, {}, false, true)!;
  const id = createdHeroId(msg.requestId)!;
  expect(id).not.toBe(draft.id);
  expect(q.reconcile(scope, seat, {}, true, true)).toBeNull();
  const restored = new PlayerHeroCreation();
  expect(restored.reconcile(scope, seat, {}, true, true)).toEqual(msg);
  const assigned = { ...seat, actorIds: [id] };
  const heroes = { [id]: createCharacter({ id, name: draft.name }) };
  restored.reconcile(scope, assigned, heroes, false, true);
  restored.reconcile(scope, assigned, {}, true, true);
  expect(localStorage.getItem(key)).toBe(form);
  expect(restored.status$.get()?.requestId).toBe(msg.requestId);
  restored.reconcile(scope, assigned, heroes, true, true);
  expect(localStorage.getItem(key)).toBeNull();
  expect(restored.status$.get()).toBeNull();
  expect(new PlayerHeroCreation().reconcile(scope, seat, {}, true, true)).toBeNull();
});

test('another seat, room, GM and local hero do not share a pending request', () => {
  const q = new PlayerHeroCreation();
  expect(q.enqueue(scope, form, draft)).toBe(true);
  for (const other of [{ roomId: 'ROOM02' }, { gameId: 'other' }, { participantId: 'two' }]) {
    expect(q.reconcile({ ...scope, ...other }, seat, {}, true, true)).toBeNull();
  }
  expect(key).not.toBe(wizardDraftKey('world', { role: 'gm', id: 'seat' }));
  expect(key).not.toBe(wizardDraftKey('local-player', { role: 'player', id: 'local-player' }));
  expect(q.reconcile(scope, seat, {}, true, false)).toBeNull();
  expect(q.reconcile(scope, seat, {}, true, true)?.draft).toEqual(draft);
});

test('a changed assignment suspends replay across reload until an explicit choice', () => {
  const q = new PlayerHeroCreation();
  q.enqueue(scope, form, draft);
  const other = createCharacter({ name: draft.name });
  expect(q.reconcile(scope, { ...seat, actorIds: [other.id] }, { [other.id]: other }, true, true)).toBeNull();
  const restored = new PlayerHeroCreation();
  expect(restored.reconcile(scope, seat, {}, true, true)).toBeNull();
  const paused = restored.status$.get()!;
  expect(paused.paused).toBe(true);
  expect(restored.stopRetrying(paused)).toBe(true);
  expect(localStorage.getItem(key)).toBe(form);
  expect(restored.enqueue(scope, form, draft)).toBe(true);
  expect(q.stopRetrying(paused)).toBe(false);
});

test('failed storage blocks submission and a late snapshot cannot erase newer work in another tab', () => {
  const q = new PlayerHeroCreation();
  const write = vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => { throw Error('quota'); });
  expect(q.enqueue(scope, form, draft)).toBe(false);
  expect(q.reconcile(scope, seat, {}, true, true)).toBeNull();
  write.mockRestore();
  expect(q.enqueue(scope, form, draft)).toBe(true);
  const id = createdHeroId(q.reconcile(scope, seat, {}, true, true)!.requestId)!;
  localStorage.setItem(key, 'newer');
  q.reconcile(scope, { ...seat, actorIds: [id] }, { [id]: createCharacter({ id }) }, true, true);
  expect(localStorage.getItem(key)).toBe('newer');
  expect(q.status$.get()).toBeNull();
});
