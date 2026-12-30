import { HeroTransferService } from './HeroTransferService';
import { createdHeroId, creationDraftKey, PlayerHeroCreation } from './p2p/PlayerHeroCreation';
import { hashRouteLocation, localPlayerMode, playerLobbyPath, routeFromLocation } from '../app/routing';
import { contentAccessForGame } from '../domain/content/access';
import { localPortrait, type LocalHero } from './LocalPlayerService';
import { incomingBard, outgoingBard } from '../stores/roomBard';
import { readRoomMediaPlan, roomMediaBlobMatches, type RoomMediaAsset, type RoomMediaPlan } from '../domain/roomstep/roomMedia';
import { RoomMediaPreloader } from './roomstep/RoomMediaPreloader';
import { readRoomBard } from '../domain/roomstep/roomBard';
import { readSessionFeatures, withSessionFeatures } from '../domain/p2p/sessionFeatures';
import { isSharedTagTeam } from '../domain/rules/teamwork';
import { isValidExtraDice, normalizeExtraDice } from '../domain/rules/extraDice';
import { PortraitUploadService } from './PortraitUploadService';
import { assetIdFromReference } from '../domain/game/assetReferences';
import { publicAssetUrl } from '../domain/content/publicAssets';
import { Store } from '../core/store/Store';
import { createKeyValueStore, type KeyValueDocumentStore } from '../core/persistence/keyValueStore';
import { P2P_CHARACTER_OUTBOX_STORAGE } from '../core/persistence/storageKeys';
import { clamp, toSafeInteger } from '../core/utils/clamp';
import { nowIso } from '../core/utils/date';
import { createId } from '../core/utils/id';
import { readStoredPlayerSeatId, buildPlayerInviteRoomCode, buildPlayerInviteUrl, createShortRoomCode, normalizeSessionRoomId } from '../domain/p2p/sessionLinks';
import { readP2PNetworkSettings } from '../domain/p2p/networkSettings';
import { readSessionConnectionMode } from '../domain/p2p/sessionConnectionMode';
import type { SessionConnectionMode } from '../domain/p2p/serverSession';
import { createCharacter, sanitizeWealth } from '../domain/rules/factories';
import { syncCharacterDefeatedCondition } from '../domain/rules/characterDamage';
import { isCustomCondition } from '../domain/rules/customConditions';
import { buildEffectiveCharacterStats } from '../domain/rules/effects';
import { resolveDomainCardTokenMax } from '../domain/rules/domainCards';
import { ActorStatus, normalizeStatusTag } from '../domain/rules/statuses';
import type { SyncEventContext, SyncTargetPeer, TableParticipant } from '../domain/tabletop/types';
import type { Character, CharacterCondition, FeedEntry, PersistedState, RollLogEntry } from '../domain/rules/types';
import { gameStore, charactersStore, resetAllStores, subscribeToSyncedGameStores } from '../stores/gameStores';
import { hydratePersistedState, snapshotPersistedState } from '../stores/persistedState';
import type { PlayerActionRequest, SubmitPlayerActionRequestInput } from './PlayerActionRequestService';
import type { PlayerActionRequestService } from './PlayerActionRequestService';
import type { PlayerActivationInput, PlayerActivationQueueItem, PlayerActivationQueueService } from './PlayerActivationQueueService';
import type { PlayerPresence, PlayerPresenceService } from './PlayerPresenceService';
import type { AssetService } from './AssetService';
import type { DiceService } from './DiceService';
import type { FeedService } from './FeedService';
import type { CharacterService } from './CharacterService';
import type { SupabaseAssetService } from './SupabaseAssetService';
import type {
  AssetRequestReason,
  PlayerCharacterResourcePatch,
  PlayerCharacterCreateMessage,
  PlayerCharacterResourcesMessage,
  PlayerCharacterUpdateAckMessage,
  PlayerCharacterUpdateMessage,
  PlayerDecision,
  PlayerDecisionMessage,
  PlayerRestChoiceMessage,
  PlayerRollIntent,
  PlayerRollIntentMessage,
  PlayerRollAckMessage,
  SessionCapabilitiesMessage,
  PlayerTokenMoveMessage,
  SyncService
} from './SyncService';
import type { SceneTableService } from './SceneTableService';
import { toastService } from './ToastService';
import {
  forgetActiveSession,
  initialInviteDraftState,
  persistActiveSession,
  persistInviteDraft,
  persistRoomCodeRefreshBlockedUntil,
  persistWorkspaceRole,
  readActiveSession
} from './p2p/P2PSessionPersistence';
import { P2PRoomConnection, type P2PRoomConnectionConfig, type P2PRoomConnectionEvent } from './p2p/P2PRoomConnection';
import type { P2PSessionTransportMode, P2PTransportAdapter, P2PTransportFactoryContext, P2PTransportPeerDiagnostic, P2PTransportRouteDiagnostic, P2PTransportRouteSwitchEvent } from './p2p/P2PTransportAdapter';
import { applyBrowserCustomContent, readBrowserCustomContent, subscribeCustomContentChanges } from '../core/persistence/browserProjectContent';
import type { GameCustomContent } from '../domain/game/gameDocument';
import { P2PAssetTransferService } from './P2PAssetTransferService';
import { reportOperationalError } from '../core/observability/sentry';
import { applyCharacterPatch, createCharacterPatch, createCharacterRollbackPatch, rollbackRejectedCharacterPatch, isCharacterPatch, type CharacterPatch } from '../domain/p2p/characterPatch';
import { isPlayerCharacterUpdateMessage, playerCharacterUpdateOperationHash, playerRollIntentOperationHash } from './SyncService';

import { connectionErrorCode, type ConnectionStageDiagnostic } from '../domain/p2p/connectionDiagnostics';

export type P2PSessionRole = 'gm' | 'player';
export type P2PConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'degraded' | 'error';


export interface CharacterSyncDelivery {
  actorId: string;
  participantId: string;
  revision: number;
  state: 'pending' | 'confirmed' | 'failed';
  at: string;
  message: string;
}

export interface P2PSessionState {
  connected: boolean;
  connectionDiagnostics?: ConnectionStageDiagnostic[];
  status: P2PConnectionStatus;
  role: P2PSessionRole | null;
  roomId: string;
  peerId: string | null;
  peers: string[];
  lastSnapshotAt: string | null;
  latestRollAnimationId: string | null;
  lastRequestAt: string | null;
  message: string;
  routes: P2PTransportRouteDiagnostic[];
  routePeers: P2PTransportPeerDiagnostic[];
  transportMode?: P2PSessionTransportMode;
  preloadRoomMedia?: boolean;
  directPeers?: string[];
  rollPending?: boolean;
  pendingRollIntentId?: string | null;
  characterSync?: Record<string, CharacterSyncDelivery>;
  characterSyncEvents?: CharacterSyncDelivery[];
  extraActionDiceSupported?: boolean;
  extraActionDiceSupportReason?: string | null;
}

export interface P2PSessionStartInput {
  preloadRoomMedia?: boolean;
  roomId: string;
  participantName?: string;
  participantId?: string;
  actorIds?: string[];
  connectionMode?: SessionConnectionMode;
}

export interface P2PSessionInvite {
  roomId: string;
  inviteUrl: string;
}

export interface P2PStoredSessionSummary {
  preloadRoomMedia?: boolean;
  transportPeerId?: string;
  role: P2PSessionRole;
  roomId: string;
  participantName: string;
  participantId?: string;
  actorIds?: string[];
  connectionMode?: SessionConnectionMode;
}

export interface P2PInviteDraftState {
  roomId: string;
  inviteUrl: string;
  roomCodeRefreshBlockedUntil: number;
}

export interface P2PInviteContext {
  origin: string;
  basePath?: string;
}

export interface PlayerActorContext {
  participantId?: string | null;
  actorId?: string | null;
  actorName?: string | null;
}

interface RemotePeerContext {
  logicalPeerId?: string;
  verifiedPeerId?: string;
}

interface CanonicalCharacterConfirmation {
  actorId: string;
  participantId: string;
  revision: number;
  generation: number;
  graceUntil: number;
  attempts: number;
  lastAttemptAt?: number;
}

interface PendingPlayerCharacterUpdate {
  message: PlayerCharacterUpdateMessage;
  rollback?: CharacterPatch;
  lastAttemptAt?: number;
}

interface PersistedPendingPlayerCharacterUpdate extends PendingPlayerCharacterUpdate {
  roomId: string;
}

const AUTO_SNAPSHOT_DELAY_MS = 350;
const PRODUCT_SYNC_RECOVERY_POLL_MS = 5000;
const CANONICAL_CHARACTER_RECOVERY_MAX_ATTEMPTS = 3;
const SERVER_HEARTBEAT_MS = 15_000;
const SERVER_PEER_TIMEOUT_MS = 45_000;
const PLAYER_ROLL_ACK_TIMEOUT_MS = 5_000;
const ROOM_CODE_REFRESH_COOLDOWN_MS = 30_000;
const PENDING_PLAYER_CHARACTER_UPDATES_KEY = 'daggerheart-pending-player-character-updates';
export class P2PSessionService {
  private sessionStore = new Store<P2PSessionState>({
    connected: false,
    status: 'disconnected',
    role: null,
    roomId: '',
    peerId: null,
    peers: [],
    lastSnapshotAt: null,
    latestRollAnimationId: null,
    lastRequestAt: null,
    message: 'Сетевая игра не запущена.',
    routes: [],
    routePeers: [],
    transportMode: 'p2p',
    directPeers: [],
    rollPending: false,
    pendingRollIntentId: null,
    extraActionDiceSupported: false,
    extraActionDiceSupportReason: null
  });
  readonly session$ = this.sessionStore.toStream();
  private inviteStore = new Store<P2PInviteDraftState>(localPlayerMode
    ? { roomId: '', inviteUrl: '', roomCodeRefreshBlockedUntil: 0 } : initialInviteDraftState());
  readonly invite$ = this.inviteStore.toStream();

  private snapshotTimer: number | undefined;
  private productRecoveryTimer: number | undefined;
  private canonicalCharacterConfirmationTimer: number | undefined;
  private canonicalCharacterConfirmation: CanonicalCharacterConfirmation | null = null;
  private canonicalCharacterConfirmationGeneration = 0;
  private roomCodeRefreshTimer: number | undefined;
  private activeRoomConnection: P2PRoomConnection | null = null;
  private startInFlight: { role: P2PSessionRole; roomId: string; promise: Promise<void> } | null = null;
  private assetTransferService: P2PAssetTransferService;
  private portraitUploadService: PortraitUploadService;
  private assetDownloads = new Map<string, Promise<boolean>>();
  readonly mediaPreloader: RoomMediaPreloader;
  private pendingRoomMedia: RoomMediaPlan | null = null;
  private publishedPlayerFeedEntrySignatures = new Map<string, string>();
  private publishingPlayerFeedEntryIds = new Set<string>();
  private playerCharacterFullSignatures = new Map<string, string>();
  private playerCharacterRevisions = new Map<string, number>();
  private pendingPlayerCharacterUpdates = new Map<string, PendingPlayerCharacterUpdate>();
  private readonly playerCharacterOutboxStore: KeyValueDocumentStore | null = createKeyValueStore(
    P2P_CHARACTER_OUTBOX_STORAGE.dbName,
    P2P_CHARACTER_OUTBOX_STORAGE.storeName
  );
  private playerCharacterOutboxQueue: Promise<void> = Promise.resolve();
  readonly transfers: HeroTransferService;
  private readonly playerCreation = new PlayerHeroCreation();
  readonly playerCreation$ = this.playerCreation.status$;
  private processedPlayerCharacterCreateIds = new Set<string>();
  // Bounded to this GM session; deliberately not a restart-durable receipt.
  private playerRollReceipts = new Map<string, { operationHash: string; accepted?: boolean }>();
  private pendingPlayerRollOperationHash: string | null = null;
  private foregroundResumeGeneration = 0;
  private foregroundRefresh: Promise<void> | null = null;
  private capabilitiesGeneration = 0;
  private capabilitiesResponseTimes = new Map<string, number>();
  private capabilitiesRequest: { requestId: string; generation: number; attempts: number; lastAttemptAt?: number; answered: boolean } | null = null;
  private gmSnapshotAuthority: { logicalPeerId: string; verifiedPeerId: string } | null = null;
  private subscriptions = new SubscriptionBag();
  private suppressPlayerStoreForwarding = false;
  private playerActorContext: PlayerActorContext = {};
  private localParticipantId: string | null = null;
  private gmWakeLock: WakeLockSentinel | null = null;
  private hasDirectGmSnapshot = false;
  private playerRollAckTimer: number | undefined;

  constructor(
    private syncService: SyncService,
    private playerActionRequestService: PlayerActionRequestService,
    private playerActivationQueueService: PlayerActivationQueueService,
    private playerPresenceService: PlayerPresenceService,
    private feedService: FeedService,
    private sceneTableService: SceneTableService,
    private diceService: DiceService | undefined,
    private assetService: AssetService,
    private transportFactory: (options: object, context?: P2PTransportFactoryContext) => P2PTransportAdapter = () => { throw new Error('Roomstep не настроен.'); },
    private roomConnectionConfig: P2PRoomConnectionConfig = {},
    private characterService?: CharacterService,
    private supabaseAssetService?: SupabaseAssetService,
    private beforePlayerReset?: () => Promise<void>,
    private beforeRoomStart?: () => Promise<void>
  ) {
    this.transfers = new HeroTransferService(syncService, sceneTableService, characterService,
      () => this.sessionStore.get(), () => this.creationScope(), () => this.activeRoomConnection?.gmPeerId() ?? null,
      peer => {
        const session = this.sessionStore.get();
        return session.role === 'gm' && session.connected && !!this.activeRoomConnection?.peers().includes(peer);
      }, () => { void this.publishSnapshot(); });
    this.mediaPreloader = new RoomMediaPreloader(id => this.assetService.getBlob(id),
      asset => this.requestAsset(asset.id, 'preload', asset));
    this.assetTransferService = new P2PAssetTransferService(
      syncService,
      assetService,
      sceneTableService,
      () => this.sessionStore.get(),
      () => this.activeRoomConnection,
      (patch) => this.patchSession(patch),
      (id, bytes) => this.mediaPreloader.receivedBytes(id, bytes)
    );
    this.portraitUploadService = new PortraitUploadService(
      assetService, syncService, () => this.activeRoomConnection, () => this.sessionStore.get(),
      (participantId, actorId, context) => this.authorizePortraitUpload(participantId, actorId, context),
      supabaseAssetService
    );
    this.scheduleRoomCodeRefreshCooldown(this.inviteStore.get().roomCodeRefreshBlockedUntil);
  }

  setInviteRoomId(roomId: string): void {
    this.inviteStore.update((state) => ({
      ...state,
      roomId: normalizeSessionRoomId(roomId, ''),
      inviteUrl: ''
    }));
    this.persistInviteDraft();
  }

  async refreshGmRoomCode(): Promise<void> {
    const draft = this.inviteStore.get();
    if (draft.roomCodeRefreshBlockedUntil > Date.now()) return;

    const session = this.sessionStore.get();
    const hasActiveGmRoom = session.role === 'gm' && (session.connected || session.status === 'connecting') && Boolean(session.roomId);
    this.setRoomCodeRefreshBlockedUntil(Date.now() + ROOM_CODE_REFRESH_COOLDOWN_MS);
    if (hasActiveGmRoom) {
      await this.stop();
    }
    this.setInviteRoomId(createShortRoomCode());
    toastService.confirm(hasActiveGmRoom ? 'Новая ссылка готова.' : 'Код комнаты обновлен. Новая ссылка готова.');
  }

  previewInviteUrl(context: P2PInviteContext): string {
    const roomId = this.getGmRoomId();
    if (!roomId) return '';
    return buildPlayerInviteUrl({
      ...context,
      roomId,
      connectionMode: this.isActiveGmRoom(roomId) ? this.activeConnectionMode() : readSessionConnectionMode(),
      networkSettings: this.isActiveGmRoom(roomId) ? undefined : readP2PNetworkSettings()
    });
  }

  setGmRoomMediaPreload(enabled: boolean): void {
    const session = this.sessionStore.get();
    if (session.role !== 'gm' || !session.connected || session.preloadRoomMedia === enabled) return;
    this.patchSession({ preloadRoomMedia: enabled });
    const saved = this.storedSessionForRoom(session.roomId, 'gm');
    if (saved) this.persistActiveSession('gm', session.roomId, saved.participantName, saved.participantId, saved.actorIds, saved.connectionMode);
    this.scheduleSnapshot();
  }

  getGmRoomId(): string {
    const session = this.sessionStore.get();
    if (session.role === 'gm' && session.roomId) {
      return session.roomId;
    }
    return this.inviteStore.get().roomId;
  }

  playerPeerActivity() {
    const session = this.sessionStore.get();
    return session.role === 'gm' ? this.activeRoomConnection?.peerActivity() ?? [] : [];
  }

  hasConnectedPlayers(): boolean {
    const session = this.sessionStore.get();
    return session.role === 'gm' && session.peers.length > 0;
  }

  canPublishSnapshotToPlayers(): boolean {
    const session = this.sessionStore.get();
    return session.role === 'gm' && session.connected && session.peers.length > 0;
  }

  setPlayerActorContext(context: PlayerActorContext): void {
    const next = {
      participantId: context.participantId?.trim() || undefined,
      actorId: context.actorId?.trim() || undefined,
      actorName: context.actorName?.trim() || this.playerActorContext.actorName?.trim() || undefined
    };
    const seatChanged = next.participantId !== this.playerActorContext.participantId || next.actorId !== this.playerActorContext.actorId;
    if (seatChanged) this.clearCanonicalCharacterConfirmation();
    this.playerActorContext = next;
    const session = this.sessionStore.get();
    if (seatChanged && session.role === 'player' && session.connected) this.recoverPlayerCreation();
    if (!seatChanged || session.role !== 'player' || !session.roomId || !next.participantId || !next.actorId) return;
    for (const actorId of this.pendingPlayerCharacterUpdates.keys()) {
      if (actorId !== next.actorId) this.pendingPlayerCharacterUpdates.delete(actorId);
    }
    this.persistActiveSession('player', session.roomId, next.actorName, next.participantId, [next.actorId], this.activeConnectionMode());
    void this.restorePendingPlayerCharacterUpdates(session.roomId, next.participantId, [next.actorId]).then(() => {
      if (session.connected) void this.republishPendingPlayerCharacterUpdates();
    });
  }

  isConnectedPlayerSession(): boolean {
    const session = this.sessionStore.get();
    return session.role === 'player' && session.connected;
  }

  storedSession(): P2PStoredSessionSummary | null {
    const saved = readActiveSession();
    if (saved?.protocol !== 'roomstep') return null;
    return {
      role: saved.role,
      roomId: normalizeSessionRoomId(saved.roomId, ''),
      participantName: saved.participantName,
      ...(saved.participantId ? { participantId: saved.participantId } : {}),
      ...(saved.transportPeerId ? { transportPeerId: saved.transportPeerId } : {}),
      ...(saved.actorIds ? { actorIds: saved.actorIds } : {}),
      ...(saved.connectionMode ? { connectionMode: saved.connectionMode } : {}),
      ...(typeof saved.preloadRoomMedia === 'boolean' ? { preloadRoomMedia: saved.preloadRoomMedia } : {})
    };
  }

  storedSessionForRoom(roomId: string, role?: P2PSessionRole): P2PStoredSessionSummary | null {
    const saved = this.storedSession();
    return saved?.roomId === roomId && (!role || saved.role === role) ? saved : null;
  }

  async createGmInviteFromDraft(input: P2PInviteContext & { participantName?: string; connectionMode?: SessionConnectionMode; preloadRoomMedia?: boolean }): Promise<P2PSessionInvite> {
    const draft = this.inviteStore.get();
    try {
      const active = this.sessionStore.get();
      const hasActiveGmRoom = active.role === 'gm' && (active.connected || active.status === 'connecting') && Boolean(active.roomId);
      const connectionMode = hasActiveGmRoom ? this.activeConnectionMode() : input.connectionMode ?? readSessionConnectionMode();
      const roomId = hasActiveGmRoom ? active.roomId : buildPlayerInviteRoomCode(draft.roomId, readP2PNetworkSettings());
      if (!hasActiveGmRoom) {
        await this.startGmRoom({
          roomId,
          participantName: input.participantName,
          preloadRoomMedia: input.preloadRoomMedia,
          connectionMode
        });
      }
      const invite: P2PSessionInvite = {
        roomId,
        inviteUrl: buildPlayerInviteUrl({
          origin: input.origin,
          basePath: input.basePath,
          roomId,
          connectionMode,
          networkSettings: hasActiveGmRoom ? undefined : readP2PNetworkSettings()
        })
      };
      this.inviteStore.set({
        roomId: invite.roomId,
        inviteUrl: invite.inviteUrl,
        roomCodeRefreshBlockedUntil: draft.roomCodeRefreshBlockedUntil
      });
      this.persistInviteDraft();
      return invite;
    } catch (error) {
      toastService.show(error instanceof Error ? error.message : 'Не удалось создать приглашение.', 'error');
      throw error;
    }
  }

  /** Leave a previous player transport without deleting its identity or pending edits. */
  async enterGmWorkspace(): Promise<void> {
    if (this.startInFlight?.role === 'player') {
      await this.startInFlight.promise.catch(() => undefined);
    }
    if (this.sessionStore.get().role === 'player') {
      await this.stop({ forgetSession: false });
    }
    persistWorkspaceRole('gm');
  }

  async ensureGmRoom(participantName?: string): Promise<boolean> {
    const session = this.sessionStore.get();
    if (session.role === 'gm' && (session.connected || session.status === 'connecting')) {
      return true;
    }
    if (await this.restoreActiveSession('gm', participantName)) {
      return true;
    }

    const draft = this.inviteStore.get();
    const roomId = normalizeSessionRoomId(draft.roomId, createShortRoomCode());
    this.inviteStore.update((state) => ({
      ...state,
      roomId,
      inviteUrl: ''
    }));
    this.persistInviteDraft();
    await this.startGmRoom({
      roomId,
      participantName
    });
    return true;
  }

  get isRoomStarting(): boolean { return Boolean(this.startInFlight); }

  async startGmRoom(input: P2PSessionStartInput): Promise<void> {
    const roomId = buildPlayerInviteRoomCode(input.roomId, readP2PNetworkSettings());
    const connectionMode = input.connectionMode ?? readSessionConnectionMode();
    await this.startRoom('gm', roomId, () => this.openGmRoom({ ...input, roomId, connectionMode }));
  }

  private async openGmRoom(input: P2PSessionStartInput): Promise<void> {
    await this.stop({ forgetSession: false });
    await this.assetService.normalizeEmbeddedHandoutAssets();
    this.patchSession({ preloadRoomMedia: input.preloadRoomMedia === true });
    const roomId = normalizeSessionRoomId(input.roomId);
    const participant = this.createParticipant('gm', input.participantName, {
      id: input.participantId
    });
    const transport = this.createTransport(participant, input.connectionMode);
    this.localParticipantId = participant.id;
    this.sceneTableService.upsertParticipantPresence({
      id: participant.id,
      name: participant.name,
      role: 'gm',
      actorIds: participant.actorIds,
      peerId: transport.peerId,
      connected: true
    });
    this.sceneTableService.ensurePlayerSeatsForCharacters(Object.values(charactersStore.get().entities));
    this.syncService.setTransport(transport);
    this.bindSessionCapabilitiesSync();
    this.subscriptions.add(this.syncService.subscribeSnapshotRequests((_request, _event, context) => {
      this.patchSession({ lastRequestAt: nowIso(), message: 'Игрок запрашивает данные игры.' });
      void this.publishSnapshot({ targetPeer: context?.sourcePeerId, preserveScheduled: Boolean(context?.sourcePeerId) });
    }));
    this.patchSession({ status: 'connecting', role: 'gm', roomId, message: 'Запускаем сетевую игру.' });
    try {
      await this.syncService.connectAuthority(roomId, participant);
    } catch (error) {
      // Leaving the GM in "connecting" disables retry and treats a failed room as active.
      if (this.activeRoomConnection === transport) {
        this.subscriptions.clear();
        await this.syncService.disconnect().catch(() => undefined);
        this.patchSession({ connected: false, status: 'error', message: connectionErrorCode(error) === 'board_too_large'
          ? 'Состояние стола слишком большое для сетевой игры. Вынесите изображения в файлы.'
          : 'Не удалось запустить сетевую игру. Проверьте диагностику соединения.' });
      }
      throw error;
    }
    this.subscriptions.add(this.syncService.subscribePlayerRequests((request, _event, context) => {
      const received = this.playerActionRequestService.receiveRemote(request as PlayerActionRequest);
      if (received && received.status !== 'pending') {
        void this.syncService.publishPlayerRequest(received, context?.sourcePeerId).catch(() => undefined);
      }
      this.patchSession({ lastRequestAt: nowIso(), message: 'Получена заявка игрока.' });
    }));
    this.subscriptions.add(this.syncService.subscribeFeedEntries((entry, _event, context) => {
      const accepted = this.acceptPlayerChatMessage(entry, remotePeerContext(context));
      this.patchSession({ lastRequestAt: nowIso(), message: accepted ? 'Получено сообщение игрока.' : 'Событие игрока отклонено.' });
    }));
    this.subscriptions.add(this.syncService.subscribePlayerTokenMoves((move, _event, context) => {
      if (transport.sessionMode() === 'roomstep') {
        const table = this.sceneTableService.sceneTable$.get();
        const piece = table.scenes[table.liveSceneId]?.tokens.find(t => t.id === move.tokenId);
        const owner = this.ownerParticipantForActor(move.actorId);
        if (move.sceneId !== table.liveSceneId || !piece || piece.hidden || piece.locked ||
            piece.ownership.visibility !== 'public' || piece.actor.id !== move.actorId ||
            !owner || owner.peerId !== context?.sourcePeerId || !this.authorizePlayerActor(owner.id, move.actorId, remotePeerContext(context))) return;
      }
      const moved = this.sceneTableService.moveTokenInScene(move.sceneId, move.tokenId, move.x, move.y, move.actorId);
      if (!moved) {
        this.patchSession({ lastRequestAt: nowIso(), message: 'Движение токена отклонено.' });
        return;
      }
      this.patchSession({ lastRequestAt: nowIso(), message: 'Токен игрока перемещен.' });
      void this.publishSnapshot();
    }));
    this.subscriptions.add(this.syncService.subscribePlayerRestChoices((message, _event, context) => {
      if (!this.applyPlayerRestChoice(message, remotePeerContext(context))) {
        this.patchSession({ lastRequestAt: nowIso(), message: this.playerActorRejectionMessage(message.participantId, message.actorId, 'Выбор отдыха отклонен') });
        return;
      }
      this.patchSession({ lastRequestAt: nowIso(), message: 'Выбор отдыха игрока обновлен.' });
      void this.publishSnapshot();
    }));
    this.subscriptions.add(this.syncService.subscribePlayerRollIntents((message, _event, context) => {
      void (async () => {
        const result = this.processPlayerRollIntent(message, remotePeerContext(context));
        this.patchSession({ lastRequestAt: nowIso(), message: result.accepted ? 'Бросок игрока выполнен.' : result.reason ?? 'Бросок игрока отклонён.' });
        await Promise.allSettled([
          this.publishSnapshot({ targetPeer: context?.sourcePeerId, preserveScheduled: Boolean(context?.sourcePeerId) }),
          this.syncService.publishPlayerRollAck({ type: 'playerRollAck', intentId: message.intentId, ...result }, context?.sourcePeerId)
        ]);
      })();
    }));
    this.subscriptions.add(this.syncService.subscribePlayerDecisions((message, _event, context) => {
      if (!this.applyPlayerDecision(message, remotePeerContext(context))) {
        this.patchSession({ lastRequestAt: nowIso(), message: this.playerActorRejectionMessage(message.participantId, message.actorId, 'Выбор игрока отклонен') });
        return;
      }
      this.patchSession({ lastRequestAt: nowIso(), message: 'Выбор игрока ожидает подтверждения мастера.' });
      void this.publishSnapshot();
    }));
    this.subscriptions.add(this.syncService.subscribePlayerCharacterCreates((message) => {
      if (!this.applyPlayerCharacterCreate(message)) {
        this.patchSession({ lastRequestAt: nowIso(), message: 'Создание персонажа отклонено.' });
        void this.publishSnapshot();
        return;
      }
      this.patchSession({ lastRequestAt: nowIso(), message: 'Персонаж игрока создан.' });
      void this.publishSnapshot();
    }));
    this.subscriptions.add(this.syncService.subscribePlayerActivations((message) => {
      this.playerActivationQueueService.receiveRemote(message);
      this.patchSession({ lastRequestAt: nowIso(), message: message.type === 'raise' ? 'Игрок поднял руку.' : 'Очередь активаций обновлена.' });
    }));
    this.subscriptions.add(this.syncService.subscribePlayerPresence((presence, _event, context) => {
      if (this.upsertParticipantFromPlayerPresence(presence, remotePeerContext(context))) this.playerPresenceService.upsert(presence);
    }));
    this.subscriptions.add(this.syncService.subscribePlayerCharacterResources((message, _event, context) => {
      if (!this.applyPlayerCharacterResources(message, remotePeerContext(context))) {
        return;
      }
      this.patchSession({ lastRequestAt: nowIso(), message: 'Ресурсы персонажа игрока обновлены.' });
      void this.publishSnapshot();
    }));
    this.subscriptions.add(this.syncService.subscribePlayerCharacterUpdates((message, _event, context) => {
      void this.receivePlayerCharacterUpdate(message, context);
    }));
    this.subscriptions.add(this.assetTransferService.subscribeGm());
    this.subscriptions.add(this.portraitUploadService.subscribe(transport));
    this.subscriptions.add(outgoingBard.subscribe(() => this.scheduleSnapshot()));
    subscribeToSyncedGameStores(() => this.scheduleSnapshot()).forEach((unsubscribe) => this.subscriptions.add(unsubscribe));
    this.subscriptions.add(subscribeCustomContentChanges('all', () => this.scheduleSnapshot()));
    this.sessionStore.update((state) => {
      const peers = this.activeRoomConnection?.peers() ?? [];
      return {
        ...state,
        connected: true,
        status: 'connected',
        role: 'gm',
        roomId,
        peerId: transport.peerId,
        peers,
        routes: transport.routeDiagnostics(),
        routePeers: transport.peerDiagnostics(),
        transportMode: transport.sessionMode(),
        directPeers: transport.directPeerIds(),
        lastSnapshotAt: state.role === 'gm' && state.roomId === roomId ? state.lastSnapshotAt : null,
        lastRequestAt: state.role === 'gm' && state.roomId === roomId ? state.lastRequestAt : null,
        message: peers.length > 0 ? 'Игрок подключился.' : 'Сетевая игра запущена.'
      };
    });
    this.startGmActivityGuard();
    if (transport.sessionMode() === 'roomstep') this.scheduleSnapshot();
    this.persistActiveSession('gm', roomId, input.participantName, participant.id, participant.actorIds, input.connectionMode);
  }

  async startPlayerRoom(input: P2PSessionStartInput, retry = false): Promise<void> {
    // An explicit invitation overrides a previous local GM choice in this tab.
    persistWorkspaceRole('player');
    const roomId = buildPlayerInviteRoomCode(input.roomId, readP2PNetworkSettings());
    const storedPlayerSession = this.storedSessionForRoom(roomId, 'player');
    await this.startRoom('player', roomId, () => this.openPlayerRoom({
      ...input,
      roomId,
      connectionMode: undefined,
      participantId: input.participantId ?? storedPlayerSession?.participantId,
      participantName: input.participantName ?? storedPlayerSession?.participantName,
      transportPeerId: storedPlayerSession?.transportPeerId
    }), retry);
  }

  /** An explicit retry must bypass the active-room guard after a failed poll.
   * Keep the stored seat and transport identity, and the persisted character outbox. */
  async retryPlayerRoom(roomId: string): Promise<void> {
    const normalized = normalizeSessionRoomId(roomId, '');
    const session = this.sessionStore.get();
    const saved = this.storedSessionForRoom(normalized, 'player');
    const currentRoom = session.role === 'player' && session.roomId === normalized;
    if (!normalized || session.role === 'gm' || (!saved && !currentRoom) || this.startInFlight) return;
    if (currentRoom && session.connected && session.status === 'connected') return;
    if (currentRoom && session.status === 'connecting') return;
    const participantId = saved?.participantId ?? this.playerActorContext.participantId ?? undefined;
    const actorIds = saved?.actorIds ?? (this.playerActorContext.actorId ? [this.playerActorContext.actorId] : []);
    await this.startPlayerRoom({
      roomId: normalized,
      participantId,
      participantName: saved?.participantName ?? this.playerActorContext.actorName ?? undefined,
      actorIds
    }, true);
  }

  // Keep the choice in this tab only. No world snapshot or unassigned sheets
  // are staged in browser storage, even if the player closes the tab here.
  private finishedPlayer = new Store<{ hero: LocalHero | null } | null>(null);
  readonly finishedPlayer$ = this.finishedPlayer.toStream();
  private leavingPlayer = false;

  async leavePlayerRoom(message?: string): Promise<void> {
    const session = this.sessionStore.get();
    const roomId = session.role === 'player' ? session.roomId : '';
    if (!roomId || this.leavingPlayer) return;
    this.leavingPlayer = true;
    try {
      const ended = Boolean(message && session.lastSnapshotAt);
      const actor = ended && routeFromLocation() === 'game' && this.requirePlayerActorContext();
      const character = actor && readStoredPlayerSeatId(roomId) === actor.participantId
        && this.participantOwnsActor(actor.participantId, actor.actorId)
        ? charactersStore.get().entities[actor.actorId] : null;
      const hero = character ? { character, access: contentAccessForGame(gameStore.get()) } : null;
      await this.stop();
      // Back must not reinterpret a closed player's #/game as a GM workspace.
      const search = message ? '' : new URLSearchParams({ room: roomId }).toString();
      window.history.replaceState({}, '', hashRouteLocation(playerLobbyPath, search).url);
      if (ended) this.finishedPlayer.set({ hero });
      else if (message) toastService.show(message, 'warning');
      window.dispatchEvent(new PopStateEvent('popstate'));
    } catch {
      toastService.show('Не удалось завершить подключение. Повторите выход из комнаты.', 'error');
    } finally {
      this.leavingPlayer = false;
    }
  }

  private async openPlayerRoom(input: P2PSessionStartInput & { transportPeerId?: string }): Promise<void> {
    await this.stop({ forgetSession: false });
    await this.beforePlayerReset?.();
    this.hasDirectGmSnapshot = false;
    resetAllStores();
    const participant = this.createParticipant('player', input.participantName, {
      id: input.participantId,
      actorIds: input.actorIds
    });
    this.localParticipantId = participant.id;
    this.setPlayerActorContext({
      participantId: participant.id,
      actorId: input.actorIds?.[0],
      actorName: input.participantName
    });
    const roomId = normalizeSessionRoomId(input.roomId);
    await this.restorePendingPlayerCharacterUpdates(roomId, participant.id, input.actorIds);
    // Keep the connection identity stable when switching from lobby to seat;
    // it is routing metadata, not a character ownership credential.
    const transportParticipant = input.transportPeerId ? { ...participant, id: input.transportPeerId } : participant;
    const transport = this.createTransport(transportParticipant, input.connectionMode);
    this.sceneTableService.upsertParticipantPresence({
      id: participant.id,
      name: participant.name,
      role: 'player',
      actorIds: participant.actorIds,
      peerId: transport.peerId,
      connected: true
    });
    this.syncService.setTransport(transport);
    this.bindSessionCapabilitiesSync();
    this.patchSession({ status: 'connecting', role: 'player', roomId, message: 'Подключаемся к игре.' });
    try {
      await this.syncService.connectReadOnly(roomId, transportParticipant, (state, event, context) => {
        if (!event.id.startsWith('server-snapshot-')) this.hasDirectGmSnapshot = true;
        this.suppressPlayerStoreForwarding = true;
        try {
          hydratePersistedState(this.preserveUnacknowledgedPlayerCharacter(state));
          const frame = readRoomBard(event.value, state);
          const last = incomingBard.get();
          if (!frame || !last || frame.epoch !== last.epoch || frame.snapshot.revision > last.snapshot.revision)
            incomingBard.set(frame);
          this.capturePlayerForwardingBaseline();
          this.observeGmSnapshotAuthority(context, event.value);
          const expected = this.canonicalCharacterConfirmation;
          if (expected && this.hasCanonicalCharacterRevision(state.characters.entities[expected.actorId], expected)) {
            this.clearCanonicalCharacterConfirmation();
          }
          this.patchSession({
            lastSnapshotAt: nowIso(),
            latestRollAnimationId: freshSnapshotRollId(state.rollLog, event.createdAt),
            ...(this.hasDirectGmSnapshot ? { status: 'connected' as const } : {}),
            message: 'Данные игры получены.'
          });
          this.transfers.reconcile((event.value as { heroOffersV1?: boolean }).heroOffersV1 === true);
          this.recoverPlayerCreation(state);
          this.pendingRoomMedia = readRoomMediaPlan(event.value);
          this.syncPlayerRoomMedia();
        } finally {
          this.suppressPlayerStoreForwarding = false;
        }
      });
      this.assetTransferService.subscribePlayer(transport).forEach((unsubscribe) => this.subscriptions.add(unsubscribe));
      this.subscriptions.add(this.portraitUploadService.subscribe(transport));
      this.subscriptions.add(this.syncService.subscribePlayerCharacterUpdateAcks((message, _event, context) => {
        this.receivePlayerCharacterUpdateAck(message, context);
      }));
      this.subscriptions.add(this.syncService.subscribePlayerRollAcks((message, _event, context) => {
        this.receivePlayerRollAck(message, context);
      }));
      this.capturePlayerForwardingBaseline();
      this.subscriptions.add(this.feedService.feed$.subscribe(() => {
        void this.forwardPlayerFeedEntries();
      }));
      this.subscriptions.add(charactersStore.subscribe(() => {
        // Send all changed fields atomically under one revision, including
        // earlier unacknowledged edits; never split resources from sheet edits.
        void this.forwardPlayerCharacterUpdate();
      }));
      void this.republishPendingPlayerCharacterUpdates();
      await this.syncService.publishSnapshotRequest('join', transport.gmPeerId() ?? undefined);
    } catch (error) {
      this.subscriptions.clear();
      await this.syncService.disconnect().catch(() => undefined);
      this.patchSession({
        connected: false,
        status: 'error',
        role: 'player',
        roomId,
        peerId: null,
        peers: [],
        routes: [],
        routePeers: [],
        message: error instanceof Error ? error.message : 'Не удалось подключиться к игре.'
      });
      throw error;
    }
    this.subscriptions.add(this.syncService.subscribePlayerRequests((request) => {
      const received = this.playerActionRequestService.receiveRemote(request as PlayerActionRequest);
      if (received && received.status !== 'pending') {
        this.patchSession({ lastRequestAt: nowIso(), message: `Заявка ${received.status === 'approved' ? 'принята' : 'отклонена'} мастером.` });
      }
    }));
    this.subscriptions.add(this.syncService.subscribePlayerActivations((message) => {
      this.playerActivationQueueService.receiveRemote(message);
      if (message.type === 'clear') {
        this.patchSession({ lastRequestAt: nowIso(), message: 'Мастер дал активацию.' });
      }
    }));
    this.sessionStore.update((state) => ({
      ...state,
      connected: true,
      status: this.playerTransportStatus(state.lastSnapshotAt),
      role: 'player',
      roomId,
      peerId: transport.peerId,
      peers: state.role === 'player' && state.roomId === roomId ? state.peers : [],
      routes: transport.routeDiagnostics(),
      routePeers: transport.peerDiagnostics(),
      transportMode: transport.sessionMode(),
      directPeers: transport.directPeerIds(),
      lastSnapshotAt: state.role === 'player' && state.roomId === roomId ? state.lastSnapshotAt : null,
      latestRollAnimationId: state.role === 'player' && state.roomId === roomId ? state.latestRollAnimationId : null,
      lastRequestAt: state.role === 'player' && state.roomId === roomId ? state.lastRequestAt : null,
      message: state.lastSnapshotAt ? 'Соединение установлено.' : 'Получаем данные игры.'
    }));
    this.syncPlayerRoomMedia();
    this.recoverPlayerCreation();
    this.startPlayerProductRecoveryPolling();
    this.requestSessionCapabilities();
    // A snapshot can arrive inside connectReadOnly, before the handshake finishes.
    // The initial participant on reload has no actors and must not overwrite that assignment.
    const seat = this.sessionStore.get().lastSnapshotAt && readStoredPlayerSeatId(roomId) === participant.id
      ? this.sceneTableService.sceneTable$.get().participants[participant.id] : undefined;
    const actorId = seat?.role === 'player' && seat.actorIds.find(id => charactersStore.get().entities[id]);
    this.persistActiveSession('player', roomId, input.participantName, participant.id,
      seat ? (actorId ? [actorId] : []) : participant.actorIds, input.connectionMode ?? this.activeConnectionMode());
  }

  private async startRoom(role: P2PSessionRole, roomId: string, start: () => Promise<void>, retry = false): Promise<void> {
    const inFlight = this.startInFlight;
    if (inFlight?.role === role && inFlight.roomId === roomId) {
      await inFlight.promise;
      return;
    }
    if (!retry && this.isActiveRoom(role, roomId)) {
      return;
    }
    if (inFlight) {
      await inFlight.promise.catch(() => undefined);
      if (this.startInFlight !== inFlight) {
        return this.startRoom(role, roomId, start, retry);
      }
      if (!retry && this.isActiveRoom(role, roomId)) {
        return;
      }
    }

    const promise = this.beforeRoomStart ? this.beforeRoomStart().then(start) : start();
    this.startInFlight = { role, roomId, promise };
    try {
      await promise;
    } catch (error) {
      const session = this.sessionStore.get();
      reportOperationalError(error, {
        area: 'network',
        operation: 'start-room',
        tags: {
          role,
          requestedMode: readSessionConnectionMode(),
          resolvedMode: session.transportMode
        },
        details: {
          roomId,
          participantId: session.peerId || undefined
        }
      });
      throw error;
    } finally {
      if (this.startInFlight?.promise === promise) {
        this.startInFlight = null;
      }
    }
  }

  private isActiveRoom(role: P2PSessionRole, roomId: string): boolean {
    const session = this.sessionStore.get();
    return session.role === role && session.roomId === roomId && (session.connected || session.status === 'connecting');
  }

  async stop(options: { forgetSession?: boolean } = {}): Promise<void> {
    this.transfers.reset(options.forgetSession !== false);
    this.foregroundResumeGeneration += 1;
    this.foregroundRefresh = null;
    this.clearCanonicalCharacterConfirmation();
    this.resetSessionCapabilities();
    this.playerRollReceipts.clear();
    this.capabilitiesResponseTimes.clear();
    this.pendingPlayerRollOperationHash = null;
    this.stopGmActivityGuard();
    this.hasDirectGmSnapshot = false;
    incomingBard.set(null);
    const stoppedSession = this.sessionStore.get();
    if (options.forgetSession !== false && stoppedSession.role === 'gm' && stoppedSession.transportMode === 'roomstep') {
      try {
        await this.activeRoomConnection?.closeRoom();
      } catch {
        toastService.show('Не удалось отозвать приглашение на сервере. Старая ссылка может остаться активной.', 'warning');
      }
    }
    const stoppedParticipantId = this.playerActorContext.participantId ?? this.localParticipantId;
    if (options.forgetSession !== false && stoppedSession.role === 'player' && stoppedSession.roomId && stoppedParticipantId) {
      await this.removePersistedPendingPlayerCharacterUpdate(stoppedSession.roomId, stoppedParticipantId);
    }
    window.clearTimeout(this.snapshotTimer);
    this.snapshotTimer = undefined;
    window.clearTimeout(this.playerRollAckTimer);
    this.playerRollAckTimer = undefined;
    this.stopPlayerProductRecoveryPolling();
    this.activeRoomConnection = null;
    this.mediaPreloader.clear();
    this.pendingRoomMedia = null;
    this.assetTransferService.clear(false);
    this.portraitUploadService.clear();
    this.assetDownloads.clear();
    this.publishedPlayerFeedEntrySignatures.clear();
    this.publishingPlayerFeedEntryIds.clear();
    this.playerCharacterFullSignatures.clear();
    this.playerCharacterRevisions.clear();
    this.pendingPlayerCharacterUpdates.clear();
    this.playerCreation.detach();
    this.processedPlayerCharacterCreateIds.clear();
    this.suppressPlayerStoreForwarding = false;
    this.playerActorContext = {};
    this.localParticipantId = null;
    this.subscriptions.clear();
    this.playerPresenceService.clear();
    await this.syncService.disconnect();
    if (options.forgetSession !== false) {
      forgetActiveSession();
    }
    this.sessionStore.set({
      connected: false,
      status: 'disconnected',
      role: null,
      roomId: '',
      peerId: null,
      peers: [],
      lastSnapshotAt: null,
      latestRollAnimationId: null,
      lastRequestAt: null,
      message: 'Сетевая игра остановлена.',
      routes: [],
      routePeers: [],
      transportMode: 'p2p',
      directPeers: [],
      rollPending: false,
      pendingRollIntentId: null,
      extraActionDiceSupported: false,
      extraActionDiceSupportReason: null
    });
  }

  async restoreActiveSession(role: P2PSessionRole, participantName?: string): Promise<boolean> {
    const saved = readActiveSession();
    if (saved?.protocol !== 'roomstep' || saved.role !== role || !saved.roomId) {
      return false;
    }
    const roomId = normalizeSessionRoomId(saved.roomId);
    const session = this.sessionStore.get();
    if (session.connected && session.role === role && session.roomId === roomId) {
      return true;
    }
    const input = {
      roomId,
      participantName: participantName?.trim() || saved.participantName,
      participantId: saved.participantId,
      actorIds: saved.actorIds,
      connectionMode: saved.connectionMode,
      preloadRoomMedia: saved.preloadRoomMedia
    };
    if (role === 'gm') {
      await this.startGmRoom(input);
    } else {
      await this.startPlayerRoom(input);
    }
    this.patchSession({ message: 'Соединение восстановлено.' });
    return true;
  }

  async publishSnapshot(options: { requirePeers?: boolean; targetPeer?: SyncTargetPeer; preserveScheduled?: boolean } = {}): Promise<boolean> {
    if (!options.preserveScheduled) {
      window.clearTimeout(this.snapshotTimer);
      this.snapshotTimer = undefined;
    }
    const session = this.sessionStore.get();
    const publishesWithoutPeers = session.role === 'gm' && (session.transportMode === 'hybrid' || session.transportMode === 'roomstep');
    if (session.role === 'gm' && session.peers.length === 0 && !publishesWithoutPeers) {
      if (options.requirePeers) {
        this.patchSession({ message: 'Некому отправлять обновление: подключенных игроков нет.' });
      }
      return false;
    }
    const snapshot = { ...snapshotPersistedState(), bard: outgoingBard.get(), preloadRoomMedia: session.preloadRoomMedia === true };
    let ok: boolean;
    try {
      ok = await this.syncService.publishSnapshot(snapshot, options.targetPeer);
    } catch (error) {
      this.patchSession({ status: 'error', message: connectionErrorCode(error) === 'board_too_large'
        ? 'Состояние стола слишком большое. Игроки пока видят предыдущее состояние.'
        : 'Не удалось отправить состояние стола. Проверьте диагностику.' });
      return false;
    }
    if (ok) {
      this.patchSession({
        lastSnapshotAt: nowIso(),
        message: session.peers.length > 0 ? 'Данные игры отправлены игрокам.' : 'Состояние стола обновлено.'
      });
    }
    return ok;
  }

  async savePortraitFile(file: File, actorId?: string): Promise<string> {
    if (localPlayerMode) return localPortrait(file);
    const participantId = this.playerActorContext.participantId || this.localParticipantId;
    const actor = actorId ? this.requirePlayerActorContext(actorId)
      : participantId ? { participantId, actorId: '' } : undefined;
    return this.portraitUploadService.save(file, actor ?? undefined);
  }

  async resolveAssetUrl(reference: string, signal?: AbortSignal): Promise<string | null> {
    const id = assetIdFromReference(reference);
    if (!id) return publicAssetUrl(reference);
    const connection = this.activeRoomConnection;
    const worldId = gameStore.get().id;
    const isCurrent = () => !signal?.aborted && connection === this.activeRoomConnection && worldId === gameStore.get().id;
    let retryDelay = 1_000;
    while (isCurrent()) {
      let url = await this.assetService.getObjectUrl(id);
      if (!url && isCurrent()) {
        const downloaded = await this.requestAsset(id, 'portrait').catch(() => false);
        if (downloaded && isCurrent()) url = await this.assetService.getObjectUrl(id);
      }
      if (!isCurrent()) {
        if (url) URL.revokeObjectURL(url);
        return null;
      }
      if (url) return url;
      const session = this.sessionStore.get();
      if (!signal || signal.aborted || !session.connected || session.role !== 'player'
        || (session.transportMode !== 'roomstep' && (session.transportMode !== 'hybrid' || !this.supabaseAssetService))
        || !this.sceneTableService.sceneTable$.get().assets[id]) return null;
      // A reconnect can interrupt the initial file transfer. Retry only while
      // the view is mounted, backing off to one attempt every 30 seconds.
      await new Promise<void>((resolve) => {
        const finish = () => {
          window.clearTimeout(timer);
          signal.removeEventListener('abort', finish);
          resolve();
        };
        const timer = window.setTimeout(finish, retryDelay);
        signal.addEventListener('abort', finish, { once: true });
      });
      retryDelay = Math.min(retryDelay * 2, 30_000);
    }
    return null;
  }

  private syncPlayerRoomMedia(): void {
    const session = this.sessionStore.get();
    if (session.role === 'player' && session.connected && session.transportMode === 'roomstep') {
      this.mediaPreloader.setPlan(session.roomId + '/' + gameStore.get().id, this.pendingRoomMedia,
        Object.keys(this.sceneTableService.sceneTable$.get().assets));
    }
  }

  async requestAsset(assetId: string, reason: AssetRequestReason = 'scene-background', expected?: RoomMediaAsset): Promise<boolean> {
    // Roomstep already deduplicates pending requests while promoting a warm-up
    // to live streaming; the outer promise cache would hide that promotion.
    if (this.sessionStore.get().transportMode === 'roomstep') {
      return this.assetTransferService.request(assetId, reason, expected);
    }
    const existing = this.assetDownloads.get(assetId);
    if (existing) return existing;
    const download = this.downloadAsset(assetId, reason, expected);
    this.assetDownloads.set(assetId, download);
    try { return await download; }
    finally { if (this.assetDownloads.get(assetId) === download) this.assetDownloads.delete(assetId); }
  }

  private async downloadAsset(assetId: string, reason: AssetRequestReason, expected?: RoomMediaAsset): Promise<boolean> {
    const blob = await this.assetService.getBlob(assetId);
    if (expected ? roomMediaBlobMatches(blob, expected) : blob) return true;
    const connection = this.activeRoomConnection;
    const session = this.sessionStore.get();
    if (session.transportMode === 'hybrid') {
      const asset = this.sceneTableService.sceneTable$.get().assets[assetId];
      if (session.role === 'player' && asset && this.supabaseAssetService) {
        const blob = await this.supabaseAssetService.download(session.roomId, gameStore.get().id, assetId);
        if (connection !== this.activeRoomConnection) return false;
        if (blob) {
          await this.assetService.putAssetBlob(asset, blob, { updateSceneTable: false });
          return connection === this.activeRoomConnection;
        }
      }
    }
    return await this.assetTransferService.request(assetId, reason, expected);
  }

  async submitPlayerRequest(input: SubmitPlayerActionRequestInput): Promise<PlayerActionRequest> {
    const request = this.playerActionRequestService.submit(input);
    await this.syncService.publishPlayerRequest(request);
    this.patchSession({ lastRequestAt: nowIso(), message: 'Заявка отправлена мастеру.' });
    return request;
  }

  async sendChatMessage(authorName: string, body: string): Promise<void> {
    const session = this.sessionStore.get();
    this.feedService.addMessage(authorName, body);
    if (session.role !== 'player' || !session.connected) {
      return;
    }
    void this.forwardPlayerFeedEntries();
  }

  async publishPlayerTokenMove(move: PlayerTokenMoveMessage): Promise<boolean> {
    const session = this.sessionStore.get();
    if (session.role !== 'player' || !session.connected || session.status !== 'connected') {
      return false;
    }
    try {
      await this.syncService.publishPlayerTokenMove(move);
      this.patchSession({ lastRequestAt: nowIso(), message: 'Движение токена отправлено мастеру.' });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось отправить движение токена.';
      this.patchSession({ status: 'error', message });
      return false;
    }
  }

  async updateRestParticipantChoices(restEntryId: string, actorId: string, choices: string[]): Promise<boolean> {
    const session = this.sessionStore.get();
    if (session.role === 'player' && session.connected) {
      const context = this.requirePlayerActorContext(actorId);
      if (!context) {
        this.patchSession({ status: 'degraded', message: 'Выбор отдыха отклонен: персонаж не назначен этому игроку.' });
        return false;
      }
      try {
        await this.syncService.publishPlayerRestChoice({ participantId: context.participantId, restEntryId, actorId, choices });
        this.patchSession({ lastRequestAt: nowIso(), message: 'Выбор отдыха отправлен мастеру.' });
        return true;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Не удалось отправить выбор отдыха.';
        this.patchSession({ status: 'degraded', message });
        return false;
      }
    }
    const updated = this.feedService.updateRestParticipantChoices(restEntryId, actorId, choices);
    if (!updated) {
      return false;
    }
    if (session.role === 'gm') {
      if (session.connected) {
        void this.publishSnapshot();
      }
      return true;
    }
    if (session.role !== 'player' || !session.connected) return true;
    return true;
  }

  supportsExtraActionDice(): boolean {
    const session = this.sessionStore.get();
    if (session.role !== 'player') return true;
    return session.connected && session.extraActionDiceSupported === true
      && this.gmSnapshotAuthority?.logicalPeerId === this.activeRoomConnection?.gmPeerId();
  }

  extraActionDiceSupportError(): string | null {
    return this.sessionStore.get().extraActionDiceSupportReason ?? null;
  }

  private resetSessionCapabilities(): void {
    this.capabilitiesGeneration += 1;
    this.capabilitiesRequest = null;
    this.gmSnapshotAuthority = null;
    this.patchSession({ extraActionDiceSupported: false, extraActionDiceSupportReason: null });
  }

  private observeGmSnapshotAuthority(context?: SyncEventContext, snapshot?: unknown): void {
    const gmPeerId = this.activeRoomConnection?.gmPeerId();
    if (!gmPeerId || context?.sourcePeerId !== gmPeerId || !context.verifiedSourcePeerId) return;
    const features = readSessionFeatures(snapshot);
    if (features?.gmPeerId === gmPeerId) {
      // The room trusts its GM snapshot. No second player event or stronger
      // person identity is needed to advertise how that GM parses a roll.
      this.resetSessionCapabilities();
      this.gmSnapshotAuthority = { logicalPeerId: gmPeerId, verifiedPeerId: context.verifiedSourcePeerId };
      this.patchSession({ extraActionDiceSupported: true, extraActionDiceSupportReason: null });
      return;
    }
    if (this.sessionStore.get().transportMode === 'hybrid' || context.verifiedSourcePeerId.startsWith('hybrid:')
      || context.verifiedSourcePeerId.startsWith('supabase:') || context.verifiedSourcePeerId === context.sourcePeerId) {
      this.resetSessionCapabilities();
      this.patchSession({ extraActionDiceSupportReason: 'Версия мастера не объявила поддержку дополнительных костей проверки. Обновите сессию мастера или используйте явный ручной бросок.' });
      return;
    }
    if (this.gmSnapshotAuthority?.logicalPeerId === gmPeerId && this.gmSnapshotAuthority.verifiedPeerId === context.verifiedSourcePeerId) return;
    this.resetSessionCapabilities();
    this.gmSnapshotAuthority = { logicalPeerId: gmPeerId, verifiedPeerId: context.verifiedSourcePeerId };
    this.capabilitiesRequest = { requestId: createId('capabilities'), generation: this.capabilitiesGeneration, attempts: 0, answered: false };
    this.requestSessionCapabilities();
  }

  private requestSessionCapabilities(): void {
    const request = this.capabilitiesRequest;
    const session = this.sessionStore.get();
    if (!request || request.generation !== this.capabilitiesGeneration || request.answered || request.attempts >= 3
      || session.role !== 'player' || !session.connected || !this.gmSnapshotAuthority
      || this.activeRoomConnection?.gmPeerId() !== this.gmSnapshotAuthority.logicalPeerId
      || (request.lastAttemptAt !== undefined && Date.now() - request.lastAttemptAt < PRODUCT_SYNC_RECOVERY_POLL_MS)) return;
    request.attempts += 1;
    request.lastAttemptAt = Date.now();
    void this.syncService.publishSessionCapabilities({ type: 'request', requestId: request.requestId }, this.gmSnapshotAuthority.logicalPeerId).catch(() => undefined);
  }

  private bindSessionCapabilitiesSync(): void {
    this.subscriptions.add(this.transfers.bind());
    this.subscriptions.add(this.syncService.subscribeSessionCapabilities((message, _event, context) => {
      this.receiveSessionCapabilities(message, context);
    }));
  }

  private receiveSessionCapabilities(message: SessionCapabilitiesMessage, context?: SyncEventContext): void {
    if (typeof message.requestId !== 'string' || message.requestId.length === 0 || message.requestId.length > 128) return;
    const session = this.sessionStore.get();
    if (message.type === 'request') {
      if (session.role !== 'gm' || !context?.sourcePeerId || !context.verifiedSourcePeerId
        || !this.activeRoomConnection?.peers().includes(context.sourcePeerId)) return;
      const now = Date.now();
      const previousResponse = this.capabilitiesResponseTimes.get(context.verifiedSourcePeerId);
      if (previousResponse !== undefined && now - previousResponse < AUTO_SNAPSHOT_DELAY_MS) return;
      this.capabilitiesResponseTimes.set(context.verifiedSourcePeerId, now);
      while (this.capabilitiesResponseTimes.size > 256) this.capabilitiesResponseTimes.delete(this.capabilitiesResponseTimes.keys().next().value!);
      void this.syncService.publishSessionCapabilities({ type: 'response', requestId: message.requestId, extraActionDiceV1: true }, context.sourcePeerId).catch(() => undefined);
      return;
    }
    const request = this.capabilitiesRequest;
    const authority = this.gmSnapshotAuthority;
    if (message.type !== 'response' || typeof message.extraActionDiceV1 !== 'boolean' || session.role !== 'player'
      || !request || request.answered || request.generation !== this.capabilitiesGeneration || request.requestId !== message.requestId
      || !authority || authority.logicalPeerId !== this.activeRoomConnection?.gmPeerId()
      || context?.sourcePeerId !== authority.logicalPeerId || context.verifiedSourcePeerId !== authority.verifiedPeerId) return;
    request.answered = true;
    this.patchSession({ extraActionDiceSupported: message.extraActionDiceV1, extraActionDiceSupportReason: null });
  }

  private receivePlayerRollAck(message: PlayerRollAckMessage, context?: SyncEventContext): void {
    if (this.sessionStore.get().pendingRollIntentId !== message.intentId) return;
    const gmPeerId = this.activeRoomConnection?.gmPeerId();
    if (context && (!gmPeerId || context.sourcePeerId !== gmPeerId)) return;
    if (context && this.gmSnapshotAuthority && context.verifiedSourcePeerId !== this.gmSnapshotAuthority.verifiedPeerId) return;
    if (message.operationHash !== undefined && message.operationHash !== this.pendingPlayerRollOperationHash) return;
    this.clearPendingPlayerRoll();
    this.patchSession({ lastRequestAt: nowIso(), ...(message.accepted ? {} : { message: message.reason || 'Мастер отклонил бросок.' }) });
  }

  async submitPlayerRollIntent(input: { actorId: string; actorName?: string; publication?: PlayerRollIntentMessage['publication']; intent: PlayerRollIntent; resourcePatch?: PlayerCharacterResourcePatch; teamworkEntryId?: string }): Promise<boolean> {
    const session = this.sessionStore.get();
    if (session.role !== 'player' || !session.connected || session.status !== 'connected') {
      return false;
    }
    if (session.rollPending) return false;
    if (input.intent.type === 'duality' && !isValidExtraDice(input.intent.extraDice)) {
      this.patchSession({ message: 'Бросок не отправлен: дополнительные кости заданы некорректно.' });
      return false;
    }
    if (input.intent.type === 'duality' && (input.intent.extraDice?.length ?? 0) > 0 && !this.supportsExtraActionDice()) {
      this.patchSession({ message: this.extraActionDiceSupportError() || 'Мастер не подтвердил поддержку дополнительных костей. Обновите или подтвердите подключение мастера.' });
      return false;
    }
    const context = this.requirePlayerActorContext(input.actorId);
    if (!context) {
      this.patchSession({ status: 'degraded', message: 'Бросок не отправлен: персонаж не назначен этому игроку.' });
      return false;
    }
    try {
      const intentId = createId('roll-intent');
      this.patchSession({ rollPending: true, pendingRollIntentId: intentId });
      window.clearTimeout(this.playerRollAckTimer);
      this.playerRollAckTimer = window.setTimeout(() => {
        if (this.sessionStore.get().pendingRollIntentId === intentId) this.clearPendingPlayerRoll();
      }, PLAYER_ROLL_ACK_TIMEOUT_MS);
      const message: PlayerRollIntentMessage = {
        type: 'playerRollIntent',
        intentId,
        participantId: context.participantId,
        actorId: input.actorId,
        actorName: input.actorName?.trim() || context.actorName || undefined,
        publication: input.publication,
        createdAt: nowIso(),
        intent: input.intent,
        resourcePatch: input.resourcePatch,
        teamworkEntryId: input.teamworkEntryId
      };
      this.pendingPlayerRollOperationHash = playerRollIntentOperationHash(message);
      await this.syncService.publishPlayerRollIntent(message);
      this.patchSession({ lastRequestAt: nowIso(), message: 'Бросок отправлен мастеру.' });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось отправить бросок мастеру.';
      this.clearPendingPlayerRoll();
      this.patchSession({ status: 'degraded', message });
      return false;
    }
  }

  async submitPlayerDecision(input: { actorId: string; actorName?: string; decision: PlayerDecision }): Promise<boolean> {
    const session = this.sessionStore.get();
    if (session.role !== 'player' || !session.connected) {
      return false;
    }
    const context = this.requirePlayerActorContext(input.actorId);
    if (!context) {
      this.patchSession({ status: 'degraded', message: 'Выбор не отправлен: персонаж не назначен этому игроку.' });
      return false;
    }
    try {
      await this.syncService.publishPlayerDecision({
        type: 'playerDecision',
        decisionId: createId('decision'),
        participantId: context.participantId,
        actorId: input.actorId,
        actorName: input.actorName?.trim() || context.actorName || undefined,
        createdAt: nowIso(),
        decision: input.decision
      });
      this.patchSession({ lastRequestAt: nowIso(), message: 'Выбор отправлен мастеру.' });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось отправить выбор мастеру.';
      this.patchSession({ status: 'degraded', message });
      return false;
    }
  }

  private creationScope() {
    const { role, roomId, lastSnapshotAt } = this.sessionStore.get();
    const participantId = this.playerActorContext.participantId;
    if (role !== 'player' || !roomId || !lastSnapshotAt || !participantId
      || readStoredPlayerSeatId(roomId) !== participantId) return null;
    return { roomId, participantId, gameId: gameStore.get().id };
  }

  queuePlayerHero(key: string, form: string, draft: Partial<Character>) {
    const scope = this.creationScope();
    if (!scope || key !== creationDraftKey(scope)) return false;
    const seat = this.sceneTableService.sceneTable$.get().participants[scope.participantId];
    if (seat?.role !== 'player' || seat.actorIds.length) return false;
    if (!this.playerCreation.enqueue(scope, form, draft, seat.name)) return false;
    this.recoverPlayerCreation();
    return true;
  }

  stopPlayerHeroRetries(requestId: string) {
    const scope = this.creationScope();
    const pending = this.playerCreation$.get();
    if (scope && pending?.requestId === requestId && pending.key === creationDraftKey(scope)
      && this.playerCreation.stopRetrying(pending)) return true;
    this.recoverPlayerCreation();
    toastService.show('Не удалось остановить отправку. Проверьте состояние героя.', 'error');
    return false;
  }

  private recoverPlayerCreation(snapshot?: PersistedState) {
    if (!snapshot) this.transfers.reconcile();
    const scope = this.creationScope();
    if (!scope) return;
    const table = snapshot?.sceneTable ?? this.sceneTableService.sceneTable$.get();
    const before = this.playerCreation$.get();
    try {
      const message = this.playerCreation.reconcile(scope, table.participants[scope.participantId],
        (snapshot?.characters ?? charactersStore.get()).entities, !!snapshot, this.sessionStore.get().connected);
      if (!before?.paused && this.playerCreation$.get()?.paused)
        toastService.show('Отправка приостановлена. Черновик сохранён.', 'warning');
      if (message) void this.submitPlayerCharacterCreate(message);
    } catch {
      if (before) this.patchSession({ message: 'Не удалось прочитать запрос создания героя.' });
    }
  }

  // A successful dispatch is not a receipt. Only recoverPlayerCreation sees the GM snapshot.
  async submitPlayerCharacterCreate(input: PlayerCharacterCreateMessage | { draft: Partial<Character>; participantName?: string }): Promise<boolean> {
    const session = this.sessionStore.get();
    if (session.role !== 'player' || !session.connected) {
      return false;
    }
    const participantId = this.playerActorContext.participantId?.trim();
    if (!participantId) {
      this.patchSession({ status: 'degraded', message: 'Персонаж не отправлен: место игрока не определено.' });
      return false;
    }
    try {
      if ('type' in input && (input.participantId !== participantId || input.roomId !== session.roomId
        || input.gameId !== gameStore.get().id)) return false;
      await this.syncService.publishPlayerCharacterCreate('type' in input ? input : {
        type: 'playerCharacterCreate',
        requestId: createId('character-create'),
        participantId,
        participantName: input.participantName?.trim() || this.playerActorContext.actorName?.trim() || undefined,
        draft: input.draft,
        createdAt: nowIso()
      });
      this.patchSession({ lastRequestAt: nowIso(), message: 'Персонаж отправлен мастеру.' });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось отправить персонажа мастеру.';
      this.patchSession({ status: 'degraded', message });
      return false;
    }
  }

  async raiseHand(input: PlayerActivationInput): Promise<boolean> {
    const session = this.session$.get();
    if (session.role !== 'player' || !session.connected) {
      this.patchSession({ message: 'Подключитесь к комнате, чтобы поднять руку.' });
      return false;
    }
    try {
      const message = this.playerActivationQueueService.raise(input);
      await this.syncService.publishPlayerActivation(message);
      this.patchSession({ lastRequestAt: nowIso(), message: 'Рука поднята.' });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось поднять руку.';
      this.patchSession({ status: 'error', message });
      return false;
    }
  }

  async lowerHand(input: Pick<PlayerActivationInput, 'requesterId' | 'actorId'>): Promise<boolean> {
    const session = this.session$.get();
    if (session.role !== 'player' || !session.connected) {
      this.playerActivationQueueService.lower(input);
      return false;
    }
    try {
      const message = this.playerActivationQueueService.lower(input);
      await this.syncService.publishPlayerActivation(message);
      this.patchSession({ lastRequestAt: nowIso(), message: 'Рука опущена.' });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось опустить руку.';
      this.patchSession({ status: 'error', message });
      return false;
    }
  }

  async clearRaisedHand(item: Pick<PlayerActivationQueueItem, 'requesterId' | 'actorId'>): Promise<boolean> {
    const session = this.session$.get();
    if (session.role !== 'gm' || !session.connected) {
      return false;
    }
    try {
      const message = this.playerActivationQueueService.clear(item);
      await this.syncService.publishPlayerActivation(message);
      this.patchSession({ lastRequestAt: nowIso(), message: 'Активация передана игроку.' });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось обновить очередь активаций.';
      this.patchSession({ status: 'error', message });
      return false;
    }
  }

  async publishPresence(input: Omit<PlayerPresence, 'peerId' | 'updatedAt'>): Promise<boolean> {
    const session = this.session$.get();
    if (session.role !== 'player' || !session.connected || !session.peerId) {
      return false;
    }
    try {
      const presence: PlayerPresence = {
        ...input,
        peerId: session.peerId,
        connected: true,
        updatedAt: nowIso()
      };
      this.playerPresenceService.upsert(presence);
      this.upsertParticipantFromPlayerPresence(presence);
      await this.syncService.publishPlayerPresence(presence);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось отправить статус игрока.';
      this.patchSession({ status: 'degraded', message });
      return false;
    }
  }

  private capturePlayerForwardingBaseline(): void {
    for (const entry of this.feedService.feed$.get()) {
      this.publishedPlayerFeedEntrySignatures.set(entry.id, playerFeedEntrySignature(entry));
    }
    for (const character of Object.values(charactersStore.get().entities)) {
      this.playerCharacterFullSignatures.set(character.id, playerCharacterFullSignature(character));
      if (character.playerSyncRevision?.revision) {
        this.playerCharacterRevisions.set(
          character.id,
          Math.max(this.playerCharacterRevisions.get(character.id) ?? 0, character.playerSyncRevision.revision)
        );
      }
    }
  }

  private preserveUnacknowledgedPlayerCharacter(state: PersistedState): PersistedState {
    const actorId = this.playerActorContext.actorId;
    if (!actorId) return state;
    const latestPublishedRevision = this.playerCharacterRevisions.get(actorId);
    if (!latestPublishedRevision) return state;
    const incoming = state.characters.entities[actorId];
    const pending = this.pendingPlayerCharacterUpdates.get(actorId)?.message;
    if (!pending) return state;
    const local = pending?.patch && incoming
      ? applyCharacterPatch(incoming, pending.patch)
      : pending?.character ?? charactersStore.get().entities[actorId];
    if (!incoming || !local) return state;
    const incomingRevision = incoming.playerSyncRevision;
    if (incomingRevision && incomingRevision.participantId === this.playerActorContext.participantId && incomingRevision.revision >= latestPublishedRevision) return state;
    return {
      ...state,
      characters: {
        ...state.characters,
        entities: { ...state.characters.entities, [actorId]: local }
      }
    };
  }

  private async restorePendingPlayerCharacterUpdates(roomId: string, participantId: string, actorIds?: string[]): Promise<void> {
    for (const pending of await this.readPersistedPendingPlayerCharacterUpdates()) {
      const sameSeat = actorIds
        ? actorIds.includes(pending.message.actorId)
        : pending.message.participantId === participantId;
      if (pending.roomId !== roomId || !sameSeat) continue;
      const message = { ...pending.message, participantId };
      this.pendingPlayerCharacterUpdates.set(message.actorId, { message, rollback: pending.rollback });
      this.recordCharacterDelivery(message, 'pending', 'Восстановлено неподтверждённое изменение персонажа.');
      this.playerCharacterRevisions.set(message.actorId, Math.max(
        this.playerCharacterRevisions.get(message.actorId) ?? 0,
        message.revision
      ));
      await this.persistPendingPlayerCharacterUpdate(roomId, message, pending.rollback);
    }
  }

  private persistPendingPlayerCharacterUpdate(roomId: string, message: PlayerCharacterUpdateMessage, rollback?: CharacterPatch): Promise<void> {
    return this.mutatePersistedPendingPlayerCharacterUpdates((current) => [
      ...current.filter((pending) => !(pending.roomId === roomId && pending.message.actorId === message.actorId)),
      { roomId, message, rollback }
    ]);
  }

  private removePersistedPendingPlayerCharacterUpdate(roomId: string, participantId: string, actorId?: string): Promise<void> {
    return this.mutatePersistedPendingPlayerCharacterUpdates((current) => current.filter((pending) => !(
      pending.roomId === roomId && pending.message.participantId === participantId && (!actorId || pending.message.actorId === actorId)
    )));
  }

  private async readPersistedPendingPlayerCharacterUpdates(): Promise<PersistedPendingPlayerCharacterUpdate[]> {
    await this.playerCharacterOutboxQueue.catch(() => undefined);
    return this.readPersistedPendingPlayerCharacterUpdatesDirect();
  }

  private async readPersistedPendingPlayerCharacterUpdatesDirect(): Promise<PersistedPendingPlayerCharacterUpdate[]> {
    if (!this.playerCharacterOutboxStore) return readLegacyPersistedPendingPlayerCharacterUpdates();
    try {
      const stored = normalizePersistedPendingPlayerCharacterUpdates(
        await this.playerCharacterOutboxStore.get(P2P_CHARACTER_OUTBOX_STORAGE.key)
      );
      if (stored.length > 0) return stored;
      const legacy = readLegacyPersistedPendingPlayerCharacterUpdates();
      if (legacy.length > 0) {
        await this.playerCharacterOutboxStore.put(P2P_CHARACTER_OUTBOX_STORAGE.key, legacy);
        clearLegacyPersistedPendingPlayerCharacterUpdates();
      }
      return legacy;
    } catch {
      return readLegacyPersistedPendingPlayerCharacterUpdates();
    }
  }

  private mutatePersistedPendingPlayerCharacterUpdates(
    mutation: (current: PersistedPendingPlayerCharacterUpdate[]) => PersistedPendingPlayerCharacterUpdate[]
  ): Promise<void> {
    const run = async () => {
      const next = mutation(await this.readPersistedPendingPlayerCharacterUpdatesDirect()).slice(-20);
      if (!this.playerCharacterOutboxStore) {
        writeLegacyPersistedPendingPlayerCharacterUpdates(next);
        return;
      }
      try {
        if (next.length > 0) await this.playerCharacterOutboxStore.put(P2P_CHARACTER_OUTBOX_STORAGE.key, next);
        else await this.playerCharacterOutboxStore.delete(P2P_CHARACTER_OUTBOX_STORAGE.key);
        clearLegacyPersistedPendingPlayerCharacterUpdates();
      } catch {
        writeLegacyPersistedPendingPlayerCharacterUpdates(next);
      }
    };
    const queued = this.playerCharacterOutboxQueue.then(run, run);
    this.playerCharacterOutboxQueue = queued.catch(() => undefined);
    return queued;
  }

  private async forwardPlayerCharacterUpdate(): Promise<void> {
    if (this.suppressPlayerStoreForwarding) return;
    const session = this.session$.get();
    if (session.role !== 'player' || !session.connected) return;
    const context = this.requirePlayerActorContext();
    if (!context) return;
    const character = charactersStore.get().entities[context.actorId];
    if (!character) return;
    const signature = playerCharacterFullSignature(character);
    const previousSignature = this.playerCharacterFullSignatures.get(character.id);
    if (previousSignature === signature) return;
    const previousPending = this.pendingPlayerCharacterUpdates.get(character.id);
    const pending = previousPending?.message;
    const before = previousSignature ? JSON.parse(previousSignature) as Partial<Character> : {};
    const patch = createCharacterPatch(before, character, pending?.patch);
    const previousRevision = this.playerCharacterRevisions.get(character.id) ?? character.playerSyncRevision?.revision ?? 0;
    const revision = previousRevision + 1;
    // Reserve this version before awaiting transport so rapid store emissions do
    // not enqueue duplicate updates. A later local mutation gets a new
    // signature and is still published immediately.
    this.playerCharacterFullSignatures.set(character.id, signature);
    this.playerCharacterRevisions.set(character.id, revision);
    const message: PlayerCharacterUpdateMessage = {
      type: 'playerCharacterUpdate',
      participantId: context.participantId,
      actorId: character.id,
      actorName: context.actorName ?? (character.playerName || character.name),
      // Legacy persisted full updates remain full until acknowledged.
      ...(pending?.character ? { character } : { patch }),
      revision,
      updatedAt: nowIso()
    };
    const rollback = createCharacterRollbackPatch(before, patch, previousPending?.rollback);
    this.pendingPlayerCharacterUpdates.set(character.id, { message, rollback, lastAttemptAt: Date.now() });
    this.recordCharacterDelivery(message, 'pending', 'Изменения ожидают подтверждения мастера.');
    await this.persistPendingPlayerCharacterUpdate(session.roomId, message, rollback);
    try {
      await this.publishPendingPlayerCharacterUpdate(message);
    } catch (error) {
      // Keep all unacknowledged fields pending. A route switch or GM reconnect
      // republishes the same revision until the authority acknowledges it.
      this.patchSession({ status: 'degraded', message: error instanceof Error ? error.message : 'Не удалось отправить изменения персонажа мастеру.' });
    }
  }

  private async publishPendingPlayerCharacterUpdate(message: PlayerCharacterUpdateMessage): Promise<void> {
    const pending = this.pendingPlayerCharacterUpdates.get(message.actorId);
    if (pending?.message.revision === message.revision) pending.lastAttemptAt = Date.now();
    const gmPeerId = this.activeRoomConnection?.gmPeerId();
    if (!gmPeerId) {
      throw new Error('Мастер пока не подключен. Изменения персонажа остаются в очереди.');
    }
    await this.syncService.publishPlayerCharacterUpdate(message, gmPeerId);
    this.patchSession({ lastRequestAt: nowIso(), message: 'Изменения персонажа отправлены мастеру. Ждем подтверждение.' });
  }

  private async republishPendingPlayerCharacterUpdates(onlyStale = false): Promise<void> {
    const actorId = this.playerActorContext.actorId;
    const pending = actorId
      ? Array.from(this.pendingPlayerCharacterUpdates.values()).filter((update) => update.message.actorId === actorId)
      : [];
    for (const update of pending) {
      if (onlyStale && update.lastAttemptAt !== undefined && Date.now() - update.lastAttemptAt < PRODUCT_SYNC_RECOVERY_POLL_MS) continue;
      try {
        await this.publishPendingPlayerCharacterUpdate(update.message);
      } catch (error) {
        this.patchSession({ status: 'degraded', message: error instanceof Error ? error.message : 'Не удалось повторно отправить изменения персонажа мастеру.' });
      }
    }
  }

  private receivePlayerCharacterUpdateAck(message: PlayerCharacterUpdateAckMessage, context?: SyncEventContext): void {
    const actorContext = this.requirePlayerActorContext(message.actorId);
    if (!actorContext || actorContext.participantId !== message.participantId) return;
    const gmPeerId = this.activeRoomConnection?.gmPeerId();
    if (context && (!gmPeerId || (context.sourcePeerId !== gmPeerId && context.verifiedSourcePeerId !== gmPeerId))) return;
    const pending = this.pendingPlayerCharacterUpdates.get(message.actorId);
    if (!pending || pending.message.revision !== message.revision) return;
    if (message.operationHash !== undefined && message.operationHash !== playerCharacterUpdateOperationHash(pending.message)) return;
    this.pendingPlayerCharacterUpdates.delete(message.actorId);
    void this.removePersistedPendingPlayerCharacterUpdate(this.session$.get().roomId, message.participantId, message.actorId);
    if (message.accepted === false) {
      const current = charactersStore.get().entities[message.actorId];
      if (current && pending.rollback && pending.message.patch) {
        this.suppressPlayerStoreForwarding = true;
        try {
          const restored = rollbackRejectedCharacterPatch(current, pending.message.patch, pending.rollback);
          charactersStore.update((state) => ({ ...state, entities: { ...state.entities, [message.actorId]: restored } }));
          this.playerCharacterFullSignatures.set(message.actorId, playerCharacterFullSignature(restored));
        } finally {
          this.suppressPlayerStoreForwarding = false;
        }
      }
      const reason = message.reason || 'Мастер отклонил изменения персонажа.';
      this.recordCharacterDelivery(message, 'failed', reason);
      this.patchSession({ lastRequestAt: message.acknowledgedAt, message: reason });
      void this.requestSnapshotFromGm('manual');
      return;
    }
    this.expectCanonicalCharacterConfirmation(message);
    this.recordCharacterDelivery(message, 'confirmed', 'Изменения подтверждены мастером.');
    this.patchSession({ lastRequestAt: message.acknowledgedAt, message: 'Изменения персонажа подтверждены мастером.' });
  }

  private hasCanonicalCharacterRevision(character: Character | undefined, expected: Pick<CanonicalCharacterConfirmation, 'participantId' | 'revision'>): boolean {
    return character?.playerSyncRevision?.participantId === expected.participantId
      && character.playerSyncRevision.revision >= expected.revision;
  }

  private clearCanonicalCharacterConfirmation(): void {
    this.canonicalCharacterConfirmationGeneration += 1;
    if (typeof window !== 'undefined') window.clearTimeout(this.canonicalCharacterConfirmationTimer);
    this.canonicalCharacterConfirmationTimer = undefined;
    this.canonicalCharacterConfirmation = null;
  }

  private expectCanonicalCharacterConfirmation(message: PlayerCharacterUpdateAckMessage): void {
    // Called only for the matching current accepted ACK, never stale ACKs.
    this.clearCanonicalCharacterConfirmation();
    if (this.hasCanonicalCharacterRevision(charactersStore.get().entities[message.actorId], message)) return;
    const expected: CanonicalCharacterConfirmation = {
      actorId: message.actorId, participantId: message.participantId,
      revision: message.revision, generation: this.canonicalCharacterConfirmationGeneration,
      graceUntil: Date.now() + AUTO_SNAPSHOT_DELAY_MS, attempts: 0
    };
    this.canonicalCharacterConfirmation = expected;
    this.canonicalCharacterConfirmationTimer = window.setTimeout(() => {
      if (this.canonicalCharacterConfirmation !== expected || expected.generation !== this.canonicalCharacterConfirmationGeneration) return;
      this.canonicalCharacterConfirmationTimer = undefined;
      this.recoverCanonicalCharacterConfirmation();
    }, AUTO_SNAPSHOT_DELAY_MS);
  }

  private recoverCanonicalCharacterConfirmation(): void {
    const expected = this.canonicalCharacterConfirmation;
    if (!expected || expected.generation !== this.canonicalCharacterConfirmationGeneration) return;
    if (this.playerActorContext.actorId !== expected.actorId || this.playerActorContext.participantId !== expected.participantId) {
      this.clearCanonicalCharacterConfirmation();
      return;
    }
    if (this.hasCanonicalCharacterRevision(charactersStore.get().entities[expected.actorId], expected)) {
      this.clearCanonicalCharacterConfirmation();
      return;
    }
    const session = this.sessionStore.get();
    const now = Date.now();
    if (session.role !== 'player' || !session.connected || now < expected.graceUntil
      || expected.attempts >= CANONICAL_CHARACTER_RECOVERY_MAX_ATTEMPTS
      || (expected.lastAttemptAt !== undefined && now - expected.lastAttemptAt < PRODUCT_SYNC_RECOVERY_POLL_MS)) return;
    expected.attempts += 1;
    expected.lastAttemptAt = now;
    // ACK acceptance is final. Recovery failures must not set degraded, since
    // the separate degraded-session polling would bypass this bounded budget.
    void this.syncService.publishSnapshotRequest('manual', this.activeRoomConnection?.gmPeerId() ?? undefined).catch(() => {
      if (this.canonicalCharacterConfirmation === expected && expected.generation === this.canonicalCharacterConfirmationGeneration) {
        this.patchSession({ message: 'Изменения подтверждены, но актуальное состояние персонажа пока не получено.' });
      }
    });
  }

  private recordCharacterDelivery(message: Pick<PlayerCharacterUpdateMessage, 'actorId' | 'participantId' | 'revision'>, state: CharacterSyncDelivery['state'], detail: string): void {
    const delivery: CharacterSyncDelivery = { actorId: message.actorId, participantId: message.participantId, revision: message.revision, state, at: nowIso(), message: detail };
    const current = this.sessionStore.get();
    const previous = current.characterSync?.[message.actorId];
    if (previous?.participantId === message.participantId && (previous.revision > message.revision
      || (previous.revision === message.revision && previous.state === state))) return;
    this.patchSession({
      characterSync: { ...current.characterSync, [message.actorId]: delivery },
      characterSyncEvents: [delivery, ...(current.characterSyncEvents ?? [])].slice(0, 50)
    });
  }

  private async forwardPlayerFeedEntries(): Promise<void> {
    if (this.suppressPlayerStoreForwarding) {
      return;
    }
    const session = this.session$.get();
    if (session.role !== 'player' || !session.connected) {
      return;
    }
    const entries = [...this.feedService.feed$.get()].reverse();
    for (const entry of entries) {
      if (entry.type !== 'message') {
        this.publishedPlayerFeedEntrySignatures.set(entry.id, playerFeedEntrySignature(entry));
        continue;
      }
      if (this.publishedPlayerFeedEntrySignatures.get(entry.id) === playerFeedEntrySignature(entry) || this.publishingPlayerFeedEntryIds.has(entry.id)) {
        continue;
      }
      await this.publishPlayerFeedEntry(entry);
    }
  }

  private acceptPlayerChatMessage(entry: FeedEntry, peerContext?: RemotePeerContext): boolean {
    if (entry.type !== 'message' || !this.isCurrentRoomPlayerSource(peerContext)
      || typeof entry.id !== 'string' || !entry.id || entry.id.length > 200
      || typeof entry.body !== 'string' || !entry.body.trim()) return false;
    // The client ID reconciles the optimistic local message, but never grants
    // permission to replace any existing GM or another player's feed event.
    if (this.feedService.feed$.get().some(item => item.id === entry.id)) return false;
    const seats = Object.values(this.sceneTableService.sceneTable$.get().participants)
      .filter(seat => seat.role === 'player' && seat.peerId === peerContext!.logicalPeerId);
    const seat = seats.find(item => item.id === entry.participantId) ?? seats[0];
    const heroes = (seat?.actorIds ?? []).map(id => charactersStore.get().entities[id]).filter(Boolean);
    const actor = heroes.find(hero => hero.name === entry.authorName) ?? heroes[0];
    const authorName = actor?.name || seat?.name || 'Игрок';
    this.feedService.append({
      id: entry.id, type: 'message', createdAt: nowIso(), visibility: 'public', publication: 'public',
      participantId: seat?.id, authorName, title: authorName, body: entry.body
    });
    return true;
  }

  private async publishPlayerFeedEntry(entry: FeedEntry): Promise<void> {
    this.publishingPlayerFeedEntryIds.add(entry.id);
    try {
      const context = this.playerActorContext.participantId ? this.playerActorContext : null;
      await this.syncService.publishFeedEntry(context?.participantId ? { ...entry, participantId: context.participantId } : entry);
      this.publishedPlayerFeedEntrySignatures.set(entry.id, playerFeedEntrySignature(entry));
      this.patchSession({ lastRequestAt: nowIso(), message: 'Сообщение отправлено мастеру.' });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось отправить событие мастеру.';
      this.patchSession({ status: 'degraded', message });
    } finally {
      this.publishingPlayerFeedEntryIds.delete(entry.id);
    }
  }

  private applyPlayerCharacterResources(message: PlayerCharacterResourcesMessage, peerContext?: RemotePeerContext): boolean {
    if (!this.authorizePlayerActor(message.participantId, message.actorId, peerContext)) {
      this.patchSession({ lastRequestAt: nowIso(), message: 'Ресурсы персонажа отклонены.' });
      return false;
    }
    const character = charactersStore.get().entities[message.actorId];
    if (!character) return false;
    const resources = message.resources;
    const effective = buildEffectiveCharacterStats(character);
    const nextDomainCards = resources.domainCards
      ? character.domainCards.map((card) => {
          const remote = resources.domainCards?.find((item) => item.id === card.id);
          if (!remote?.tokens) return card;
          const max = resolveDomainCardTokenMax(card, effective.traits);
          return {
            ...card,
            tokens: {
              ...card.tokens,
              value: clamp(toSafeInteger(remote.tokens.value, card.tokens.value), 0, max),
              max
            }
          };
        })
      : character.domainCards;
    const updated: Character = syncCharacterDefeatedCondition({
      ...character,
      hope: resources.hope
        ? { ...character.hope, value: clamp(toSafeInteger(resources.hope.value, character.hope.value), 0, effective.hope.max) }
        : character.hope,
      hp: resources.hp
        ? { ...character.hp, marked: clamp(toSafeInteger(resources.hp.marked, character.hp.marked), 0, effective.hp.max) }
        : character.hp,
      stress: resources.stress
        ? { ...character.stress, marked: clamp(toSafeInteger(resources.stress.marked, character.stress.marked), 0, effective.stress.max) }
        : character.stress,
      armor: resources.armor
        ? { ...character.armor, markedSlots: clamp(toSafeInteger(resources.armor.markedSlots, character.armor.markedSlots), 0, effective.armorScore) }
        : character.armor,
      wealth: resources.wealth
        ? sanitizeWealth({ ...character.wealth, ...resources.wealth })
        : character.wealth,
      activeBeastform: character.activeBeastform ?? null,
      companion: resources.companion?.stress && character.companion
        ? {
          ...character.companion,
          stress: {
            ...character.companion.stress,
            marked: clamp(toSafeInteger(resources.companion.stress.marked, character.companion.stress.marked), 0, character.companion.stress.max)
          }
        }
        : character.companion ?? null,
      domainCards: nextDomainCards,
      conditions: resources.conditions ? normalizePlayerConditionList(resources.conditions) : character.conditions,
      updatedAt: message.updatedAt
    });
    const applied = playerCharacterResourceSignature(character) !== playerCharacterResourceSignature(updated);
    if (!applied) return false;
    const deathMoveActor = !hasConditionTag(character.conditions, ActorStatus.Defeated) && hasConditionTag(updated.conditions, ActorStatus.Defeated)
      ? { id: updated.id, name: updated.name }
      : null;
    const actor = this.playerChangeActor(message.participantId, message.actorName);
    if (this.characterService) {
      this.characterService.applyTrustedPlayerUpdate(character.id, updated, actor);
    } else {
      charactersStore.update((state) => ({
        ...state,
        entities: { ...state.entities, [updated.id]: updated },
        updatedAt: nowIso()
      }));
    }
    if (deathMoveActor) {
      this.feedService.requestDeathMove({
        actor: {
          actorId: deathMoveActor.id,
          actorName: deathMoveActor.name,
          actorType: 'character'
        },
        publication: 'public'
      });
    }
    return applied;
  }

  private acceptPlayerCharacterUpdate(message: PlayerCharacterUpdateMessage, operationHash: string, peerContext?: RemotePeerContext): 'applied' | 'duplicate' | 'rejected' | 'conflict' | 'unknown-revision' {
    if (!this.authorizePlayerActor(message.participantId, message.actorId, peerContext)) return 'rejected';
    if (!this.characterService) return 'rejected';
    const current = this.characterService.getCharacter(message.actorId);
    if (!current) return 'rejected';
    const currentRevision = current.playerSyncRevision;
    const receipts = currentRevision?.receipts ?? [];
    const receipt = receipts.find(item => item.participantId === message.participantId && item.revision === message.revision);
    if (receipt) return receipt.operationHash === operationHash ? 'duplicate' : 'conflict';
    const highestKnownRevision = Math.max(
      currentRevision?.participantId === message.participantId ? currentRevision.revision : 0,
      ...receipts.filter(item => item.participantId === message.participantId).map(item => item.revision)
    );
    if (message.revision <= highestKnownRevision) {
      // Legacy worlds and evicted receipts cannot prove that this operation
      // was accepted. A numeric revision alone is not a delivery receipt.
      return 'unknown-revision';
    }
    const syncRevision: NonNullable<Character['playerSyncRevision']> = {
      participantId: message.participantId, revision: message.revision,
      receipts: [...receipts, { participantId: message.participantId, revision: message.revision, operationHash }].slice(-16)
    };
    return this.characterService.applyTrustedPlayerUpdate(
      message.actorId,
      message.patch ? applyCharacterPatch(current, message.patch) : message.character,
      this.playerChangeActor(message.participantId, message.actorName),
      syncRevision
    ) ? 'applied' : 'rejected';
  }

  private async receivePlayerCharacterUpdate(message: PlayerCharacterUpdateMessage, context?: SyncEventContext): Promise<void> {
    let operationHash: string;
    try {
      operationHash = playerCharacterUpdateOperationHash(message);
    } catch {
      // Malformed/non-JSON operations cannot acquire a successful receipt.
      // Never include their raw content in diagnostics or rejection text.
      const reason = 'Не удалось подтвердить формат изменения персонажа.';
      this.recordCharacterDelivery(message, 'failed', reason);
      try {
        await this.syncService.publishPlayerCharacterUpdateAck({
          type: 'playerCharacterUpdateAck', participantId: message.participantId,
          actorId: message.actorId, revision: message.revision,
          acknowledgedAt: nowIso(), accepted: false, reason
        }, context?.sourcePeerId);
      } catch { /* The sender may retry when delivery is restored. */ }
      return;
    }
    const result = this.acceptPlayerCharacterUpdate(message, operationHash, remotePeerContext(context));
    if (result === 'rejected' || result === 'conflict' || result === 'unknown-revision') {
      const reason = result === 'conflict'
        ? 'Конфликт изменений: эта ревизия уже использована другой правкой. Получите актуальное состояние и повторите изменение.'
        : result === 'unknown-revision'
          ? 'Не удалось подтвердить старую правку: для этой ревизии нет сохранённого подтверждения. Получите актуальное состояние и повторите изменение.'
          : 'Мастер отклонил изменения персонажа. Проверьте назначение персонажа.';
      this.recordCharacterDelivery(message, 'failed', reason);
      this.patchSession({ lastRequestAt: nowIso(), message: result === 'rejected'
        ? this.playerActorRejectionMessage(message.participantId, message.actorId, 'Изменения персонажа отклонены')
        : reason });
      try {
        await this.syncService.publishPlayerCharacterUpdateAck({
          type: 'playerCharacterUpdateAck', participantId: message.participantId,
          actorId: message.actorId, revision: message.revision,
          acknowledgedAt: nowIso(), accepted: false, reason, operationHash
        }, context?.sourcePeerId);
      } catch {
        // The sender retains the pending version and can retry the same refusal.
      }
      if (result === 'conflict' || result === 'unknown-revision') {
        try {
          await this.syncService.publishSnapshot(snapshotPersistedState(), context?.sourcePeerId);
        } catch {
          this.patchSession({ status: 'degraded', message: 'Конфликт правки обнаружен, но актуальное состояние игроку пока не отправлено.' });
        }
      }
      return;
    }
    this.recordCharacterDelivery(message, 'confirmed', result === 'duplicate' ? 'Повторное изменение подтверждено.' : 'Изменения игрока применены.');
    try {
      await this.syncService.publishPlayerCharacterUpdateAck({
        type: 'playerCharacterUpdateAck',
        participantId: message.participantId,
        actorId: message.actorId,
        revision: message.revision,
        acknowledgedAt: nowIso(),
        operationHash
      }, context?.sourcePeerId);
    } catch {
      // The update is already authoritative. The player keeps it pending and
      // republishes the same revision after reconnect/failover until an ACK lands.
    }
    if (result === 'duplicate') {
      this.patchSession({ lastRequestAt: nowIso(), message: 'Повторное изменение персонажа подтверждено.' });
      // The first ACK and/or snapshot may have been lost. Re-send canonical
      // state without applying the mutation again or cancelling a queued
      // broadcast to the other players through publishSnapshot().
      try {
        await this.syncService.publishSnapshot(snapshotPersistedState(), context?.sourcePeerId);
      } catch {
        // Acceptance is final even if its recovery snapshot cannot be sent.
        this.patchSession({ status: 'degraded', message: 'Изменения подтверждены, но повторная отправка состояния игроку не удалась.' });
      }
      return;
    }
    this.patchSession({ lastRequestAt: nowIso(), message: 'Изменения персонажа игрока применены.' });
    await this.publishSnapshot();
  }

  private playerChangeActor(participantId: string, actorName?: string) {
    return {
      id: participantId,
      name: actorName?.trim() || this.sceneTableService.sceneTable$.get().participants[participantId]?.name || 'Игрок',
      role: 'player' as const
    };
  }

  private applyPlayerCharacterCreate(message: PlayerCharacterCreateMessage): boolean {
    const participantId = message.participantId.trim();
    if (!participantId) return false;
    const currentParticipant = this.sceneTableService.sceneTable$.get().participants[participantId];
    const id = createdHeroId(message.requestId);
    if (id || message.gameId !== undefined || message.roomId !== undefined) {
      if (!id || message.gameId !== gameStore.get().id || message.roomId !== this.sessionStore.get().roomId
        || currentParticipant?.role !== 'player') return false;
      // A duplicate may arrive after a GM restart or a subsequent reassignment.
      // Never overwrite or bind an existing character a second time.
      if (Object.hasOwn(charactersStore.get().entities, id)) return currentParticipant.actorIds.includes(id);
    }
    if (this.processedPlayerCharacterCreateIds.has(message.requestId)) return !id;
    if (currentParticipant && (currentParticipant.role !== 'player' || currentParticipant.actorIds.length)) {
      this.processedPlayerCharacterCreateIds.add(message.requestId);
      return false;
    }
    const character = createCharacter({
      ...message.draft,
      id,
      playerName: message.participantName?.trim() || currentParticipant?.name || message.draft.playerName || ''
    });
    charactersStore.update((state) => ({
      ...state,
      entities: { ...state.entities, [character.id]: character },
      order: [...state.order, character.id],
      selectedId: character.id,
      updatedAt: nowIso()
    }));

    if (currentParticipant?.role === 'player') {
      this.sceneTableService.updatePlayerSeat(participantId, {
        name: currentParticipant.name || message.participantName || character.name,
        characterId: character.id
      });
    } else {
      this.sceneTableService.createPlayerSeat({
        id: participantId,
        name: message.participantName || character.playerName || character.name,
        characterId: character.id
      });
    }

    this.processedPlayerCharacterCreateIds.add(message.requestId);
    return true;
  }

  private applyPlayerRestChoice(message: PlayerRestChoiceMessage, peerContext?: RemotePeerContext): boolean {
    if (!this.authorizePlayerActor(message.participantId, message.actorId, peerContext)) {
      return false;
    }
    return Boolean(this.feedService.updateRestParticipantChoices(message.restEntryId, message.actorId, message.choices));
  }

  private applyPlayerDecision(message: PlayerDecisionMessage, peerContext?: RemotePeerContext): boolean {
    if (!this.authorizePlayerActor(message.participantId, message.actorId, peerContext)) {
      return false;
    }
    if (message.decision.kind === 'deathMove') {
      return Boolean(this.feedService.updateDeathMove(message.decision.deathMoveEntryId, {
        choice: message.decision.choice
      }, { actorId: message.actorId }));
    }
    if (message.decision.kind === 'teamworkRoll') {
      return Boolean(this.feedService.requestTeamworkParticipantRoll(
        message.decision.teamworkEntryId,
        message.actorId,
        message.decision.trait
      ));
    }
    return false;
  }

  private processPlayerRollIntent(message: PlayerRollIntentMessage, peerContext?: RemotePeerContext): { accepted: boolean; operationHash?: string; reason?: string } {
    if (!this.diceService || !this.authorizePlayerActor(message.participantId, message.actorId, peerContext)) {
      return { accepted: false, reason: 'Бросок отклонён: подключение или выбранный персонаж недоступны в этой комнате.' };
    }
    if (message.teamworkEntryId && this.feedService.feed$.get().some(entry => entry.type === 'teamwork' && (entry.id === message.teamworkEntryId || entry.teamwork.id === message.teamworkEntryId) && isSharedTagTeam(entry.teamwork))) {
      return { accepted: false, reason: 'Для командного броска отправьте запрос участника мастеру: общий результат выбирается после обоих бросков.' };
    }
    const extraDice = (message.intent as unknown as { extraDice?: unknown }).extraDice;
    if (!isValidExtraDice(extraDice) || (message.intent.type !== 'duality' && extraDice !== undefined)) {
      return { accepted: false, reason: 'Бросок отклонён: дополнительные кости заданы некорректно.' };
    }
    let operationHash: string;
    try { operationHash = playerRollIntentOperationHash(message); }
    catch { return { accepted: false, reason: 'Бросок отклонён: некорректный формат заявки.' }; }
    const previous = this.playerRollReceipts.get(message.intentId);
    if (previous) {
      return previous.operationHash === operationHash
        ? { accepted: previous.accepted === true, operationHash, ...(previous.accepted === true ? {} : { reason: 'Этот бросок уже отклонён или ещё выполняется.' }) }
        : { accepted: false, operationHash, reason: 'Конфликт заявки: идентификатор броска уже использован с другими параметрами.' };
    }
    // SHA and execution are synchronous; reserve before any RNG/payment/store
    // callback so even a re-entrant duplicate cannot execute the operation twice.
    const receipt = { operationHash, accepted: undefined as boolean | undefined };
    this.playerRollReceipts.set(message.intentId, receipt);
    while (this.playerRollReceipts.size > 256) this.playerRollReceipts.delete(this.playerRollReceipts.keys().next().value!);
    receipt.accepted = this.executePlayerRollIntent(message, peerContext);
    return { accepted: receipt.accepted, operationHash, ...(receipt.accepted ? {} : { reason: 'Бросок игрока отклонён.' }) };
  }

  private executePlayerRollIntent(message: PlayerRollIntentMessage, peerContext?: RemotePeerContext): boolean {
    if (!this.diceService) return false;
    if (message.resourcePatch) {
      this.applyPlayerCharacterResourcePatch(message.actorId, message.resourcePatch, message.createdAt, peerContext);
    }
    try {
      switch (message.intent.type) {
        case 'duality': {
          const request = {
            actorId: message.actorId,
            actorName: message.actorName,
            trait: message.intent.trait,
            difficulty: message.intent.difficulty,
            manualModifier: message.intent.manualModifier,
            advantageCount: message.intent.advantageCount,
            disadvantageCount: message.intent.disadvantageCount,
            experienceIds: message.intent.experienceIds,
            spendHopeForExperiences: message.intent.spendHopeForExperiences,
            extraDice: normalizeExtraDice(message.intent.extraDice),
            publication: message.publication,
            notes: message.intent.notes,
            applyConsequences: gameStore.get().autoApplyRollConsequences
          };
          const roll = message.intent.rollType === 'reaction'
            ? this.diceService.rollReaction(request)
            : this.diceService.rollAction(request);
          if (message.teamworkEntryId) {
            this.feedService.recordTeamworkParticipantResult(message.teamworkEntryId, message.actorId, {
              rollId: roll.id,
              rollType: roll.type,
              trait: roll.trait,
              total: roll.total,
              difficulty: roll.difficulty,
              success: roll.success,
              outcome: roll.outcome,
              note: `${roll.actorName}: ${roll.total} ${roll.success ? 'успех' : 'провал'}`
            });
          }
          return true;
        }
        case 'manualDice':
          this.diceService.rollManualDice({
            actorId: message.actorId,
            actorName: message.actorName,
            formula: message.intent.formula,
            label: message.intent.label,
            advantageCount: message.intent.advantageCount,
            disadvantageCount: message.intent.disadvantageCount,
            diceTones: message.intent.diceTones,
            publication: message.publication,
            notes: message.intent.notes
          });
          return true;
        case 'damage':
          this.diceService.rollDamage({
            actorId: message.actorId,
            actorName: message.actorName,
            formula: message.intent.formula,
            critical: message.intent.critical,
            damageType: message.intent.damageType,
            publication: message.publication,
            notes: message.intent.notes
          });
          return true;
      }
    } catch {
      return false;
    }
  }

  async approveRequest(id: string, reviewerId: string): Promise<PlayerActionRequest | null> {
    const request = this.playerActionRequestService.approve(id, reviewerId);
    if (request) {
      await this.syncService.publishPlayerRequest(request);
      this.patchSession({ lastRequestAt: nowIso(), message: 'Заявка принята и отправлена игроку.' });
    }
    return request;
  }

  async rejectRequest(id: string, reviewerId: string, reason?: string): Promise<PlayerActionRequest | null> {
    const request = this.playerActionRequestService.reject(id, reviewerId, reason);
    if (request) {
      await this.syncService.publishPlayerRequest(request);
      this.patchSession({ lastRequestAt: nowIso(), message: 'Заявка отклонена и отправлена игроку.' });
    }
    return request;
  }

  private scheduleSnapshot(): void {
    const session = this.session$.get();
    const publishesWithoutPeers = session.transportMode === 'hybrid' || session.transportMode === 'roomstep';
    if (session.role !== 'gm' || (session.peers.length === 0 && !publishesWithoutPeers)) {
      return;
    }
    window.clearTimeout(this.snapshotTimer);
    this.snapshotTimer = window.setTimeout(() => {
      this.snapshotTimer = undefined;
      void this.publishSnapshot();
    }, AUTO_SNAPSHOT_DELAY_MS);
  }

  private startPlayerProductRecoveryPolling(): void {
    this.stopPlayerProductRecoveryPolling();
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.handlePlayerResume);
    window.addEventListener?.('online', this.handlePlayerResume);
    window.addEventListener?.('pageshow', this.handlePlayerResume);
    this.productRecoveryTimer = window.setInterval(() => {
      const session = this.session$.get();
      if (session.role !== 'player' || !session.connected) {
        this.stopPlayerProductRecoveryPolling();
        return;
      }
      this.recoverPlayerCreation();
      void this.republishPendingPlayerCharacterUpdates(true);
      this.recoverCanonicalCharacterConfirmation();
      this.requestSessionCapabilities();
      if (!session.lastSnapshotAt || session.status === 'degraded' || session.peers.length === 0) {
        void this.requestSnapshotFromGm(session.lastSnapshotAt ? 'peer-reconnect' : 'manual');
      }
    }, this.roomConnectionConfig.heartbeatMs ?? PRODUCT_SYNC_RECOVERY_POLL_MS);
  }

  private handlePlayerResume = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    this.resumeForegroundRoom('player');
  };

  private resumeForegroundRoom(role: P2PSessionRole): void {
    const session = this.sessionStore.get();
    if (session.role !== role || !session.connected || this.foregroundRefresh) return;
    const connection = this.activeRoomConnection;
    const generation = this.foregroundResumeGeneration;
    const recoverCurrentSession = () => {
      const current = this.sessionStore.get();
      if (generation !== this.foregroundResumeGeneration || connection !== this.activeRoomConnection
        || current.role !== role || !current.connected || current.roomId !== session.roomId
        || current.peerId !== session.peerId) return;
      if (role === 'gm') {
        void this.publishSnapshot().catch(() => undefined);
        return;
      }
      void this.republishPendingPlayerCharacterUpdates();
      this.recoverCanonicalCharacterConfirmation();
      this.requestSessionCapabilities();
      void this.requestSnapshotFromGm('peer-reconnect');
    };
    // Resume the existing room heartbeat before requesting game state. Mobile
    // browsers may suspend timers without closing the visible data channel.
    // A failed control refresh must not suppress the normal snapshot retry.
    let refresh: Promise<void> | undefined;
    try { refresh = connection?.refresh?.(); } catch { /* Try normal recovery. */ }
    if (!refresh) {
      recoverCurrentSession();
      return;
    }
    const pending = refresh.catch(() => undefined).then(recoverCurrentSession).catch(() => undefined);
    this.foregroundRefresh = pending;
    void pending.finally(() => {
      if (this.foregroundRefresh === pending) this.foregroundRefresh = null;
    });
  }

  private stopPlayerProductRecoveryPolling(): void {
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.handlePlayerResume);
    window.removeEventListener?.('online', this.handlePlayerResume);
    window.removeEventListener?.('pageshow', this.handlePlayerResume);
    window.clearInterval(this.productRecoveryTimer);
    this.productRecoveryTimer = undefined;
  }

  private createTransport(
    participant: TableParticipant,
    connectionMode?: SessionConnectionMode,
  ): P2PRoomConnection {
    const adapter = this.transportFactory(
      {},
      {
        role: participant.role === 'gm' ? 'gm' : 'player',
        participantId: participant.id,
        displayName: participant.name,
        worldId: gameStore.get().id,
        connectionMode,
        ...(participant.role === 'gm' ? { initialSnapshot: { ...withSessionFeatures(snapshotPersistedState(), participant.id), bard: outgoingBard.get(), preloadRoomMedia: this.sessionStore.get().preloadRoomMedia === true } } : {}),
        readCustomContent: readBrowserCustomContent,
        applyCustomContent: (content) => applyBrowserCustomContent(content as GameCustomContent)
      }
    );
    const connection = new P2PRoomConnection(adapter, adapter.sessionMode === 'roomstep'
      ? { ...this.roomConnectionConfig, serverHeartbeatMs: SERVER_HEARTBEAT_MS, serverGmTimeoutMs: SERVER_PEER_TIMEOUT_MS }
      : this.roomConnectionConfig);
    this.activeRoomConnection = connection;
    this.subscriptions.add(connection.subscribeRoomEvents((event) => this.handleRoomConnectionEvent(event)));
    return connection;
  }

  private persistActiveSession(
    role: P2PSessionRole,
    roomId: string,
    participantName?: string,
    participantId?: string,
    actorIds?: string[],
    connectionMode?: SessionConnectionMode
  ): void {
    persistActiveSession({
      role,
      roomId: buildPlayerInviteRoomCode(roomId, readP2PNetworkSettings()),
      participantName,
      participantId,
      transportPeerId: role === 'player' && this.sessionStore.get().transportMode !== 'p2p'
        ? this.sessionStore.get().peerId ?? undefined : undefined,
      actorIds,
      connectionMode,
      preloadRoomMedia: role === 'gm' ? this.sessionStore.get().preloadRoomMedia === true : undefined
    });
  }

  private activeConnectionMode(): SessionConnectionMode {
    return this.sessionStore.get().transportMode !== 'p2p' ? 'server' : 'p2p';
  }

  private isActiveGmRoom(roomId: string): boolean {
    const session = this.sessionStore.get();
    return session.role === 'gm' && session.roomId === roomId && (session.connected || session.status === 'connecting');
  }

  private handleRoomConnectionEvent(event: P2PRoomConnectionEvent): void {
    const connectionDiagnostics = this.activeRoomConnection?.connectionDiagnostics() ?? [];
    const previous = this.sessionStore.get();
    // Persist the stage history before error cleanup detaches the active transport.
    this.patchSession({ connectionDiagnostics });
    const routes = this.activeRoomConnection?.routeDiagnostics() ?? [];
    const routePeers = this.activeRoomConnection?.peerDiagnostics() ?? [];
    const transportMode = this.activeRoomConnection?.sessionMode?.() ?? 'p2p';
    const directPeers = this.activeRoomConnection?.directPeerIds?.() ?? [];
    if (event.type === 'ready') {
      const session = this.sessionStore.get();
      this.patchSession({ peerId: event.peerId, peers: event.peers, status: session.role === 'player' ? this.playerTransportStatus(session.lastSnapshotAt) : 'connected', routes, routePeers, transportMode, directPeers });
      return;
    }
    if (event.type === 'peer-joined') {
      const session = this.session$.get();
      if (session.role === 'gm') this.playerPresenceService.markConnectedByPeer(event.peerId);
      const isGmRestored = session.role === 'player' && event.role === 'gm';
      this.patchSession({
        peers: event.peers,
        routes,
        routePeers,
        transportMode,
        directPeers,
        status: (session.role === 'gm' || isGmRestored) && !connectionDiagnostics.some(stage => stage.id === 'roomstep-board' && stage.status === 'failed') ? 'connected' : session.status,
        message: connectionDiagnostics.some(stage => stage.id === 'roomstep-board' && stage.status === 'failed') ? session.message
          : session.role === 'gm' ? 'Игрок подключился.' : isGmRestored ? 'Соединение восстановлено.' : session.message
      });
      return;
    }
    if (event.type === 'peer-left') {
      const disconnectedRequesterIds = Object.values(this.playerPresenceService.presence$.get())
        .filter((presence) => presence.peerId === event.peerId)
        .map((presence) => presence.requesterId);
      this.playerPresenceService.markDisconnectedByPeer(event.peerId);
      const stillConnected = new Set(Object.values(this.playerPresenceService.presence$.get())
        .filter(presence => presence.connected).map(presence => presence.requesterId));
      disconnectedRequesterIds.forEach(requesterId => {
        if (!stillConnected.has(requesterId)) this.playerActivationQueueService.removeRequester(requesterId);
      });
      this.sceneTableService.markParticipantDisconnectedByPeer(event.peerId);
      const playerLostGm = event.role === 'gm' && !this.activeRoomConnection?.gmPeerId();
      if (event.role === 'gm' && this.sessionStore.get().role === 'player') this.resetSessionCapabilities();
      this.patchSession((state) => ({
        ...state,
        peers: event.peers,
        routes,
        routePeers,
        transportMode,
        directPeers,
        status: state.role === 'player' && state.connected && (playerLostGm || event.peers.length === 0) ? 'degraded' : state.status,
        message:
          state.role === 'gm'
            ? 'Игрок отключился.'
            : playerLostGm || event.peers.length === 0
              ? 'Соединение прервано.'
              : state.message
      }));
      return;
    }
    if (event.type === 'gm-closed') {
      if (this.sessionStore.get().role === 'player') {
        void this.leavePlayerRoom('Сетевая игра завершена.');
        return;
      }
    }
    if (event.type === 'gm-lost') {
      this.resetSessionCapabilities();
      this.patchSession({
        peers: event.peers,
        routes,
        routePeers,
        transportMode,
        directPeers,
        status: 'degraded',
        message: 'Восстанавливаем соединение.'
      });
      void this.requestSnapshotFromGm('peer-reconnect');
      return;
    }
    if (event.type === 'gm-restored') {
      this.resetSessionCapabilities();
      this.patchSession({
        peers: event.peers,
        routes,
        routePeers,
        transportMode,
        directPeers,
        status: 'connected',
        message: 'Соединение восстановлено.'
      });
      void this.requestSnapshotFromGm('peer-reconnect');
      void this.republishPendingRequests();
      void this.republishPendingPlayerCharacterUpdates();
      void this.republishRaisedHand();
      return;
    }
    if (event.type === 'diagnostics-updated') {
      // A recovered poll need not add a peer, so waiting for peer-joined leaves
      // the GM showing an error even after changes reach the player.
      const recovered = transportMode === 'roomstep' && previous.connected && previous.role === 'gm'
        && previous.status === 'error' && previous.connectionDiagnostics?.some(old =>
          (old.id === 'roomstep-exchange' || old.id === 'roomstep-board') && (old.status === 'failed' || old.status === 'timed-out')
          && connectionDiagnostics.some(next => next.id === old.id && next.attempt === old.attempt && next.status === 'succeeded'));
      this.patchSession((state) => ({
        ...state,
        peers: event.peers,
        routes,
        routePeers,
        transportMode,
        directPeers,
        status: state.role === 'player' ? this.playerTransportStatus(state.lastSnapshotAt) : state.status,
        ...(recovered ? { status: 'connected' as const, message: 'Соединение восстановлено.' } : {})
      }));
      return;
    }
    if (event.type === 'roster-updated') {
      this.patchSession({ peers: event.peers, routes, routePeers, transportMode, directPeers });
      return;
    }
    if (event.type === 'route-switched') {
      this.patchSession({ peers: event.peers, routes, routePeers, transportMode, directPeers });
      void this.handleAckRouteSwitch(event.switch);
      return;
    }
    if (event.type === 'error') {
      const session = this.sessionStore.get();
      if (session.role === 'player' && session.connected && session.transportMode === 'hybrid' && event.message === 'participant_unauthorized') {
        // A GM reload replaces the SQL room incarnation and invalidates the
        // player's old membership. Rejoin through the normal serialized flow.
        this.patchSession({ connected: false, status: 'degraded', message: 'Восстанавливаем подключение к комнате.' });
        void this.startPlayerRoom({
          roomId: session.roomId,
          participantId: this.playerActorContext.participantId ?? undefined,
          participantName: this.playerActorContext.actorName ?? undefined,
          actorIds: this.playerActorContext.actorId ? [this.playerActorContext.actorId] : []
        }).catch(() => undefined);
        return;
      }
      if (session.role === 'player' && (event.message.includes('master_offline') || event.message.includes('room_not_found'))) {
        void this.leavePlayerRoom('Сетевая игра завершена.');
        return;
      }
      this.patchSession({ status: 'error', message: event.message, routes, routePeers, transportMode, directPeers });
    }
  }

  private playerTransportStatus(lastSnapshotAt: string | null): P2PConnectionStatus {
    const connection = this.activeRoomConnection;
    if (!connection || connection.sessionMode?.() === 'p2p') return 'connected';
    const gmPeerId = connection.gmPeerId();
    if (!gmPeerId) return lastSnapshotAt ? 'degraded' : 'connecting';
    return lastSnapshotAt ? 'connected' : 'connecting';
  }

  private startGmActivityGuard(): void {
    if (typeof document === 'undefined') return;
    document.addEventListener('visibilitychange', this.handleGmVisibilityChange);
    void this.acquireGmWakeLock();
  }

  private stopGmActivityGuard(): void {
    if (typeof document === 'undefined') return;
    document.removeEventListener('visibilitychange', this.handleGmVisibilityChange);
    const wakeLock = this.gmWakeLock;
    this.gmWakeLock = null;
    void wakeLock?.release().catch(() => undefined);
  }

  private handleGmVisibilityChange = (): void => {
    if (document.visibilityState !== 'visible') return;
    void this.acquireGmWakeLock();
    this.resumeForegroundRoom('gm');
  };

  private async acquireGmWakeLock(): Promise<void> {
    if (typeof document === 'undefined' || typeof navigator === 'undefined' || this.gmWakeLock || document.visibilityState !== 'visible' || !navigator.wakeLock) return;
    try {
      const wakeLock = await navigator.wakeLock.request('screen');
      if (this.sessionStore.get().role !== 'gm') {
        await wakeLock.release();
        return;
      }
      this.gmWakeLock = wakeLock;
      wakeLock.addEventListener('release', () => {
        if (this.gmWakeLock === wakeLock) this.gmWakeLock = null;
      });
    } catch {
      // Wake Lock is optional; the session still reconnects when the page becomes visible.
    }
  }

  private async handleAckRouteSwitch(routeSwitch: P2PTransportRouteSwitchEvent): Promise<void> {
    const session = this.sessionStore.get();
    if (!session.connected || !session.role) {
      return;
    }
    if (session.role === 'gm') {
      await this.publishSnapshot({ targetPeer: routeSwitch.peerId });
      return;
    }
    this.resetSessionCapabilities();
    await this.republishPlayerPresence();
    await this.requestSnapshotFromGm('peer-reconnect');
    await this.republishPendingRequests();
    await this.republishPendingPlayerCharacterUpdates();
    await this.republishRaisedHand();
    await this.assetTransferService.retryPendingRequestsForPeer(routeSwitch.peerId);
  }

  private createParticipant(role: TableParticipant['role'], participantName?: string, options: { id?: string; actorIds?: string[] } = {}): TableParticipant {
    return {
      id: options.id?.trim() || (role === 'gm' ? 'local-gm' : createId('player').replace('_', '-')),
      name: participantName?.trim() || (role === 'gm' ? 'Мастер' : 'Игрок'),
      role,
      actorIds: options.actorIds ?? [],
      connected: true,
      updatedAt: nowIso()
    };
  }

  renameLocalParticipant(name: string): void {
    const session = this.session$.get();
    const participantId = this.localParticipantId ?? (session.role === 'player' ? this.playerActorContext.participantId : 'local-gm');
    const displayName = name.trim();
    if (!participantId || !displayName || !session.role) return;
    const current = this.sceneTableService.sceneTable$.get().participants[participantId];
    this.sceneTableService.upsertParticipantPresence({
      id: participantId,
      name: displayName,
      role: session.role === 'gm' ? 'gm' : 'player',
      actorIds: current?.actorIds ?? (this.playerActorContext.actorId ? [this.playerActorContext.actorId] : []),
      peerId: session.peerId ?? current?.peerId,
      connected: session.connected
    });
  }

  private isTrustedLocalAuthorityCall(peerContext?: RemotePeerContext): boolean {
    const session = this.sessionStore.get();
    // Compatibility for direct local-authority calls, never a network fallback:
    // room startup replaces LocalSyncTransport before registering remote inputs.
    return peerContext === undefined && !session.connected && session.role === null
      && this.syncService.getTransport().id === 'local';
  }

  private hasTransportSourceContext(peerContext?: RemotePeerContext): boolean {
    // Room transports supply source metadata. This identifies a connection,
    // not a person or an exclusive character owner.
    return Boolean(peerContext?.logicalPeerId && peerContext.verifiedPeerId);
  }

  private isCurrentRoomPlayerSource(peerContext?: RemotePeerContext): boolean {
    const session = this.sessionStore.get();
    const peers = this.activeRoomConnection?.peers() ?? session.peers;
    return session.role === 'gm' && session.connected && Boolean(session.roomId)
      && this.hasTransportSourceContext(peerContext)
      && peers.includes(peerContext!.logicalPeerId!);
  }

  private upsertParticipantFromPlayerPresence(presence: PlayerPresence, peerContext?: RemotePeerContext): boolean {
    const participant = this.findExistingParticipantForPresence({
      participantId: presence.requesterId,
      actorId: presence.actorId,
      peerId: presence.peerId
    });
    if (!participant) {
      return false;
    }
    const assignedSeat = participant.role === 'player' && participant.id === presence.requesterId
      && (presence.actorId ? participant.actorIds.includes(presence.actorId) : participant.actorIds.length === 0);
    const verifiedPresence = this.isCurrentRoomPlayerSource(peerContext) && peerContext!.logicalPeerId === presence.peerId;
    const trustedLocal = this.isTrustedLocalAuthorityCall(peerContext);
    if (!trustedLocal && (!verifiedPresence || !assignedSeat)) return false;
    // Anyone in this trusted room may choose this seat. The last presence
    // updates routing/display metadata only; it must not lock out other devices.
    this.sceneTableService.upsertParticipantPresence({
      id: participant.id,
      name: presence.playerName || presence.actorName,
      role: participant.role,
      actorIds: participant.actorIds.length > 0 ? participant.actorIds : presence.actorId ? [presence.actorId] : [],
      peerId: presence.peerId,
      connected: presence.connected
    });
    return true;
  }

  private findExistingParticipantForPresence(input: { participantId?: string; actorId?: string; peerId?: string }): TableParticipant | null {
    const participants = Object.values(this.sceneTableService.sceneTable$.get().participants);
    const participantId = input.participantId?.trim();
    const actorId = input.actorId?.trim();
    const peerId = input.peerId?.trim();
    return (
      participants.find((participant) => participantId && participant.id === participantId)
      ?? participants.find((participant) => actorId && participant.role === 'player' && participant.actorIds.includes(actorId))
      ?? participants.find((participant) => peerId && participant.peerId === peerId)
      ?? null
    );
  }

  private async republishPendingRequests(): Promise<void> {
    const pending = this.playerActionRequestService.requests$.get().filter((request) => request.status === 'pending');
    for (const request of pending) {
      await this.syncService.publishPlayerRequest(request);
    }
    if (pending.length > 0) {
      this.patchSession({ lastRequestAt: nowIso(), message: 'Ожидающие заявки отправлены мастеру.' });
    }
  }

  private async republishRaisedHand(): Promise<void> {
    const local = this.playerActivationQueueService.local$.get();
    if (!local.raised || !local.actorId) {
      return;
    }
    const current = this.playerActivationQueueService.queue$.get().find((item) => item.actorId === local.actorId);
    if (!current) {
      return;
    }
    await this.syncService.publishPlayerActivation({ type: 'raise', request: current });
    this.patchSession({ lastRequestAt: nowIso(), message: 'Поднятая рука отправлена мастеру.' });
  }

  private async republishPlayerPresence(): Promise<void> {
    const participantId = this.playerActorContext.participantId?.trim();
    const actorId = this.playerActorContext.actorId?.trim();
    if (!participantId || !actorId) {
      return;
    }
    const participant = this.sceneTableService.sceneTable$.get().participants[participantId];
    await this.publishPresence({
      requesterId: participantId,
      actorId,
      actorName: this.playerActorContext.actorName?.trim() || participant?.name || 'Игрок',
      playerName: participant?.name || this.playerActorContext.actorName?.trim() || 'Игрок',
      connected: true,
    });
  }

  private async requestSnapshotFromGm(reason: 'join' | 'peer-reconnect' | 'manual'): Promise<void> {
    try {
      await this.syncService.publishSnapshotRequest(reason, this.activeRoomConnection?.gmPeerId() ?? undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось получить данные игры.';
      this.patchSession({ status: 'degraded', message });
    }
  }

  private patchSession(patch: Partial<P2PSessionState> | ((state: P2PSessionState) => P2PSessionState)): void {
    if (typeof patch === 'function') {
      this.sessionStore.update(patch);
      return;
    }
    this.sessionStore.update((state) => ({ ...state, ...patch }));
  }

  private clearPendingPlayerRoll(): void {
    window.clearTimeout(this.playerRollAckTimer);
    this.playerRollAckTimer = undefined;
    this.pendingPlayerRollOperationHash = null;
    this.patchSession({ rollPending: false, pendingRollIntentId: null });
  }

  private persistInviteDraft(): void {
    persistInviteDraft(this.inviteStore.get());
  }

  private setRoomCodeRefreshBlockedUntil(value: number): void {
    persistRoomCodeRefreshBlockedUntil(value);
    this.inviteStore.update((state) => ({ ...state, roomCodeRefreshBlockedUntil: value > Date.now() ? value : 0 }));
    this.scheduleRoomCodeRefreshCooldown(value);
  }

  private scheduleRoomCodeRefreshCooldown(value: number): void {
    if (typeof window === 'undefined') return;
    window.clearTimeout(this.roomCodeRefreshTimer);
    this.roomCodeRefreshTimer = undefined;
    if (value <= Date.now()) return;
    this.roomCodeRefreshTimer = window.setTimeout(() => this.setRoomCodeRefreshBlockedUntil(0), value - Date.now());
  }

  private requirePlayerActorContext(actorId?: string): { participantId: string; actorId: string; actorName?: string } | null {
    const participantId = this.playerActorContext.participantId?.trim();
    const contextActorId = this.playerActorContext.actorId?.trim();
    if (!participantId || !contextActorId) {
      return null;
    }
    if (actorId && contextActorId !== actorId) {
      return null;
    }
    return {
      participantId,
      actorId: contextActorId,
      actorName: this.playerActorContext.actorName?.trim() || undefined
    };
  }

  private participantOwnsActor(participantId: string, actorId: string): boolean {
    const participant = this.sceneTableService.sceneTable$.get().participants[participantId];
    return participant?.role === 'player' && participant.actorIds.includes(actorId);
  }

  private authorizePortraitUpload(participantId: string, actorId: string, context: SyncEventContext): boolean {
    if (actorId) return this.authorizePlayerActor(participantId, actorId, remotePeerContext(context));
    // A builder draft has no actor yet. Allow a fresh file for a connected player
    // with an empty seat; the upload protocol cannot replace an existing asset.
    const participant = this.sceneTableService.sceneTable$.get().participants[participantId];
    return Boolean(context.sourcePeerId && this.activeRoomConnection?.peers().includes(context.sourcePeerId)
      && (!participant || (participant.role === 'player' && !participant.actorIds.some(id => charactersStore.get().entities[id])))
      && (!participant?.peerId || participant.peerId === context.sourcePeerId));
  }

  private authorizePlayerActor(participantId: string, actorId: string, peerContext?: RemotePeerContext): boolean {
    const requester = this.sceneTableService.sceneTable$.get().participants[participantId];
    if (this.isTrustedLocalAuthorityCall(peerContext)) {
      return this.participantOwnsActor(participantId, actorId)
        || (!requester && Boolean(this.ownerParticipantForActor(actorId)));
    }
    if (!this.isCurrentRoomPlayerSource(peerContext)) return false;
    // The invite room is the trust boundary. A seat identifies the selected
    // character, not an account or exclusive writer. Reloads and concurrent
    // devices are independent valid connections; revision receipts below
    // resolve duplicate/conflicting operations without granting new permissions.
    return Boolean(charactersStore.get().entities[actorId]
      && (this.participantOwnsActor(participantId, actorId)
        || (!requester && this.ownerParticipantForActor(actorId))));
  }

  private playerActorRejectionMessage(participantId: string, actorId: string, prefix: string): string {
    const participants = this.sceneTableService.sceneTable$.get().participants;
    const requester = participants[participantId];
    const owner = this.ownerParticipantForActor(actorId);
    if (!requester && owner) {
      return `${prefix}: участник не найден, персонаж назначен "${owner.name}".`;
    }
    if (requester && owner && requester.id !== owner.id) {
      return `${prefix}: "${requester.name}" не владеет персонажем "${owner.name}".`;
    }
    if (requester) {
      return `${prefix}: персонаж не назначен "${requester.name}".`;
    }
    return `${prefix}: персонаж не назначен этому игроку.`;
  }

  private applyPlayerCharacterResourcePatch(actorId: string, resources: PlayerCharacterResourcePatch, updatedAt: string, peerContext?: RemotePeerContext): boolean {
    return this.applyPlayerCharacterResources({
      type: 'playerCharacterResources',
      participantId: this.ownerParticipantIdForActor(actorId) ?? '',
      actorId,
      resources,
      updatedAt
    }, peerContext);
  }

  private ownerParticipantIdForActor(actorId: string): string | null {
    return this.ownerParticipantForActor(actorId)?.id ?? null;
  }

  private ownerParticipantForActor(actorId: string): TableParticipant | null {
    return Object.values(this.sceneTableService.sceneTable$.get().participants)
      .find((item) => item.role === 'player' && item.actorIds.includes(actorId)) ?? null;
  }
}

class SubscriptionBag {
  private subscriptions: Array<() => void> = [];

  add(unsubscribe: () => void): void {
    this.subscriptions.push(unsubscribe);
  }

  clear(): void {
    const subscriptions = this.subscriptions;
    this.subscriptions = [];
    subscriptions.forEach((unsubscribe) => unsubscribe());
  }
}

function readLegacyPersistedPendingPlayerCharacterUpdates(): PersistedPendingPlayerCharacterUpdate[] {
  try {
    return normalizePersistedPendingPlayerCharacterUpdates(JSON.parse(window.localStorage.getItem(PENDING_PLAYER_CHARACTER_UPDATES_KEY) ?? '[]'));
  } catch {
    return [];
  }
}

function normalizePersistedPendingPlayerCharacterUpdates(value: unknown): PersistedPendingPlayerCharacterUpdate[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is PersistedPendingPlayerCharacterUpdate => {
    if (!item || typeof item !== 'object') return false;
    const pending = item as Partial<PersistedPendingPlayerCharacterUpdate>;
    return typeof pending.roomId === 'string' && isPlayerCharacterUpdateMessage(pending.message)
      && (pending.rollback === undefined || isCharacterPatch(pending.rollback));
  });
}

function writeLegacyPersistedPendingPlayerCharacterUpdates(updates: PersistedPendingPlayerCharacterUpdate[]): void {
  try {
    if (updates.length === 0) {
      window.localStorage.removeItem(PENDING_PLAYER_CHARACTER_UPDATES_KEY);
      return;
    }
    window.localStorage.setItem(PENDING_PLAYER_CHARACTER_UPDATES_KEY, JSON.stringify(updates.slice(-20)));
  } catch {
    // Volatile retries still work when storage is unavailable.
  }
}

function clearLegacyPersistedPendingPlayerCharacterUpdates(): void {
  try {
    window.localStorage.removeItem(PENDING_PLAYER_CHARACTER_UPDATES_KEY);
  } catch {
    // IndexedDB remains authoritative when legacy cleanup is unavailable.
  }
}

function playerCharacterResourceSignature(character: Character): string {
  return JSON.stringify({
    hope: character.hope.value,
    hp: character.hp.marked,
    stress: character.stress.marked,
    armor: character.armor.markedSlots,
    wealth: character.wealth,
    activeBeastform: character.activeBeastform ?? null,
    companion: character.companion ? { stress: character.companion.stress.marked, unavailableUntilLongRest: character.companion.unavailableUntilLongRest } : null,
    conditions: character.conditions.map((condition) => [condition.id, condition.name, condition.notes ?? '', condition.removalCondition ?? '']),
    domainCards: character.domainCards.map((card) => [card.id, card.tokens.value])
  });
}

const FRESH_ROLL_SNAPSHOT_WINDOW_MS = 15_000;

function freshSnapshotRollId(rollLog: RollLogEntry[], snapshotCreatedAt: string): string | null {
  // DiceService prepends each new entry, so the first item is the newest one.
  // Reading from the end accidentally compared an incoming snapshot with stale
  // history and permanently held the player's result at “В процессе…”.
  const latest = rollLog[0];
  if (!latest) return null;
  const rollAt = Date.parse(latest.createdAt);
  const snapshotAt = Date.parse(snapshotCreatedAt);
  if (!Number.isFinite(rollAt) || !Number.isFinite(snapshotAt)) return null;
  const age = snapshotAt - rollAt;
  return age >= 0 && age <= FRESH_ROLL_SNAPSHOT_WINDOW_MS ? latest.id : null;
}

function playerCharacterFullSignature(character: Character): string {
  const { changeHistory: _history, updatedAt: _updatedAt, ...canonical } = character;
  return JSON.stringify(canonical);
}

function playerFeedEntrySignature(entry: FeedEntry): string {
  return JSON.stringify(entry);
}

function remotePeerContext(context?: SyncEventContext): RemotePeerContext | undefined {
  if (!context?.sourcePeerId && !context?.verifiedSourcePeerId) {
    return undefined;
  }
  return {
    logicalPeerId: context.sourcePeerId,
    verifiedPeerId: context.verifiedSourcePeerId
  };
}

function normalizePlayerConditionList(conditions: CharacterCondition[]): CharacterCondition[] {
  const seen = new Set<string>();
  return conditions.flatMap((condition) => {
    const name = isCustomCondition(condition) ? condition.name.trim() : normalizeStatusTag(condition.name);
    if (!name) return [];
    const key = name.toLowerCase();
    if (seen.has(key)) return [];
    seen.add(key);
    return [{
      id: condition.id.trim() || createId('condition'),
      name,
      notes: condition.notes?.trim() || undefined,
      removalCondition: condition.removalCondition?.trim() || undefined
    }];
  });
}

function hasConditionTag(conditions: CharacterCondition[], tag: ActorStatus): boolean {
  return conditions.some((condition) => normalizeStatusTag(condition.name) === tag);
}
