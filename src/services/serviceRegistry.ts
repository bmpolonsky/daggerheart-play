import { EventRollService } from './EventRollService';
import { unifiedRollDraftService } from './UnifiedRollDraftService';
import { BardService } from './BardService';
import { AssetService } from './AssetService';
import { OfflineService } from './OfflineService';
import { AudioService } from './AudioService';
import { GameService } from './GameService';
import { GmLobbyService } from './GmLobbyService';
import { ContentService } from './ContentService';
import { CharacterService } from './CharacterService';
import { DiceService } from './DiceService';
import { EncounterService } from './EncounterService';
import { FeedService } from './FeedService';
import { ImportExportService } from './ImportExportService';
import { MediaCallService } from './MediaCallService';
import { P2PSessionService } from './P2PSessionService';
import type { P2PTransportAdapter } from './p2p/P2PTransportAdapter';
import type { P2PTransportFactoryContext } from './p2p/P2PTransportAdapter';
import { createConfiguredP2PTransport } from './p2p/MultiStrategyP2PTransport';
import { HybridSessionTransport } from './p2p/HybridSessionTransport';
import { shouldUseServerSession } from '../domain/p2p/serverSession';
import { readSupabaseSessionConfig } from '../domain/p2p/supabaseSession';
import { SupabaseRelayTransport } from './SupabaseRelayTransport';
import { SupabaseAssetService } from './SupabaseAssetService';
import type { TrysteroP2PTransportOptions } from './TrysteroSyncTransport';
import { PersistenceService } from './PersistenceService';
import { PlayerActionRequestService } from './PlayerActionRequestService';
import { PlayerActivationQueueService } from './PlayerActivationQueueService';
import { PlayerPresenceService } from './PlayerPresenceService';
import { PreparedActorService } from './PreparedActorService';
import { RollLogService } from './RollLogService';
import { SceneTableService } from './SceneTableService';
import { SceneAudioBroadcastService } from './SceneAudioBroadcastService';
import { SyncService } from './SyncService';
import { TabletopService } from './TabletopService';
import { UiService } from './UiService';
import { WorldBackupService } from './WorldBackupService';
import { NameGeneratorService } from './NameGeneratorService';
import { TagTeamService } from './TagTeamService';
import { NpcGeneratorService } from './NpcGeneratorService';

export const nameGeneratorService = new NameGeneratorService();
export const assetService = new AssetService();
export const bardService = new BardService(assetService);
export const offlineService = new OfflineService(assetService);
export const persistenceService = new PersistenceService(undefined, assetService);
export const importExportService = new ImportExportService(assetService, persistenceService);
export const audioService = new AudioService();
export const gameService = new GameService();
export const characterService = new CharacterService();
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
export const sceneAudioBroadcastService = new SceneAudioBroadcastService();
export const syncService = new SyncService();
export const mediaCallService = new MediaCallService(syncService);
const e2eP2PTransportFactory = typeof window !== 'undefined' && navigator.webdriver
  ? (window as typeof window & { __DAGGERHEART_E2E_P2P_TRANSPORT_FACTORY__?: () => P2PTransportAdapter }).__DAGGERHEART_E2E_P2P_TRANSPORT_FACTORY__
  : undefined;
const sessionTransportFactory = (
  options: TrysteroP2PTransportOptions,
  context?: P2PTransportFactoryContext
): P2PTransportAdapter => {
  if (e2eP2PTransportFactory) return e2eP2PTransportFactory();
  if (context && shouldUseServerSession(context.role, undefined, context.connectionMode)) {
    const config = readSupabaseSessionConfig();
    if (config) {
      return new HybridSessionTransport(createConfiguredP2PTransport(options), context, {
        server: new SupabaseRelayTransport(context, config),
        serverFirst: true,
        fallbackToDirect: context.role === 'player' && context.connectionMode === undefined
      });
    }
  }
  return createConfiguredP2PTransport(options);
};
const supabaseSessionConfig = readSupabaseSessionConfig();
const supabaseAssetService = supabaseSessionConfig ? new SupabaseAssetService(supabaseSessionConfig) : undefined;
export const worldBackupService = supabaseSessionConfig ? new WorldBackupService(supabaseSessionConfig, importExportService) : null;
export const p2pSessionService = new P2PSessionService(syncService, playerActionRequestService, playerActivationQueueService, playerPresenceService, feedService, sceneTableService, diceService, assetService, audioService, sceneAudioBroadcastService, sessionTransportFactory, undefined, mediaCallService, characterService, supabaseAssetService);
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

export async function bootServices(): Promise<void> {
  persistenceService.start();
  await persistenceService.whenReady();
  sceneTableService.pruneOrphanTokens(characterService.characters$.get(), encounterService.encounter$.get());
  contentService.ensureLoaded();
}
