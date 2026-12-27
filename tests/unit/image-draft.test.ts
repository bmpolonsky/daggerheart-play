import { describe, expect, it } from 'vitest';
import { DraftSession, draftKey, draftRecord, emptyDraft, recentUndo, switchImageMode } from '../../src/tools/image-generator/imageDraft';

function memoryStore() {
  const data = new Map<string, unknown>();
  return {
    async get<T>(key: string) { return (data.get(key) as T) ?? null; },
    async put<T>(key: string, value: T) { data.set(key, value); },
    async delete(key: string) { data.delete(key); }
  };
}

describe('local image drafts', () => {
  it('keeps a legacy wide map when switching modes and reloading another mode', () => {
    const wide = draftRecord({ ...emptyDraft, size: '1536x1024' });
    const portrait = draftRecord(switchImageMode(wide, 'character'));
    expect(portrait.size).toBe('1024x1536');
    expect(switchImageMode(portrait, 'battlemap').size).toBe('1536x1024');
    expect(emptyDraft.size).toBe('1024x1024');
  });

  it('allows only known modes and sizes in remembered formats', () => {
    const previousSizes = JSON.parse('{"location":"bad","character":"1024x1024","token":"secret"}');
    const draft = draftRecord({ ...emptyDraft, previousSizes });
    expect(draft.previousSizes).toEqual({ character: '1024x1024' });
    expect(switchImageMode(draft, 'location').size).toBe('1536x1024');
  });

  it('scopes reads and reset to one world and profile, including signed-out users', async () => {
    const store = memoryStore();
    const sessions = [
      new DraftSession(store, draftKey('one', 'alice')),
      new DraftSession(store, draftKey('one', 'bob')),
      new DraftSession(store, draftKey('one', null)),
      new DraftSession(store, draftKey('two', 'alice')),
      new DraftSession(store, draftKey(null, 'alice')),
      new DraftSession(store, draftKey(null, null))
    ];
    for (const [i, session] of sessions.entries()) {
      expect((await session.load()).draft).toEqual(emptyDraft);
      await session.save({ ...emptyDraft, description: String(i) });
    }
    await sessions[0].clear();
    for (const [i, session] of sessions.entries()) {
      expect((await session.load()).draft.description).toBe(i ? String(i) : '');
    }
  });

  it('whitelists fields and rejects non-local sketches and invalid settings', () => {
    const extra = { ...emptyDraft, gateway: { token: 'secret' }, results: ['image'], tools: { ...emptyDraft.tools, extra: 'ignore' } };
    expect(draftRecord(extra)).toEqual(emptyDraft);
    expect(() => draftRecord({ ...emptyDraft, sketch: 'https://example.org' })).toThrow();
    expect(() => draftRecord({ ...emptyDraft, tools: { ...emptyDraft.tools, penWidth: -1 } })).toThrow();
  });

  it('keeps only the latest contiguous undo frames within the storage budget', () => {
    expect(recentUndo(['a', 'b', null, 'd'])).toEqual(['b', null, 'd']);
    expect(recentUndo([null, 'a'.repeat(256 * 1024), 'd'])).toEqual(['d']);
  });

  it('coalesces rapid writes and waits for pending writes before reset', async () => {
    const store = memoryStore();
    const saved: string[] = [];
    const session = new DraftSession({
      ...store,
      async put<T>(key: string, value: T) {
        saved.push((value as typeof emptyDraft).description);
        await store.put(key, value);
      }
    }, draftKey('world', null));
    const writes = ['a', 'ab', 'abc'].map(description => session.save({ ...emptyDraft, description }));
    expect(session.dirty).toBe(true);
    await Promise.all([...writes, session.clear()]);
    expect(saved).toEqual(['a', 'abc']);
    expect(session.dirty).toBe(false);
    expect((await session.load()).draft).toEqual(emptyDraft);
  });
});
