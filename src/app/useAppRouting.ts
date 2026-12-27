import { consumeMobilePreviewHistory } from './mobilePreviewHistory';
import { useEffect, useState } from 'preact/hooks';
import {
  locationSignature,
  replaceLegacyRoute,
  routeFromLocation,
  routeFromWorkspace,
  routeNavigation,
  type NavigableRouteId,
  type WorkspaceId
} from './routing';

type OpenWorkspaceEvent = CustomEvent<{ workspace: WorkspaceId }>;
type NavigateRouteEvent = CustomEvent<{ route: NavigableRouteId; roomId?: string; search?: string }>;

export function useAppRouting() {
  const [activeRoute, setActiveRoute] = useState(routeFromLocation);
  const [activeLocation, setActiveLocation] = useState(locationSignature);

  const navigateToRoute = (routeId: NavigableRouteId, _hash = '', search = '', roomId?: string) => {
    const navigation = routeNavigation(routeId, '', search, roomId);
    if (
      window.location.pathname !== navigation.pathname ||
      window.location.search !== navigation.search ||
      window.location.hash !== navigation.hash
    ) {
      const fromGame = navigation.route === 'game-images' && routeFromLocation() === 'game';
      window.history.pushState(fromGame ? { imageGeneratorFromGame: true } : {}, '', navigation.url);
    }
    setActiveRoute(navigation.route);
    setActiveLocation(locationSignature());
  };

  useEffect(() => {
    syncCurrentRoute();

    const handlePopState = (event: Event) => {
      if (consumeMobilePreviewHistory(event)) return;
      if (!window.dispatchEvent(new Event('daggerheart-play:before-traverse', { cancelable: true }))) {
        event.stopImmediatePropagation();
        return;
      }
      syncCurrentRoute();
    };
    const handleOpenWorkspace = (event: Event) => {
      const detail = (event as OpenWorkspaceEvent).detail;
      if (!detail) return;
      navigateToRoute(routeFromWorkspace(detail.workspace));
    };
    const handleNavigateRoute = (event: Event) => {
      const detail = (event as NavigateRouteEvent).detail;
      if (!detail) return;
      navigateToRoute(detail.route, '', detail.search, detail.roomId);
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('hashchange', handlePopState);
    window.addEventListener('daggerheart-play:open-workspace', handleOpenWorkspace);
    window.addEventListener('daggerheart-play:navigate-route', handleNavigateRoute);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('hashchange', handlePopState);
      window.removeEventListener('daggerheart-play:open-workspace', handleOpenWorkspace);
      window.removeEventListener('daggerheart-play:navigate-route', handleNavigateRoute);
    };
  }, []);

  function syncCurrentRoute() {
    replaceLegacyRoute();
    setActiveRoute(routeFromLocation());
    setActiveLocation(locationSignature());
  }

  return {
    activeLocation,
    activeRoute,
    navigateToRoute
  };
}
