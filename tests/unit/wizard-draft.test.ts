import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { WizardDraft, wizardDraftKey } from '../../src/services/WizardDraft';
import { createDefaultCharacterBuilderDraft, isCharacterBuilderDraft } from '../../src/ui/characters/CharacterBuilderService';
import { levelDraft } from '../../src/ui/characters/builder/levelDraft';

const actor = {role:'player' as const, id:'seat'};
const key = wizardDraftKey('game', actor);
const create = () => new WizardDraft(key, createDefaultCharacterBuilderDraft(), isCharacterBuilderDraft);
beforeEach(() => {
  const values = new Map<string,string>();
  vi.stubGlobal('localStorage', {
    getItem: (k:string) => values.get(k) ?? null,
    setItem: (k:string, value:string) => values.set(k,value),
    removeItem: (k:string) => values.delete(k)
  });
});
afterEach(() => vi.unstubAllGlobals());

test('keys isolate games, roles, seats, heroes, and creation from level choices', () => {
  const keys = [key, wizardDraftKey('other', actor), wizardDraftKey('game', {...actor,role:'gm'}),
    wizardDraftKey('game', {...actor,id:'other'}), wizardDraftKey('game',actor,'pc1'),wizardDraftKey('game',actor,'pc2')];
  expect(new Set(keys).size).toBe(keys.length);
});

test('an unfinished trait distribution and an empty mixed ancestry slot survive reload', () => {
  const slot = create();
  const draft = {...slot.initial, traits:{agility:2}, secondaryAncestryId:'', secondaryWeaponId:null, step:'traits'};
  expect(slot.save(JSON.stringify(draft))).toBe(true);
  expect(create().initial).toEqual(draft);
  expect(slot.clear()).toBe(true);
  expect(create().restored).toBe(false);
});

test('a stale editor cannot replace a newer draft or resurrect a submitted one', () => {
  const first = create();
  const second = create();
  expect(first.save(JSON.stringify({...first.initial,name:'Лира'}))).toBe(true);
  const older = create();
  expect(second.save(JSON.stringify({...second.initial,name:'Вера'}))).toBe(false);
  expect(create().initial.name).toBe('Лира');
  expect(first.clear()).toBe(true);
  expect(older.save(JSON.stringify({...older.initial,name:'Вера'}))).toBe(false);
});

test('storage errors and corrupt values leave the form available', () => {
  for (const value of ['bad', 'null', '{"step":"loadout"}',JSON.stringify({...create().initial,traits:{bogus:5}})]) {
    localStorage.setItem(key,value);
    expect(create().restored).toBe(false);
  }
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {throw new Error('quota');} });
  const slot = create();
  expect(slot.save(JSON.stringify({...slot.initial,name:'Лира'}))).toBe(false);
});

test('level drafts cannot follow a level or class change or carry unknown choices', () => {
  const slot = levelDraft(key,2,'Guardian');
  const input = {...slot.initial,step:'review',selectedDomainCardIds:['test-card'],selections:[{choice:'experience',rank:2}]};
  expect(slot.save(JSON.stringify(input))).toBe(true);
  expect(levelDraft(key,2,'Guardian').initial).toEqual(input);
  expect(levelDraft(key,3,'Guardian').restored).toBe(false);
  expect(levelDraft(key,2,'Bard').restored).toBe(false);
  slot.save(JSON.stringify({...input,selections:[{choice:'manual',rank:2}]}));
  expect(levelDraft(key,2,'Guardian').restored).toBe(false);
});
