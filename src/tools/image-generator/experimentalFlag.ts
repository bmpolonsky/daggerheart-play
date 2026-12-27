import { Store } from '../../core/store/Store';

// The old menu preference must never opt a user into server generation.
const retiredMenuKey = 'daggerheart-play.experimental-image-generator.v1';
export const SERVER_IMAGE_FLAG_KEY = 'daggerheart-play.experimental-server-images.v1';

export function readServerImageFlag(storage?: Pick<Storage, 'getItem'>): boolean {
  try {
    return (storage ?? (typeof window === 'undefined' ? undefined : window.localStorage))?.getItem(SERVER_IMAGE_FLAG_KEY) === 'true';
  } catch { return false; }
}

const enabledStore = new Store(readServerImageFlag());
export const experimentalServerImages$ = enabledStore.toStream();

export function setExperimentalServerImages(enabled: boolean): void {
  try { window.localStorage.setItem(SERVER_IMAGE_FLAG_KEY, enabled ? 'true' : 'false'); }
  catch { /* The local preference still works for this session. */ }
  enabledStore.set(enabled);
}

if (typeof window !== 'undefined') {
  try { window.localStorage.removeItem(retiredMenuKey); }
  catch { /* A blocked localStorage must not prevent opening the editor. */ }
  window.addEventListener('storage', (event) => {
    if (event.key === SERVER_IMAGE_FLAG_KEY || event.key === null) enabledStore.set(readServerImageFlag());
  });
}
