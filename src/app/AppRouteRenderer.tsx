/** @jsxImportSource preact */
import { useStream } from '../core/hooks/useStream';
import { PlayerRoomFinished } from '../ui/lobby/PlayerRoomFinished';
import { useEffect } from 'preact/hooks';
import { p2pSessionService, contentService, persistenceService, standaloneCompendium } from '../services/serviceRegistry';
import { Suspense } from 'preact/compat';
import { buildRoutedPlayerViewLocation, parseRoutedPlayerViewState } from '../ui/vtt/playerView/routedUiState';
import type { ContentCollectionKey } from '../domain/content/types';
import { playerLobbyPath, localPlayerMode, appBasePath, currentRoutePathname, isCompendiumPath, routeNavigation, type NavigableRouteId, type RouteId } from './routing';
import { lazyRoute } from './lazyRoute';
import { RoleEntry } from '../ui/lobby/RoleEntry';
import { LibraryRecovery } from '../ui/worlds/LibraryRecovery';

const PlayerViewApp = lazyRoute(async () => {
  const { PlayerViewApp } = await import('../ui/vtt/PlayerViewApp');
  return { default: PlayerViewApp };
});

const SharedToolsModal = lazyRoute(async () => {
  const { SharedToolsModal } = await import('../ui/vtt/playerView/SharedToolsModal');
  return { default: SharedToolsModal };
});

const ImageGeneratorDialog = lazyRoute(async () => {
  const { ImageGeneratorDialog } = await import('../tools/image-generator/ImageGeneratorDialog');
  return { default: ImageGeneratorDialog };
});

const CombatBuilderTool = lazyRoute(async () => {
  const { CombatBuilderTool } = await import('../tools/CombatBuilderTool');
  return { default: CombatBuilderTool };
});

const CardCreatorTool = lazyRoute(async () => {
  const { CardCreatorTool } = await import('../tools/CardCreatorTool');
  return { default: CardCreatorTool };
});


interface AppRouteRendererProps {
  activeLocation: string;
  activeRoute: RouteId;
  onNavigateRoute: (route: NavigableRouteId, hash?: string, search?: string, roomId?: string) => void;
}

export function AppRouteRenderer({ activeLocation, activeRoute, onNavigateRoute }: AppRouteRendererProps) {
  // Player stores can outlive a transport. Never mount the local lobby over
  // them, including on browser Back. A fresh entry boot reads the local world.
  const path = currentRoutePathname();
  const finished = useStream(p2pSessionService.finishedPlayer$);
  const blocked = useStream(persistenceService.blockedRead$);
  const showFinish = path === playerLobbyPath && finished !== null;
  const reboot = localPlayerMode !== (activeRoute === 'local-player')
    || (finished !== null && !showFinish)
    || (activeRoute === 'entry' && persistenceService.isPlayerWorkspace && !showFinish)
    || (standaloneCompendium && !isCompendiumPath(path));
  const reference = standaloneCompendium ? parseRoutedPlayerViewState(path, 'gm') : null;
  const collection = reference?.libraryCollection ?? 'rules';
  useEffect(() => {
    if (reboot) window.location.reload();
    else if (standaloneCompendium && collection !== contentService.content$.get().selectedCollection) {
      contentService.setSelectedCollection(collection);
    }
  }, [reboot, collection]);
  if (reboot) return <RouteFallback />;
  if (showFinish) return <PlayerRoomFinished hero={finished.hero} />;
  if (blocked && !reference && (activeRoute === 'entry' || activeRoute === 'game' || activeRoute === 'game-images')) return <LibraryRecovery />;
  if (reference) {
    const select = (key: ContentCollectionKey, slug?: string | null) => {
      window.location.hash = buildRoutedPlayerViewLocation('gm', {
        toolsOpen: true, toolsTab: 'library', libraryCollection: key, libraryEntrySlug: slug
      }).hash;
    };
    return (
      <Suspense fallback={<RouteFallback />}>
        <SharedToolsModal standalone role="gm" tab="library"
          routedLibraryEntrySlug={reference.libraryEntrySlug}
          onLibraryCollectionChange={select}
          onLibraryEntryChange={(slug: string | null) => select(collection, slug)}
          onClose={() => onNavigateRoute('entry')} />
      </Suspense>
    );
  }
  const basePath = appBasePath();
  const closeGenerator = () => {
    if (activeRoute === 'game-images' && window.history.state?.imageGeneratorFromGame) {
      window.history.back();
      return;
    }
    // A bookmark has no in-app predecessor. Close without bouncing back into the editor.
    const destination = activeRoute === 'game-images' ? 'game' : 'entry';
    window.history.replaceState({}, '', routeNavigation(destination).url);
    onNavigateRoute(destination);
  };

  return (
    <Suspense fallback={<RouteFallback />}>
      {(activeRoute === 'entry' || activeRoute === 'join') && (
        <RoleEntry key={activeLocation} basePath={basePath} onSelectRole={onNavigateRoute} />
      )}
      {(activeRoute === 'local-player' || activeRoute === 'game' || activeRoute === 'game-images') &&
        <PlayerViewApp role={localPlayerMode || persistenceService.isPlayerWorkspace ? 'player' : undefined} onCloseGenerator={activeRoute === 'game-images' ? closeGenerator : undefined} />}
      {activeRoute === 'images' && <ImageGeneratorDialog standalone onClose={closeGenerator} />}
      {activeRoute === 'combat' && <CombatBuilderTool />}
      {activeRoute === 'cards' && <CardCreatorTool />}
    </Suspense>
  );
}

function RouteFallback() {
  return <div className="app-loading">Загрузка...</div>;
}
