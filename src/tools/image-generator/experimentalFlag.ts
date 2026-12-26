import { Store } from '../../core/store/Store';

export const IMAGE_GENERATOR_FLAG_KEY = 'daggerheart-play.experimental-image-generator.v1';

export function readImageGeneratorFlag(storage?: Pick<Storage, 'getItem'>): boolean {
  try {
    return (storage ?? (typeof window === 'undefined' ? undefined : window.localStorage))?.getItem(IMAGE_GENERATOR_FLAG_KEY) === 'true';
  } catch { return false; }
}

const enabledStore = new Store(readImageGeneratorFlag());
export const experimentalImageGenerator$ = enabledStore.toStream();

export function setExperimentalImageGenerator(enabled: boolean): void {
  try { window.localStorage.setItem(IMAGE_GENERATOR_FLAG_KEY, enabled ? 'true' : 'false'); }
  catch { /* The local preference still works for this session. */ }
  enabledStore.set(enabled);
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === IMAGE_GENERATOR_FLAG_KEY || event.key === null) enabledStore.set(readImageGeneratorFlag());
  });
}
