import { useStream } from '../../../core/hooks/useStream';
import { localAppStorageStore } from '../../../core/persistence/appBrowserStorage';
import { Store } from '../../../core/store/Store';
import { persistenceService } from '../../../services/serviceRegistry';

// Device-local visibility, for the general file browser and image picker. Never part of a
// scene, a world export or the room snapshot.
const hidden = new Store(localAppStorageStore.getState().preferences?.hiddenBuiltinWorlds ?? []);

export function useBuiltinAssets() {
  const worlds = useStream(persistenceService.storedWorlds$);
  const active = worlds.find(world => world.active)?.id;
  const excluded = useStream(hidden.toStream());
  return {
    visible: !active || !excluded.includes(active),
    async setVisible(visible: boolean) {
      const id = active ?? await persistenceService.ensureActiveWorldId();
      const ids = new Set(hidden.get());
      if (visible) ids.delete(id);
      else ids.add(id);
      const hiddenBuiltinWorlds = [...ids];
      localAppStorageStore.update(state => ({ preferences: { ...state.preferences, hiddenBuiltinWorlds } }));
      hidden.set(hiddenBuiltinWorlds);
    }
  };
}
