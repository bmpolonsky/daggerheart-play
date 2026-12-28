import { expect, test } from 'vitest';
import { bardTracks } from '../../src/domain/audio/bard';
import { readBardLibrary, withTrack } from '../../src/domain/audio/bardLibrary';
import { createSceneTableState } from '../../src/domain/rules/factories';
import { createMapAsset } from '../../src/domain/tabletop/factories';
import { BardService } from '../../src/services/BardService';
import { createFakeSceneAudioElement } from './helpers';

const track = (id: string) => createMapAsset({ id, name: id + '.wav', mimeType: 'audio/wav', storage: 'indexeddb' });
const assets = { a: track('a'), b: track('b'), image: { ...track('image'), mimeType: 'image/png' } };

test('only legacy games inherit local audio, new games sharing the same files are independent', () => {
  const fresh = createSceneTableState({ assets });
  const legacy = createSceneTableState({ ...fresh, bardLibrary: undefined });
  expect(fresh.bardLibrary?.localIds).toEqual([]);
  expect(legacy.bardLibrary?.localIds).toEqual(['a', 'b']);
  const changed = withTrack(legacy.bardLibrary!, 'b', false);
  expect(createSceneTableState({ ...legacy, bardLibrary: changed }).bardLibrary?.localIds).toEqual(['a']);
  expect(legacy.bardLibrary?.localIds).toEqual(['a', 'b']);
});

test('pin only the live track, even when hidden, without duplicates or missing IDs', () => {
  const hidden = withTrack(readBardLibrary(), 'bard:v1:01', false);
  for (const id of ['bard:v1:01', 'a']) {
    for (const library of [hidden, withTrack(hidden, id, true)]) {
      const queue = bardTracks(assets, '', library, id);
      expect(queue[0].id).toBe(id);
      expect(queue.filter(item => item.id === id)).toHaveLength(1);
      expect(queue).toHaveLength(21);
    }
  }
  expect(bardTracks(assets, '', hidden, 'missing')).toHaveLength(20);
});

test('library edits do not change the transport revision, manual music survives a scene change', () => {
  const service = new BardService({ getBlob: async () => null }, () => createFakeSceneAudioElement([]).element, () => 1234);
  service.setLibrary(assets, 'b');
  expect(service.snapshot$.get()).toMatchObject({ assetId: 'b', startedAtMs: null });
  service.select('a');
  const before = service.snapshot$.get();
  service.setLibrary(assets, 'b', readBardLibrary());
  expect(service.snapshot$.get()).toBe(before);
  service.setLibrary(assets, 'bard:v1:01', readBardLibrary());
  expect(service.snapshot$.get()).toBe(before);
  service.skip(1);
  expect(service.snapshot$.get().assetId).toBe('bard:v1:01');
  service.reset();
});
