import { useLayoutEffect, useState } from 'preact/hooks';
import { consumeMobilePreviewHistory } from './mobilePreviewHistory';
import { locationSignature } from './routing';

type Entry = { host: 'table' | 'roster'; key: string; path: string };

function read(): Entry | null {
  return typeof window === 'undefined' ? null : window.history.state?.heroCreation ?? null;
}

// A creation dialog belongs to one history entry, never to a shared URL.
// Only the existing draft key is referenced here. WizardDraft owns form and step.
export function useHeroCreationRoute(host: Entry['host'], draftKey: string) {
  const [entry, setEntry] = useState(read);
  useLayoutEffect(() => {
    const sync = (event: Event) => {
      if (!consumeMobilePreviewHistory(event)) setEntry(read());
    };
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
    };
  }, []);

  const open = entry?.host === host && entry.key === draftKey && entry.path === locationSignature();
  const show = () => {
    if (open) return;
    const heroCreation = { host, key: draftKey, path: locationSignature() };
    window.history.pushState({ ...window.history.state, heroCreation }, '');
    setEntry(heroCreation);
  };
  const close = (returnToList = true) => {
    if (!open) return;
    const state = { ...window.history.state };
    delete state.heroCreation;
    window.history.replaceState(state, '');
    setEntry(null);
    // A newly created local hero replaces this entry with its own URL.
    if (returnToList) window.history.back();
  };
  return { open, show, close };
}
