import { expect, it, vi } from 'vitest';
import { AssetService } from '../../src/services/AssetService';
import { PersistenceService } from '../../src/services/PersistenceService';
import { gameStore, sceneTableStore } from '../../src/stores/gameStores';

const png = new Blob(['sketch'], { type: 'image/png' });

it('does not create a file when there is no active world', async () => {
  const put = vi.fn();
  const assets = new AssetService({ get: vi.fn(), put, delete: vi.fn() });
  const persistence = new PersistenceService(null, assets, null);
  await expect(persistence.saveSketch(png, gameStore.get().id)).rejects.toThrow('Текущий мир недоступен');
  expect(put).not.toHaveBeenCalled();
});

it('discards the unregistered blob if the world changes while it is being written', async () => {
  let current = true;
  const remove = vi.fn();
  const put = vi.fn(async (_id: string, _blob: Blob) => { current = false; });
  const assets = new AssetService({ get: vi.fn(), put, delete: remove });
  const previous = sceneTableStore.get().assets;
  await expect(assets.saveSketch(png, () => current)).rejects.toThrow('Мир изменился');
  expect(remove).toHaveBeenCalledWith(expect.any(String));
  expect(put).toHaveBeenCalledWith(remove.mock.calls[0][0], expect.any(Blob));
  expect(await put.mock.calls[0][1].text()).toBe(await png.text());
  expect(sceneTableStore.get().assets).toBe(previous);
});
