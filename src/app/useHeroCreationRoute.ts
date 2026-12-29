import { useEffect, useState } from 'preact/hooks';
import type { BuilderStep } from '../domain/characterBuilder/flow';
import { consumeMobilePreviewHistory } from './mobilePreviewHistory';
import { currentHeroCreation, currentRoutePathname, hashRouteLocation } from './routing';

type Entry = { host: 'table' | 'roster'; key: string; parent: string; pushed: boolean };

function url(path: string) {
  return hashRouteLocation(path, window.location.search).url;
}

function removeRoute(parent: string) {
  const state = { ...window.history.state };
  delete state.heroCreation;
  window.history.replaceState(state, '', url(parent));
}

// One browser entry per wizard. The step is visible, the scope and the form
// stay private. Navigating through the steps does not grow browser history.
export function reflectCreationStep(key: string, step: BuilderStep) {
  const route = currentHeroCreation();
  if (!route || route.step === step || window.history.state?.heroCreation?.key !== key) return;
  window.history.replaceState(window.history.state, '', url(route.parent + '/create/' + step));
}

export function useHeroCreationRoute(host: Entry['host'], draftKey: string, access: 'direct' | 'scoped' | 'waiting' = 'direct') {
  // Restore after the parent library has mounted its portal and scheduled
  // focus. Mounting both at once can put the library on top of its child.
  const [entry, setEntry] = useState<Entry | null>(null);
  useEffect(() => {
    const sync = (event?: Event) => {
      if (event && consumeMobilePreviewHistory(event)) return;
      const route = currentHeroCreation();
      if (!route || route.host !== host) {
        setEntry(null);
        return;
      }
      // A reconnect must neither discard an open form nor apply a stored
      // route before the assigned seat and authoritative world arrive.
      if (access === 'waiting') return;
      const stored: Entry | undefined = window.history.state?.heroCreation;
      if (stored ? stored.key !== draftKey || stored.host !== host || stored.parent !== route.parent : access !== 'direct') {
        removeRoute(route.parent);
        setEntry(null);
        return;
      }
      const heroCreation = stored ?? { host, key: draftKey, parent: route.parent, pushed: false };
      if (!stored) window.history.replaceState({ ...window.history.state, heroCreation }, '');
      setEntry(heroCreation);
    };
    sync();
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
    };
  }, [host, draftKey, access]);

  const open = entry?.key === draftKey && entry.parent === currentHeroCreation()?.parent;
  const show = () => {
    if (open || access === 'waiting') return;
    const parent = host === 'roster' ? '/library/characters' : currentRoutePathname();
    const heroCreation = { host, key: draftKey, parent, pushed: true };
    window.history.pushState({ ...window.history.state, heroCreation }, '', url(parent + '/create'));
    setEntry(heroCreation);
  };
  const close = (returnToList = true) => {
    if (!open) return;
    removeRoute(entry.parent);
    setEntry(null);
    if (returnToList && entry.pushed) window.history.back();
  };
  return { open, show, close };
}
