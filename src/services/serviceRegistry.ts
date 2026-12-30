import { markOpenWorkspace } from '../core/persistence/assetLifetime';
import { BackupComparisonService } from './BackupComparisonService';
import { LocalPlayerService } from './LocalPlayerService';
import { playerLobbyPath, localPlayerMode, currentRoutePathname, isCompendiumPath } from '../app/routing';
import { readWorkspaceRole, shouldResumeActiveSession } from './p2p/P2PSessionPersistence';
import { EventRollService } from './EventRollService';
import { unifiedRollDraftService } from './UnifiedRollDraftService';
import { BardService } from './BardService';
import { AssetService } from './AssetService';
import { OfflineService } from './OfflineService';
import { GameService } from './GameService';
import { GmLobbyService } from './GmLobbyService';
import { ContentService } from './ContentService';
import { CharacterService } from './CharacterService';
import { DiceService } from './DiceService';
import { EncounterService } from './EncounterService';
import { FeedService } from './FeedService';
import { ImportExportService } from './ImportExportService';
import { P2PSessionService } from './P2PSessionService';
import type { P2PTransportAdapter } from './p2p/P2PTransportAdapter';
import type { P2PTransportFactoryContext } from './p2p/P2PTransportAdapter';
import { RoomstepTransport } from './roomstep/RoomstepTransport';
import { roomApi } from './roomstep/api';
import { readSupabaseSessionConfig } from '../domain/p2p/supabaseSession';
import { LocalWorldBackupService } from './LocalWorldBackupService';
import { LegacyImageMaintenanceService } from './LegacyImageMaintenanceService';
import { PersistenceService } from './PersistenceService';
import { PlayerActionRequestService } from './PlayerActionRequestService';
import { PlayerActivationQueueService } from './PlayerActivationQueueService';
import { PlayerPresenceService } from './PlayerPresenceService';
import { PreparedActorService } from './PreparedActorService';
import { RollLogService } from './RollLogService';
import { SceneTableService } from './SceneTableService';
import { SyncService } from './SyncService';
import { TabletopService } from './TabletopService';
import { UiService } from './UiService';
import { WorldBackupService } from './WorldBackupService';
import { NameGeneratorService } from './NameGeneratorService';
import { TagTeamService } from './TagTeamService';
import { NpcGeneratorService } from './NpcGeneratorService';

export const nameGeneratorService = new NameGeneratorService();
markOpenWorkspace();
export const assetService = new AssetService();
export const bardService = new BardService(assetService);
export const offlineService = new OfflineService(assetService);
export const persistenceService = localPlayerMode ? new PersistenceService(null, undefined, null) : new PersistenceService(undefined, assetService);
export const importExportService = new ImportExportService(assetService, persistenceService);
export const backupComparisonService = new BackupComparisonService(importExportService, persistenceService, assetService);
export const gameService = new GameService();
export const characterService = new CharacterService();
export const localPlayers = new LocalPlayerService(characterService);
export const contentService = new ContentService();
export const npcGeneratorService = new NpcGeneratorService(contentService, gameService.game$);
export const diceService = new DiceService();
export const encounterService = new EncounterService();
export const feedService = new FeedService();
export const rollLogService = new RollLogService();
export const playerActionRequestService = new PlayerActionRequestService(diceService);
export const playerActivationQueueService = new PlayerActivationQueueService();
export const playerPresenceService = new PlayerPresenceService();
export const sceneTableService = new SceneTableService();
export const preparedActorService = new PreparedActorService(encounterService, sceneTableService);
export const syncService = new SyncService();
const e2eP2PTransportFactory = typeof window !== 'undefined' && navigator.webdriver
  ? (window as typeof window & { __DAGGERHEART_E2E_P2P_TRANSPORT_FACTORY__?: () => P2PTransportAdapter }).__DAGGERHEART_E2E_P2P_TRANSPORT_FACTORY__
  : undefined;
const sessionTransportFactory = (
  _options: object,
  context?: P2PTransportFactoryContext
): P2PTransportAdapter => {
  if (e2eP2PTransportFactory) return e2eP2PTransportFactory();
  const config = readSupabaseSessionConfig();
  if (!config || !context) throw new Error('Для сетевой игры нужно настроить Roomstep. Локальный мир доступен без сети.');
  return new RoomstepTransport(context, roomApi(config));
};
const supabaseSessionConfig = readSupabaseSessionConfig();
export const roomTransportAvailable = Boolean(supabaseSessionConfig || e2eP2PTransportFactory);
export const worldBackupService = !localPlayerMode && supabaseSessionConfig ? new WorldBackupService(supabaseSessionConfig, importExportService) : null;
export const p2pSessionService: P2PSessionService = new P2PSessionService(syncService, playerActionRequestService, playerActivationQueueService, playerPresenceService, feedService, sceneTableService, diceService, assetService, sessionTransportFactory, undefined, characterService, undefined, () => persistenceService.enterPlayerWorkspace(), (): Promise<void> => legacyImageMaintenance.pauseForRoomStart());
export const localWorldBackupService = new LocalWorldBackupService(
  persistenceService, importExportService, () => !persistenceService.isPlayerWorkspace && !p2pSessionService.isConnectedPlayerSession()
);
const legacyImageMaintenance = new LegacyImageMaintenanceService(persistenceService, importExportService, p2pSessionService, localWorldBackupService);
export const gmLobbyService = new GmLobbyService(p2pSessionService);
characterService.setDeathMoveRequestHandler((character, transition) => {
  if (p2pSessionService.isConnectedPlayerSession()) return;
  if (transition === 'defeatedRemoved') {
    feedService.cancelOpenDeathMoves(character.id);
    return;
  }
  feedService.requestDeathMove({
    actor: {
      actorId: character.id,
      actorName: character.name,
      actorType: 'character'
    },
    publication: 'public',
    dedupe: false
  });
});
export const tabletopService = new TabletopService({
  gameService,
  characterService,
  diceService,
  encounterService,
  feedService,
  rollLogService,
  sceneTableService,
  preparedActorService
});
export const eventRollService = new EventRollService({
  diceService, characterService, feedService, tabletopService, session: p2pSessionService,
  currentScopeKey: () => unifiedRollDraftService.currentScopeKey(),
  autoApplyRollConsequences: () => gameService.game$.get().autoApplyRollConsequences
});
export const tagTeamService = new TagTeamService({ dice: diceService,
  currentScopeKey: () => unifiedRollDraftService.currentScopeKey(),
  isConnectedPlayer: () => p2pSessionService.isConnectedPlayerSession() });
export const uiService = new UiService();

// A fresh tab has no table intent. A remembered room in another tab does
// not make a reference link a player join. Combat's copy links need the GM editor.
export const standaloneCompendium = typeof window !== 'undefined' && Boolean(window.location)
  && isCompendiumPath(currentRoutePathname()) && !readWorkspaceRole()
  && !shouldResumeActiveSession('player') && !shouldResumeActiveSession('gm')
  && !new URLSearchParams(window.location.search).has('copy');

export async function bootServices(): Promise<void> {
  if (localPlayerMode) {
    await Promise.all([localPlayers.start(), contentService.reload(false, true)]);
    return;
  }
  if (standaloneCompendium || currentRoutePathname() === playerLobbyPath) {
    await contentService.reload(false, true);
    return;
  }
  await startWorldServices();
}

let worldBoot: Promise<void> | undefined;

// The player lobby only needs the world after an explicit GM or library action.
export function startWorldServices() {
  return worldBoot ??= loadWorld();
}

async function loadWorld() {
  persistenceService.start();
  await persistenceService.whenReady();
  if (persistenceService.blockedRead$.get()) return;
  localWorldBackupService.start();
  sceneTableService.pruneOrphanTokens(characterService.characters$.get(), encounterService.encounter$.get());
  contentService.ensureLoaded();
  legacyImageMaintenance.start();
}
