/** @jsxImportSource preact */
import { HeroInbox } from './playerView/HeroTransfer';
import { LocalPlayerStatus } from './playerView/LocalPlayerTools';
import { consumeMobilePreviewHistory } from '../../app/mobilePreviewHistory';
import { contentAccessForGame } from '../../domain/content/access';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ImageGeneratorDialog } from '../../tools/image-generator/ImageGeneratorDialog';
import { isLocalPlayerPath, localPlayerMode, localPlayerTarget, currentRoutePathname, locationSignature } from '../../app/routing';
import { BookOpenText, ScrollText, Swords } from 'lucide-react';
import { useStream } from '../../core/hooks/useStream';
import {
  buildCharacterSummary,
  buildPlayerViewModel,
} from '../../domain/tabletop/playerView';
import { buildRollActorOptions } from '../../domain/tabletop/rollActorContext';
import { buildHandoutDraftFeedItem, type TableFeedItem } from '../../domain/tabletop/feed';
import { latestVisibleRollLogEntry } from '../../domain/tabletop/rollPublication';
import { readStoredPlayerSeatId, writeStoredPlayerSeatId } from '../../domain/p2p/sessionLinks';
import { readWorkspaceRole } from '../../services/p2p/P2PSessionPersistence';
import { resolveTableSessionContext } from '../../domain/p2p/sessionPresentation';
import { diceAnimationContextKey, shouldAnimateInitialDiceRoll } from '../../domain/tabletop/diceAnimation';
import { nowIso } from '../../core/utils/date';
import { normalizeSceneBackgroundFraming, sceneBackgroundTransform } from '../../domain/tabletop/sceneBackground';
import { localPlayers, bardService, gameService, characterService, contentService, encounterService, feedService, p2pSessionService, persistenceService, rollLogService, sceneTableService } from '../../services/serviceRegistry';
import { creationDraftKey } from '../../services/p2p/PlayerHeroCreation';
import { toastService } from '../../services/ToastService';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { useHeroCreationRoute } from '../../app/useHeroCreationRoute';
import { wizardDraftKey } from '../../services/WizardDraft';
import { CharacterBuilderModal } from '../characters/CharacterBuilderModal';
import { CharacterEditor } from '../characters/CharacterEditor';
import { PlayerTopBar, PlayerLeftRail, PlayerSeatPicker } from './playerView/PlayerChrome';
import { PlayerCharacterPanel } from './playerView/PlayerCharacterPanel';
import { TableNavigator } from './playerView/TableNavigator';
import type { TableDestination } from './playerView/tableNavigation';
import { SceneCaption } from './playerView/SceneCaption';
import { WeatherLayer } from '../art/WeatherLayer';
import { ActorHighlight } from './playerView/ActorHighlight';
import { PlayerScene } from './playerView/PlayerScene';
import { SharedToolsModal } from './playerView/SharedToolsModal';
import { QuickToolsRail } from './playerView/QuickToolsRail';
import { SceneAudioRuntime } from './playerView/SceneAudioRuntime';
import { isPreparedAdversary } from '../../domain/tabletop/preparedActors';
import { useCharacterCards } from './playerView/AbilityHand';
import { PlayerActionDock } from './playerView/PlayerActionDock';
import { PlayerConnectionStatus } from './playerView/PlayerConnectionStatus';
import { PlayerSessionRuntime } from './playerView/PlayerSessionRuntime';
import { SessionFocusControls } from './playerView/SessionFocusControls';
import { buildP2PHealthSummary } from '../p2p/P2PHealthIndicator';
import { useLiveSceneAssetUrls } from './playerView/useLiveSceneAssetUrls';
import {
  cssImageUrl,
  playerCharacterIdFromParticipants
} from './playerView/helpers';
import {
  resolvePlayerLibraryTarget,
  buildRoutedPlayerViewLocation,
  parseRoutedPlayerViewState
} from './playerView/routedUiState';
import { playerViewUiActions } from './playerView/playerViewUiState';
import { standardTrack } from '../../domain/audio/standardTracks';
import { incomingBard, shareBard } from '../../stores/roomBard';
import type { Character, DaggerheartClass, EncounterEnvironment } from '../../domain/rules/types';
import type { PlayerMobileLayer, PlayerViewedActor, SharedToolsTab, TableViewRole } from './playerView/types';
import type { SceneAddTarget } from './playerView/SceneAddMenu';
import { TabButton, Tabs } from '../components/common/Tabs';
import { Dialog } from '../components/common/Dialog';
import { CharacterSyncStatus } from './playerView/CharacterSyncStatus';
import { ContentPreviewPanel } from './playerView/ContentPreviewPanel';
import './playerView/player-view.css';

export function PlayerViewApp({ role: roleProp, onCloseGenerator }: { role?: TableViewRole; onCloseGenerator?: () => void }) {
  const p2pSession = useStream(p2pSessionService.session$);
  const [storedSessionAtEntry] = useState(() => localPlayerMode ? null : p2pSessionService.storedSession());
  const [workspaceRoleAtEntry] = useState(readWorkspaceRole);
  const sessionContext = resolveTableSessionContext({
    explicitRole: roleProp ?? workspaceRoleAtEntry,
    liveSession: p2pSession,
    storedSession: storedSessionAtEntry
  });
  const role = sessionContext.role;
  const sessionRoomId = sessionContext.playerRoomId;
  const waitingForSheet = !localPlayerMode && role === 'player' && sessionRoomId
    && (p2pSession.role !== 'player' || p2pSession.roomId !== sessionRoomId || !p2pSession.lastSnapshotAt);
  const game = useStream(gameService.game$);
  const characters = useStream(characterService.characters$);
  const encounter = useStream(encounterService.encounter$);
  const content = useStream(contentService.content$);
  const sceneTable = useStream(sceneTableService.sceneTable$);
  const rollLog = useStream(rollLogService.rollLog$);
  const feed = useStream(feedService.feed$);
  const liveScene = sceneTable.scenes[sceneTable.liveSceneId] ?? sceneTable.scenes[sceneTable.sceneOrder[0]];
  const viewedScene = role === 'gm'
    ? sceneTable.scenes[sceneTable.activeSceneId] ?? liveScene
    : liveScene ?? sceneTable.scenes[sceneTable.activeSceneId];
  const [selectedPlayerSeatId, setSelectedPlayerSeatId] = useState(() => sessionRoomId ? readStoredPlayerSeatId(sessionRoomId) : null);
  const playerSeats = useMemo(() => Object.values(sceneTable.participants).filter((participant) => participant.role === 'player'), [sceneTable.participants]);
  const selectedPlayerSeat = playerSeats.find((seat) => seat.id === selectedPlayerSeatId) ?? null;
  const playerCharacterId = localPlayerMode ? characters.selectedId : playerCharacterIdFromParticipants(sceneTable.participants, characters.entities, role === 'player' ? selectedPlayerSeatId : null);
  // Only characters currently assigned to player seats belong to the party.
  // Keep the inspectable sheet separate from the selected player/roll actor.
  const partyMembers = useMemo(() => {
    if (role !== 'player' || localPlayerMode || !playerCharacterId) return [];
    const seatsByActor = new Map(playerSeats.flatMap(seat => seat.actorIds.map(id => [id, seat.name] as const)));
    return Array.from(seatsByActor, ([id, playerName]) => ({ character: characters.entities[id], playerName }))
      .filter(member => member.character && member.character.id !== playerCharacterId)
      .map(member => ({ character: buildCharacterSummary(member.character), playerName: member.playerName }));
  }, [role, playerCharacterId, playerSeats, characters.entities]);
  const partyActorIds = useMemo(() => partyMembers.map(member => member.character.id), [partyMembers]);
  const [viewedActor, setViewedActor] = useState<PlayerViewedActor | null>(null);
  const [mobileLayer, setMobileLayer] = useState<PlayerMobileLayer>(localPlayerMode ? 'sheet' : 'scene');
  const [desktopLayout, setDesktopLayout] = useState(isDesktopLayout);
  const [activityOpen, setActivityOpen] = useState(defaultActivityPanelOpen);
  const [panelOpen, setPanelOpen] = useState(localPlayerMode ? true : defaultDetailPanelOpen);
  const [searchOpen, setSearchOpen] = useState(false);
  const [rosterRequestId, setRosterRequestId] = useState(0);
  const [routedUi, setRoutedUi] = useState(() => parseRoutedPlayerViewState(currentRoutePathname(), role));
  // Back can arrive between the first edit and a passive effect reattaching the route listener.
  const sharedToolsEditorDirty = useRef(false);
  const setSharedToolsEditorDirty = useCallback((dirty: boolean) => {
    sharedToolsEditorDirty.current = dirty;
  }, []);
  const acceptedRouteUrlRef = useRef(typeof window === 'undefined' ? '' : locationSignature());
  const quickToolsOpen = role === 'gm' && routedUi.toolsOpen && (routedUi.toolsTab === 'npc' || routedUi.toolsTab === 'names');
  const [stopCreation, setStopCreation] = useState<string | null>(null);
  const creationStatus = useStream(p2pSessionService.playerCreation$);
  const [editingCharacterId, setEditingCharacterId] = useState<string | null>(null);
  const [contentPreviewItem, setContentPreviewItem] = useState<TableFeedItem | null>(null);
  // A conflict can move this tab to a new copy while the inline editor is open.
  useEffect(() => {
    if (!localPlayerMode) return;
    setEditingCharacterId(current => current ? playerCharacterId : null);
    setContentPreviewItem(null);
  }, [playerCharacterId]);
  const frame = useStream(incomingBard.toStream());
  const activeTrack = role === 'player' ? frame?.snapshot.assetId : null;
  const trackId = standardTrack(activeTrack) ? null : activeTrack;
  const assetUrls = useLiveSceneAssetUrls(viewedScene, sceneTable.assets, role, trackId ?? undefined);
  useEffect(() => {
    if (role !== 'gm') return;
    const detach = shareBard(game.id, bardService.snapshot$);
    return () => { detach(); bardService.reset(); };
  }, [role, game.id]);
  useEffect(() => {
    if (role === 'gm') bardService.setLibrary(sceneTable.assets, liveScene?.music.assetId, sceneTable.bardLibrary);
  }, [role, game.id, sceneTable.assets, liveScene?.music.assetId, sceneTable.bardLibrary]);
  const viewedCharacterId = viewedActor?.kind === 'character' ? viewedActor.actorId : null;
  const viewedAdversaryId = viewedActor?.kind === 'adversary' ? viewedActor.actorId : null;
  const viewedEnvironmentId = viewedActor?.kind === 'environment' ? viewedActor.actorId : null;
  const p2pHealth = useMemo(() => localPlayerMode ? { label: 'Локально', tone: 'idle' as const } : buildP2PHealthSummary(p2pSession), [p2pSession]);
  const mutationActor = useMemo(() => role === 'gm'
    ? { id: 'local-gm', name: game.gmName || 'Мастер', role: 'gm' as const }
    : {
      id: selectedPlayerSeat?.id || 'local-player',
      name: selectedPlayerSeat?.name || storedSessionAtEntry?.participantName || 'Игрок',
      role: 'player' as const
    }, [game.gmName, role, selectedPlayerSeat?.id, selectedPlayerSeat?.name, storedSessionAtEntry?.participantName]);

  useEffect(() => {
    characterService.setMutationActorProvider(() => mutationActor);
    return () => characterService.setMutationActorProvider(null);
  }, [mutationActor]);

  useEffect(() => {
    playerViewUiActions.reset();
    setContentPreviewItem(null);
    return () => playerViewUiActions.reset();
  }, [role, sessionRoomId]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const desktopPanels = window.matchMedia('(min-width: 921px)');
    const handlePanelModeChange = (event: MediaQueryListEvent) => setDesktopLayout(event.matches);
    desktopPanels.addEventListener('change', handlePanelModeChange);
    return () => desktopPanels.removeEventListener('change', handlePanelModeChange);
  }, []);

  useEffect(() => {
    if (role !== 'player' || !sessionRoomId) return;
    const storedSeatId = readStoredPlayerSeatId(sessionRoomId);
    if (storedSeatId && storedSeatId !== selectedPlayerSeatId) {
      setSelectedPlayerSeatId(storedSeatId);
    }
  }, [role, selectedPlayerSeatId, sessionRoomId]);

  const model = useMemo(
    () => buildPlayerViewModel({
      game,
      characters,
      encounter,
      liveScene: viewedScene,
      assets: sceneTable.assets,
      participants: sceneTable.participants,
      assetUrls,
      rollLog,
      feed,
      playerCharacterId,
      role
    }),
    [assetUrls, game, characters, encounter, feed, viewedScene, playerCharacterId, role, rollLog, sceneTable.assets, sceneTable.participants]
  );
  const displayedCharacter = useMemo(() => {
    if (role === 'player') return model.character;
    const character = viewedCharacterId ? characters.entities[viewedCharacterId] : null;
    if (character) return buildCharacterSummary(character);
    return null;
  }, [characters.entities, model.character, role, viewedCharacterId]);
  const macroCharacters = useMemo(() => role === 'player'
    ? model.character ? { [model.character.id]: model.character } : {}
    : Object.fromEntries(
    Object.values(characters.entities)
      .map((character) => [character.id, buildCharacterSummary(character)])
  ), [characters.entities, role, model.character]);
  const displayedAdversary = role === 'gm' && viewedAdversaryId ? model.adversaries[viewedAdversaryId] ?? null : null;
  const displayedEnvironment = role === 'gm' && viewedEnvironmentId
    ? resolveEnvironmentDisplay(encounter.environments[viewedEnvironmentId] ?? null, content.environments)
    : null;
  const latestVisibleRoll = useMemo(
    () => latestVisibleRollLogEntry(rollLog, { role, actorId: playerCharacterId }),
    [playerCharacterId, role, rollLog]
  );
  const diceAnimationReady = role !== 'player' || !sessionRoomId || !p2pSession.lastSnapshotAt || p2pSession.latestRollAnimationId === latestVisibleRoll?.id;
  const animateInitialDiceRoll = shouldAnimateInitialDiceRoll({
    role,
    latestRollId: latestVisibleRoll?.id,
    latestRollAnimationId: p2pSession.latestRollAnimationId
  });
  const diceAnimationContext = diceAnimationContextKey({
    gameId: game.id,
    role,
    actorId: playerCharacterId
  });
  const selectedPlayerName = selectedPlayerSeat?.name.trim() || undefined;
  const rollActorOptions = useMemo(() => buildRollActorOptions({
    role, characters, encounter, sceneTokens: viewedScene?.tokens ?? [], playerCharacterId
  }), [role, characters, encounter, viewedScene?.tokens, playerCharacterId]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncRouteState = (event?: Event) => {
      if (event && consumeMobilePreviewHistory(event)) return;
      const nextUrl = locationSignature();
      if (event && sharedToolsEditorDirty.current && nextUrl !== acceptedRouteUrlRef.current && !window.confirm('Отменить несохранённые изменения?')) {
        window.history.pushState({}, '', acceptedRouteUrlRef.current);
        return;
      }
      acceptedRouteUrlRef.current = nextUrl;
      if (localPlayerMode && isLocalPlayerPath(currentRoutePathname())) {
        const target = localPlayerTarget();
        localPlayers.select(target.id, target.path);
      }
      const next = parseRoutedPlayerViewState(currentRoutePathname(), role);
      setRoutedUi(next);
      if (!desktopLayout) {
        setMobileLayer((current) => next.toolsOpen && (next.toolsTab === 'npc' || next.toolsTab === 'names') ? 'tools' : current === 'tools' ? 'feed' : current);
      }
    };
    syncRouteState();
    window.addEventListener('popstate', syncRouteState);
    window.addEventListener('hashchange', syncRouteState);
    return () => {
      window.removeEventListener('popstate', syncRouteState);
      window.removeEventListener('hashchange', syncRouteState);
    };
  }, [desktopLayout, role]);

  useEffect(() => {
    if (role !== 'player' || locationSignature() !== acceptedRouteUrlRef.current) return;
    const path = currentRoutePathname();
    if (!(localPlayerMode ? localPlayerTarget(path).path : path).startsWith('/library')) return;
    // A search click or hash traversal may have committed a new URL before
    // this effect runs. Validate that destination, never the previous routedUi.
    const requested = parseRoutedPlayerViewState(path, role);
    const next = resolvePlayerLibraryTarget(requested, content, game, localPlayerMode || Boolean(p2pSession.lastSnapshotAt));
    const destination = buildRoutedPlayerViewLocation(role, next);
    if (destination.routePath === path && !new URLSearchParams(window.location.search).has('copy')) return;
    window.history.replaceState({}, '', destination.url);
    acceptedRouteUrlRef.current = locationSignature();
    setRoutedUi(next);
  }, [role, routedUi, content, game, p2pSession.lastSnapshotAt]);

  useEffect(() => {
    if (!routedUi.libraryCollection || content.selectedCollection === routedUi.libraryCollection) return;
    contentService.setSelectedCollection(routedUi.libraryCollection);
  }, [content.selectedCollection, routedUi.libraryCollection]);

  const sceneBackgroundImage = model.scene.imageUrl
    ? `url("${cssImageUrl(model.scene.imageUrl)}")`
    : 'none';
  const sceneBackgroundFraming = normalizeSceneBackgroundFraming(model.scene.backgroundFraming);
  const openActor = useCallback((actor: PlayerViewedActor) => {
    if (role === 'player' && (actor.kind !== 'character' || (actor.actorId !== playerCharacterId && !partyActorIds.includes(actor.actorId)))) {
      return;
    }
    setContentPreviewItem((current) => current?.actor?.actorId === actor.actorId ? current : null);
    setViewedActor(actor);
    setPanelOpen(true);
    setMobileLayer('sheet');
  }, [playerCharacterId, role, partyActorIds]);
  const completeDiceRoll = useCallback((rollId: string) => playerViewUiActions.completeDiceRoll(rollId), []);
  const selectPlayerSeat = useCallback((seatId: string) => {
    setSelectedPlayerSeatId(seatId);
    if (sessionRoomId) writeStoredPlayerSeatId(sessionRoomId, seatId);
  }, [sessionRoomId]);
  const commitRoutedUi = useCallback((next: { toolsOpen: boolean; toolsTab?: SharedToolsTab; libraryCollection?: typeof content.selectedCollection | null; libraryEntrySlug?: string | null; settingsSection?: string | null; handoutId?: string | null }) => {
    if (typeof window === 'undefined') return;
    const navigation = buildRoutedPlayerViewLocation(role, next);
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (navigation.url !== currentUrl) {
      window.history.pushState({}, '', navigation.url);
    }
    acceptedRouteUrlRef.current = locationSignature();
    setRoutedUi(parseRoutedPlayerViewState(navigation.routePath, role));
  }, [role]);
  const consumeLibraryCopy = useCallback(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has('copy')) return;
    url.searchParams.delete('copy');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    acceptedRouteUrlRef.current = locationSignature();
  }, []);
  useEffect(() => {
    const openRuleArticle = (event: Event) => {
      const ruleSlug = (event as CustomEvent<{ ruleSlug?: string }>).detail?.ruleSlug?.trim();
      if (!ruleSlug) return;
      contentService.setSelectedCollection('rules');
      commitRoutedUi({
        toolsOpen: true,
        toolsTab: 'library',
        libraryCollection: 'rules',
        libraryEntrySlug: ruleSlug
      });
    };
    window.addEventListener('daggerheart-play:open-rule-article', openRuleArticle);
    return () => window.removeEventListener('daggerheart-play:open-rule-article', openRuleArticle);
  }, [commitRoutedUi]);
  const openTool = useCallback((tab: SharedToolsTab) => {
    if ((tab === 'npc' || tab === 'names') && role === 'gm') {
      setActivityOpen(true);
      if (!desktopLayout) setMobileLayer('tools');
    }
    commitRoutedUi({ toolsOpen: true, toolsTab: tab });
  }, [commitRoutedUi, desktopLayout, role]);
  const closeTools = useCallback(() => {
    if (!desktopLayout) setMobileLayer((current) => current === 'tools' ? 'feed' : current);
    commitRoutedUi({ toolsOpen: false });
  }, [commitRoutedUi, desktopLayout]);
  const selectMobileLayer = useCallback((layer: Exclude<PlayerMobileLayer, 'tools'>) => {
    setMobileLayer(layer);
    if (routedUi.toolsOpen) commitRoutedUi({ toolsOpen: false });
  }, [commitRoutedUi, routedUi.toolsOpen]);
  const changeToolsTab = useCallback((tab: SharedToolsTab) => {
    commitRoutedUi({
      toolsOpen: true,
      toolsTab: tab,
      libraryCollection: tab === 'library' ? content.selectedCollection : null,
      libraryEntrySlug: tab === 'library' ? routedUi.libraryEntrySlug : null,
      settingsSection: tab === 'settings' ? routedUi.settingsSection : null,
      handoutId: tab === 'handouts' ? routedUi.handoutId : null
    });
  }, [commitRoutedUi, content.selectedCollection, routedUi.handoutId, routedUi.libraryEntrySlug, routedUi.settingsSection]);
  const changeLibraryCollection = useCallback((collection: typeof content.selectedCollection) => {
    contentService.setSelectedCollection(collection);
    commitRoutedUi({ toolsOpen: true, toolsTab: 'library', libraryCollection: collection, libraryEntrySlug: null });
  }, [commitRoutedUi]);
  const changeLibraryEntry = useCallback((entrySlug: string | null) => {
    commitRoutedUi({
      toolsOpen: true,
      toolsTab: 'library',
      libraryCollection: content.selectedCollection,
      libraryEntrySlug: entrySlug
    });
  }, [commitRoutedUi, content.selectedCollection]);
  const changeSettingsSection = useCallback((section: string) => {
    commitRoutedUi({ toolsOpen: true, toolsTab: 'settings', settingsSection: section });
  }, [commitRoutedUi]);
  const openHandoutEditor = useCallback((handoutId: string) => {
    commitRoutedUi({ toolsOpen: true, toolsTab: 'handouts', handoutId });
  }, [commitRoutedUi]);
  const createHandout = useCallback(() => {
    const handout = gameService.addHandout({ title: `Раздатка ${game.handouts.length + 1}`, visibleToPlayers: false });
    openHandoutEditor(handout.id);
  }, [game.handouts.length, openHandoutEditor]);
  const openSceneAddTarget = useCallback((target: SceneAddTarget) => {
    const destination = target === 'character'
      ? { toolsTab: 'characters' as const }
      : target === 'adversary'
        ? { toolsTab: 'library' as const, libraryCollection: 'adversaries' as const }
        : target === 'environment'
          ? { toolsTab: 'library' as const, libraryCollection: 'environments' as const }
          : { toolsTab: 'combat' as const };
    commitRoutedUi({ toolsOpen: true, ...destination });
  }, [commitRoutedUi]);
  const remoteCreation = role === 'player' && !localPlayerMode && !!sessionRoomId;
  const creationKey = remoteCreation && selectedPlayerSeatId
    ? creationDraftKey({ roomId: sessionRoomId, gameId: game.id, participantId: selectedPlayerSeatId })
    : wizardDraftKey(localPlayerMode ? 'local-player' : game.id, mutationActor);
  const ensureDraft = useCallback(() => persistenceService.ensureGameForDraft(), []);
  const creation = useHeroCreationRoute('table', creationKey,
    waitingForSheet ? 'waiting' : role === 'gm' || localPlayerMode ? 'direct' : 'scoped',
    role === 'gm' ? ensureDraft : undefined);
  const sending = remoteCreation && creationStatus?.key === creationKey ? creationStatus : null;
  const creationBlock = !remoteCreation ? undefined
    : !selectedPlayerSeat || waitingForSheet ? 'Место недоступно'
    : selectedPlayerSeat.actorIds.length ? 'Мастер уже назначил героя'
    : sending ? 'Запрос уже сохранён' : undefined;

  const createPlayerCharacterFromBuilder = (input: Partial<Character> & { className?: DaggerheartClass }, form: string) => {
    if (remoteCreation) {
      if (creationBlock || !p2pSessionService.queuePlayerHero(creationKey, form, input)) {
        toastService.show('Не удалось сохранить запрос. Проверьте место игрока и хранилище браузера.', 'error');
        return false;
      }
      creation.close();
      return 'queued' as const;
    }
    const localPath = localPlayerMode ? localPlayerTarget().path : undefined;
    creation.close(!localPlayerMode);
    if (localPlayerMode) {
      localPlayers.add(input, contentAccessForGame(gameService.game$.get()), localPath);
      acceptedRouteUrlRef.current = locationSignature();
      setPanelOpen(true);
      setMobileLayer('sheet');
      return;
    }
    const character = characterService.createCharacter({
      ...input,
      playerName: selectedPlayerName ?? input.playerName ?? ''
    });
    if (role === 'player') {
      if (selectedPlayerSeatId) {
        sceneTableService.updatePlayerSeat(selectedPlayerSeatId, { characterId: character.id });
      } else {
        sceneTableService.assignLocalPlayerCharacter(character.id);
      }
    } else {
      openActor({ kind: 'character', actorId: character.id });
    }
  };
  const previewHandout = useCallback((handout: Parameters<typeof buildHandoutDraftFeedItem>[0]['handout']) => {
    setContentPreviewItem(buildHandoutDraftFeedItem({
      id: `ephemeral-handout-${handout.id}`,
      createdAt: nowIso(),
      handout
    }));
  }, []);
  const needsSeatSelection = role === 'player' && playerSeats.length > 0 && !selectedPlayerSeat;
  const openRoster = useCallback(() => {
    setPanelOpen(true);
    setMobileLayer('sheet');
    setRosterRequestId((current) => current + 1);
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.code !== 'KeyK' || event.defaultPrevented ||
          event.isComposing || event.shiftKey || event.altKey || event.repeat) return;
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      event.preventDefault();
      setSearchOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const previewScene = (id: string) => {
    sceneTableService.setActiveScene(id);
    setViewedActor(null);
    setContentPreviewItem(null);
    setMobileLayer('scene');
  };

  const followLink = (target: TableDestination) => {
    setSearchOpen(false);
    setContentPreviewItem(null);
    if (quickToolsOpen) closeTools();
    switch (target.kind) {
      case 'scene':
        previewScene(target.id);
        break;
      case 'actor':
        openActor(target.actor);
        break;
      case 'handout':
        if (role === 'gm') previewHandout(target.handout);
        else openHandoutEditor(target.handout.id);
        break;
      case 'entry':
        contentService.setSelectedCollection(target.collection);
        commitRoutedUi({ toolsOpen: true, toolsTab: 'library', libraryCollection: target.collection, libraryEntrySlug: target.slug });
        break;
      case 'tool':
        openTool(target.tab);
    }
  };

  const cards = useCharacterCards({
    catalog: content,
    character: needsSeatSelection ? null : displayedCharacter,
    adversary: displayedAdversary && encounter.adversaries[displayedAdversary.id] && !isPreparedAdversary(encounter.adversaries[displayedAdversary.id], sceneTable) ? displayedAdversary : null,
    gameId: game.id, role, showCoins: game.showCoins, panelOpen, activityOpen,
    showScene: () => selectMobileLayer('scene'),
    sceneVisible: desktopLayout || mobileLayer === 'scene',
    sheetVisible: desktopLayout ? panelOpen : mobileLayer === 'sheet',
    scope: JSON.stringify([game.id, role, sessionRoomId, displayedCharacter?.id, displayedAdversary?.id]),
    hidden: Boolean(contentPreviewItem)
  });
  const rootClassName = [
    'player-view',
    `player-view--${role}`,
    `player-view--mobile-${mobileLayer}`,
    activityOpen && 'player-view--activity-open',
    quickToolsOpen && 'player-view--tools-open',
    panelOpen && 'player-view--panel-open',
    !activityOpen && !panelOpen && 'player-view--focus',
    model.scene.mode === 'tactical' && model.scene.allowTokenOverflow && 'player-view--token-overflow',
    model.handout && 'dh-has-handout'
  ].filter(Boolean).join(' ');

  return (
    <main className={rootClassName} data-vtt-root>
      {!localPlayerMode && <PlayerSessionRuntime
        displayedCharacter={displayedCharacter}
        gameGmName={game.gmName}
        playerCharacterId={playerCharacterId}
        role={role}
        selectedPlayerName={selectedPlayerName}
        selectedPlayerSeatId={selectedPlayerSeatId}
        sessionRoomId={sessionRoomId}
      />}
      {role === 'gm' && <HeroInbox />}
      {localPlayerMode && <LocalPlayerStatus />}
      {model.scene.mode === 'scene' && (
        <div
          key={`${model.scene.id}:${model.scene.imageUrl}`}
          className="player-view__scene-image"
          aria-hidden="true"
          style={{
            backgroundImage: sceneBackgroundImage,
            backgroundSize: 'contain',
            backgroundPosition: 'center',
            transform: sceneBackgroundTransform(sceneBackgroundFraming)
          }}
        />
      )}
      <div className="player-view__scene-dim" aria-hidden="true" />
      {viewedScene?.mode === 'scene' && <WeatherLayer weather={model.scene.weather} />}
      {!localPlayerMode && <PlayerConnectionStatus
        context={sessionContext}
        hasCharacter={Boolean(model.character)}
        selectedParticipantId={selectedPlayerSeatId}
        storedSession={storedSessionAtEntry}
      />}
      {!localPlayerMode && <CharacterSyncStatus role={role} actorId={playerCharacterId} />}
      <SessionFocusControls
        activityOpen={activityOpen}
        connectionLabel={p2pHealth.label}
        connectionTone={p2pHealth.tone}
        panelOpen={panelOpen}
        role={role}
        onActivityToggle={() => setActivityOpen((current) => !current)}
        onPanelToggle={() => setPanelOpen((current) => !current)}
      />
      <PlayerTopBar model={model} role={role} />
      {role === 'gm' && <SceneCaption key={model.scene.id} scene={model.scene} liveId={sceneTable.liveSceneId} />}
      {searchOpen && <TableNavigator role={role} model={model} onChoose={followLink} onClose={() => setSearchOpen(false)} />}
      <Tabs variant="underline" className="player-mobile-layer-tabs" label="Слой интерфейса">
        <TabButton
          active={mobileLayer === 'feed' || mobileLayer === 'tools'}
          aria-label={`Чат. Соединение: ${p2pHealth.label}`}
          onClick={() => selectMobileLayer('feed')}
        >
          <BookOpenText size={18} aria-hidden="true" />
          <span>Чат</span>
          <span className={`player-connection-status-dot is-${p2pHealth.tone}`} aria-hidden="true" />
        </TabButton>
        <TabButton active={mobileLayer === 'scene'} onClick={() => selectMobileLayer('scene')}>
          <Swords size={18} aria-hidden="true" />
          <span>Сцена</span>
        </TabButton>
        <TabButton active={mobileLayer === 'sheet'} onClick={() => selectMobileLayer('sheet')}>
          <ScrollText size={18} aria-hidden="true" />
          <span>Лист</span>
        </TabButton>
      </Tabs>
      <PlayerLeftRail
        key={localPlayerMode ? playerCharacterId : undefined}
        accessible={(desktopLayout ? activityOpen : mobileLayer === 'feed') && !quickToolsOpen}
        macroCharacter={displayedCharacter ?? model.character}
        macroCharacters={macroCharacters}
        model={model}
        role={role}
        onOpenTool={openTool}
      />
      <ActorHighlight>
        <PlayerScene
          latestRoll={latestVisibleRoll}
          animateInitialDiceRoll={animateInitialDiceRoll}
          diceAnimationContext={diceAnimationContext}
          diceAnimationReady={diceAnimationReady}
          model={model}
          role={role}
          partyActorIds={partyActorIds}
          onOpenActor={openActor}
          onRollComplete={completeDiceRoll}
        />
        {role === 'player' && frame && <SceneAudioRuntime key={frame.epoch} snapshot={frame.snapshot} offsetMs={frame.authorityMinusLocalMs}
          source={trackId ? assetUrls[trackId] ?? null : null} />}
        {needsSeatSelection && (
          <PlayerSeatPicker
            characters={characters}
            seats={playerSeats}
            onSelect={selectPlayerSeat}
          />
        )}
        {cards.hand}
        <PlayerActionDock
          handToggle={cards.toggle}
          onSearch={() => setSearchOpen(true)}
          key={`${game.id}:${role}:${localPlayerMode ? playerCharacterId : sessionRoomId ?? 'local'}`}
          actorOptions={rollActorOptions}
          rollCharacters={macroCharacters}
          displayedCharacter={displayedCharacter}
          role={role}
          onRosterOpen={role === 'gm' ? openRoster : undefined}
          selectedPlayerName={selectedPlayerName}
          selectedPlayerSeatId={selectedPlayerSeatId}
        />
        <div
          className="player-character-panel-a11y-guard"
          aria-hidden={!(desktopLayout ? panelOpen : mobileLayer === 'sheet')}
          inert={!(desktopLayout ? panelOpen : mobileLayer === 'sheet')}
        >
          {waitingForSheet ? (
            <aside className="player-character-panel player-character-panel--empty" aria-label="Персонаж игрока" aria-busy="true" data-vtt-side-panel>
              <strong>Получаем данные игры</strong>
            </aside>
          ) : <PlayerCharacterPanel
            key={localPlayerMode ? playerCharacterId : undefined}
            activeCharacterId={displayedCharacter?.id ?? null}
            activeAdversaryId={displayedAdversary?.id ?? null}
            adversary={displayedAdversary}
            viewedActor={viewedActor}
            partyMembers={partyMembers}
            environment={displayedEnvironment}
            character={displayedCharacter}
            emptyActionLabel={sending ? 'Вернуться к черновику' : role === 'player' ? 'Создать персонажа' : undefined}
            emptyState={sending ? { ...model.emptyCharacterState,
              title: sending.paused ? 'Отправка приостановлена' : 'Ждём подтверждения мастера',
              description: sending.paused ? 'Проверьте назначение героя. Черновик сохранён.' : 'Запрос сохранён. После восстановления связи отправка продолжится.'
            } : localPlayerMode ? { ...model.emptyCharacterState, title: 'Мои персонажи',
              description: 'Герои сохраняются в этом браузере. Можно играть без комнаты.' } : model.emptyCharacterState}
            role={role}
            rosterRequestId={rosterRequestId}
            sceneId={model.scene.id}
            sceneTable={sceneTable}
            onClearActivationRequest={(request) => void p2pSessionService.clearRaisedHand(request)}
            cardList={cards.list}
            onHandoutPreview={previewHandout}
            onPreviewScene={previewScene}
            onOpenChronicle={() => { setActivityOpen(true); setMobileLayer('feed'); }}
            onAddToScene={role === 'gm' ? openSceneAddTarget : undefined}
            onCreateCharacter={role === 'gm' ? creation.show : undefined}
            onCreateHandout={role === 'gm' ? createHandout : undefined}
            onOpenPlayersSettings={role === 'gm' ? () => changeSettingsSection('players') : undefined}
            onEditCharacter={displayedCharacter ? () => setEditingCharacterId(displayedCharacter.id) : undefined}
            onOpenTool={openTool}
            onEmptyAction={role === 'player' ? () => sending ? setStopCreation(sending.requestId) : creation.show() : undefined}
            onOpenActor={openActor}
          />}
        </div>
      </ActorHighlight>
      {contentPreviewItem && (
        <ContentPreviewPanel
          key={contentPreviewItem.id}
          playerActorId={playerCharacterId}
          item={contentPreviewItem}
          role={role}
          onClose={() => setContentPreviewItem(null)}
          onEditHandout={role === 'gm' ? openHandoutEditor : undefined}
        />
      )}
      {quickToolsOpen && <QuickToolsRail tab={routedUi.toolsTab === 'names' ? 'names' : 'npc'} onClose={closeTools} onOpenTool={openTool} />}
      {routedUi.toolsOpen && !quickToolsOpen && (
        <SharedToolsModal
          onEditorDirtyChange={setSharedToolsEditorDirty}
          role={role}
          tab={routedUi.toolsTab}
          targetCharacterId={role === 'player' ? model.character?.id ?? null : viewedCharacterId ?? model.character?.id ?? null}
          onClose={closeTools}
          onCreateLocalHero={localPlayerMode ? creation.show : undefined}
          onPlayLocalHero={localPlayerMode ? () => { closeTools(); setPanelOpen(true); setMobileLayer('sheet'); } : undefined}
          onLibraryCollectionChange={changeLibraryCollection}
          onLibraryCopyConsumed={consumeLibraryCopy}
          onLibraryEntryChange={changeLibraryEntry}
          onHandoutChange={openHandoutEditor}
          onSettingsSectionChange={changeSettingsSection}
          onTabChange={changeToolsTab}
          routedLibraryEntrySlug={routedUi.libraryEntrySlug}
          routedLibraryCopySlug={typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('copy')}
          routedHandoutId={routedUi.handoutId}
          routedSettingsSection={routedUi.settingsSection}
        />
      )}
      {stopCreation && sending?.requestId === stopCreation && <ConfirmDialog title="Вернуться к черновику?"
        body="Повторная отправка прекратится. Мастер всё ещё может получить предыдущий запрос. Черновик сохранится."
        confirmLabel="Вернуться к черновику" destructive={false} onCancel={() => setStopCreation(null)}
        onConfirm={() => {
          setStopCreation(null);
          if (p2pSessionService.stopPlayerHeroRetries(stopCreation)) creation.show();
        }} />}
      {creation.open && (
        <CharacterBuilderModal
          key={creationKey} draftKey={creationKey} blocked={creationBlock}
          content={content.generic}
          classes={content.classes}
          equipment={content.equipment}
          includePlaytest={contentAccessForGame(game)}
          onCancel={() => creation.close()}
          onCreate={createPlayerCharacterFromBuilder}
        />
      )}
      {editingCharacterId && characters.entities[editingCharacterId] && (
        <Dialog
          className="player-character-editor-dialog"
          aria-label={role === 'player' ? 'Редактор моего персонажа' : 'Редактор персонажа'}
          onClose={() => setEditingCharacterId(null)}
        >
          <CharacterEditor
            key={editingCharacterId}
            onClose={() => setEditingCharacterId(null)}
            character={characters.entities[editingCharacterId]}
            content={content}
            role={role}
            actor={mutationActor}
          />
        </Dialog>
      )}
      {onCloseGenerator && <ImageGeneratorDialog key={role} standalone={role !== 'gm'} onClose={onCloseGenerator} />}
    </main>
  );
}

function isDesktopLayout(): boolean {
  return typeof window === 'undefined' || window.matchMedia('(min-width: 921px)').matches;
}

function defaultActivityPanelOpen(): boolean {
  return typeof window === 'undefined' || window.matchMedia('(min-width: 1200px)').matches;
}

function defaultDetailPanelOpen(): boolean {
  return isDesktopLayout();
}

function resolveEnvironmentDisplay(
  environment: EncounterEnvironment | null,
  libraryEnvironments: Array<{ imageUrl: string | null; name: string; sourceId?: string | number; slug: string }>
): EncounterEnvironment | null {
  if (!environment || environment.imageUrl) return environment;
  const sourceId = environment.sourceId == null ? null : String(environment.sourceId);
  const libraryMatch = libraryEnvironments.find((item) => (
    (sourceId && item.sourceId != null && String(item.sourceId) === sourceId) ||
    (environment.sourceSlug && item.slug === environment.sourceSlug) ||
    item.name === environment.name
  ));
  return libraryMatch?.imageUrl ? { ...environment, imageUrl: libraryMatch.imageUrl } : environment;
}
