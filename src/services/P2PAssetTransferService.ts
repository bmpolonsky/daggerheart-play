import { bufferTrack } from './roomstep/bufferedTrack';
import { outgoingBard } from '../stores/roomBard';
import { roomMediaPlan, roomMediaBlobMatches, type RoomMediaAsset } from '../domain/roomstep/roomMedia';
import { publicRoomAsset, publicTable } from '../domain/roomstep/publicTable';
import { snapshotPersistedState } from '../stores/persistedState';
import { nowIso } from '../core/utils/date';
import { createId } from '../core/utils/id';
import type { MapAsset, SyncEventContext } from '../domain/tabletop/types';
import type { P2PRoomConnection } from './p2p/P2PRoomConnection';
import type { AssetService } from './AssetService';
import type { SceneTableService } from './SceneTableService';
import type { AssetMessage, AssetRequestMessage, AssetRequestReason, SyncService } from './SyncService';

const ASSET_REQUEST_IDLE_TIMEOUT_MS = 15_000;
const ASSET_REQUEST_HARD_TIMEOUT_MS = 5 * 60_000;

interface AssetSessionState {
  connected: boolean;
  role: 'gm' | 'player' | null;
  preloadRoomMedia?: boolean;
}

interface AssetSessionPatch {
  lastRequestAt?: string | null;
  message?: string;
}

interface PendingAssetRequest {
  assetId: string;
  reason: AssetRequestReason;
  expected?: RoomMediaAsset;
  streamMusic: boolean;
  audioPrefix?: Blob;
  sourcePeerId: string;
  idleTimeout: number;
  hardTimeout: number;
  hardDeadline: number;
  lastProgress: number;
  resolve: (ok: boolean) => void;
}

interface AssetBinaryMetadata {
  type: 'asset';
  requestId: string;
  asset: MapAsset;
}

export class P2PAssetTransferService {
  private pending = new Map<string, PendingAssetRequest>();

  constructor(
    private syncService: SyncService,
    private assetService: AssetService,
    private sceneTableService: SceneTableService,
    private getSession: () => AssetSessionState,
    private getConnection: () => P2PRoomConnection | null,
    private patchSession: (patch: AssetSessionPatch) => void,
    private receivedBytes: (assetId: string, bytes: number) => void = () => undefined
  ) {}

  subscribeGm(): () => void {
    return this.syncService.subscribeAssetMessages((message, _event, context) => {
      if (message.type === 'request') {
        void this.handleRequest(message, context);
      }
    });
  }

  subscribePlayer(connection: P2PRoomConnection): Array<() => void> {
    return [
      this.syncService.subscribeAssetMessages((message, _event, context) => void this.handleResponse(message, context)),
      connection.subscribeBinary((data, peerId, metadata) => void this.handleBinary(data, peerId, metadata)),
      connection.subscribeBinaryProgress((percent, peerId, metadata, prefix) => this.handleProgress(percent, peerId, metadata, prefix))
    ];
  }

  async request(assetId: string, reason: AssetRequestReason = 'scene-background', expected?: RoomMediaAsset): Promise<boolean> {
    const cached = await this.assetService.getBlob(assetId);
    if (expected ? roomMediaBlobMatches(cached, expected) : cached) {
      return true;
    }
    const session = this.getSession();
    if (session.role !== 'player' || !session.connected) {
      return false;
    }
    const gmPeerId = this.getConnection()?.gmPeerId();
    if (!gmPeerId) {
      return false;
    }
    const existing = Array.from(this.pending.values()).find((request) => request.assetId === assetId);
    if (existing) {
      if (expected && existing.expected && (expected.byteSize !== existing.expected.byteSize ||
          expected.mimeType.toLowerCase() !== existing.expected.mimeType.toLowerCase())) return false;
      if (expected && !existing.expected) existing.expected = expected;
      // Preload and live playback share one transfer. Promote it locally so
      // the first already-received audio range can play before the tail arrives.
      if (reason === 'scene-music') {
        existing.streamMusic = true;
        if (existing.audioPrefix) bufferTrack(assetId, existing.audioPrefix);
      }
      return new Promise((resolve) => {
        const previousResolve = existing.resolve;
        existing.resolve = (ok) => {
          previousResolve(ok);
          resolve(ok);
        };
      });
    }
    return new Promise<boolean>((resolve) => {
      this.startRequest({ assetId, reason, expected, sourcePeerId: gmPeerId, resolve, failOnPublishError: true });
    });
  }

  async retryPendingRequestsForPeer(peerId: string): Promise<void> {
    const pendingRequests = Array.from(this.pending.entries()).filter(([, request]) => request.sourcePeerId === peerId);
    for (const [requestId, request] of pendingRequests) {
      window.clearTimeout(request.idleTimeout);
      window.clearTimeout(request.hardTimeout);
      this.pending.delete(requestId);
      this.startRequest({
        assetId: request.assetId,
        reason: request.reason,
        expected: request.expected,
        streamMusic: request.streamMusic,
        sourcePeerId: request.sourcePeerId,
        resolve: request.resolve,
        failOnPublishError: false,
        hardDeadline: request.hardDeadline
      });
    }
    if (pendingRequests.length > 0) {
      this.patchSession({ lastRequestAt: nowIso(), message: 'Повторяем запрос ресурса сцены.' });
    }
  }

  clear(ok: boolean): void {
    for (const requestId of Array.from(this.pending.keys())) {
      this.finish(requestId, ok);
    }
  }

  private async handleRequest(message: AssetRequestMessage, context?: SyncEventContext): Promise<void> {
    const session = this.getSession();
    if (session.role !== 'gm' || !session.connected) {
      return;
    }
    const requesterPeerId = context?.sourcePeerId;
    if (!requesterPeerId) {
      return;
    }
    const unavailable = (reason: string) => this.syncService.publishAssetMessage({
      type: 'unavailable',
      requestId: message.requestId,
      assetId: message.assetId,
      reason
    }, requesterPeerId);

    if (this.getConnection()?.sessionMode() === 'roomstep') {
      const state = snapshotPersistedState();
      const allowed = message.reason === 'preload'
        ? session.preloadRoomMedia === true && roomMediaPlan(state).assets.some(asset => asset.id === message.assetId)
        : Object.hasOwn(publicTable(state, outgoingBard.get()).sceneTable.assets, message.assetId);
      if (!allowed) {
        await unavailable('asset-not-found');
        return;
      }
    } else if (message.reason === 'preload') {
      // Older transports do not implement this new permission.
      await unavailable('asset-not-found');
      return;
    }
    const asset = this.sceneTableService.sceneTable$.get().assets[message.assetId];
    if (!asset || asset.storage !== 'indexeddb') {
      await unavailable('asset-not-found');
      return;
    }
    const transfer = await this.assetService.createAssetBlobTransfer(asset);
    const connection = this.getConnection();
    if (!transfer || !connection) {
      await unavailable(transfer ? 'binary-transport-unavailable' : 'blob-not-found');
      return;
    }
    const { resourcePath, ...publicAsset } = connection.sessionMode() === 'roomstep'
      ? publicRoomAsset(transfer.asset) : transfer.asset;
    const metadataAsset: MapAsset = message.reason === 'preload'
      ? { id: publicAsset.id, name: 'Медиа игры', mimeType: publicAsset.mimeType, byteSize: publicAsset.byteSize,
        storage: 'indexeddb', createdAt: '' }
      : publicAsset;
    try {
      await connection.sendBinary(
        transfer.blob,
        { type: 'asset', requestId: message.requestId, asset: metadataAsset } satisfies AssetBinaryMetadata,
        requesterPeerId,
        (percent) => this.patchSession({ lastRequestAt: nowIso(), message: `Ресурс сцены отправляется: ${Math.round(percent * 100)}%.` })
      );
    } catch (error) {
      await unavailable(error instanceof Error ? error.message : 'binary-transfer-failed');
      return;
    }
    this.patchSession({ lastRequestAt: nowIso(), message: 'Передача ресурса сцены запущена.' });
  }

  private async handleResponse(message: AssetMessage, context?: SyncEventContext): Promise<void> {
    if (message.type !== 'unavailable') {
      return;
    }
    const pending = this.pending.get(message.requestId);
    if (!pending || pending.sourcePeerId !== context?.sourcePeerId) {
      return;
    }
    this.finish(message.requestId, false);
    this.patchSession({ lastRequestAt: nowIso(), message: 'Ресурс сцены недоступен у мастера.' });
  }

  private async handleBinary(data: ArrayBuffer, peerId: string, metadata: unknown): Promise<void> {
    if (!isAssetBinaryMetadata(metadata)) {
      return;
    }
    const pending = this.pending.get(metadata.requestId);
    if (!pending || pending.assetId !== metadata.asset.id || pending.sourcePeerId !== peerId) {
      return;
    }
    // Network activity is complete; IndexedDB persistence is no longer an idle
    // transfer and remains protected only by the absolute hard deadline.
    window.clearTimeout(pending.idleTimeout);
    try {
      const blob = new Blob([data], { type: metadata.asset.mimeType || 'application/octet-stream' });
      if (pending.expected && !roomMediaBlobMatches(blob, pending.expected)) {
        this.finish(metadata.requestId, false);
        return;
      }
      await this.assetService.putAssetBlob(metadata.asset, blob,
        { updateSceneTable: pending.reason !== 'scene-music' && pending.reason !== 'preload' });
      if (this.pending.get(metadata.requestId) !== pending) return;
      this.receivedBytes(pending.assetId, data.byteLength);
      this.finish(metadata.requestId, true);
      this.patchSession({ lastRequestAt: nowIso(), message: 'Ресурс сцены получен.' });
    } catch (error) {
      this.finish(metadata.requestId, false);
      this.patchSession({ lastRequestAt: nowIso(), message: error instanceof Error ? error.message : 'Не удалось сохранить ресурс сцены.' });
    }
  }

  private handleProgress(percent: number, peerId: string, metadata: unknown, prefix?: Blob): void {
    if (!isAssetBinaryMetadata(metadata)) {
      return;
    }
    const pending = this.pending.get(metadata.requestId);
    if (!pending || pending.sourcePeerId !== peerId) {
      return;
    }
    if (!Number.isFinite(percent) || percent <= pending.lastProgress) {
      return;
    }
    if (prefix && pending.assetId === metadata.asset.id) {
      this.receivedBytes(pending.assetId, prefix.size);
      if (metadata.asset.mimeType.startsWith('audio/') && (pending.reason === 'preload' || pending.streamMusic)) {
        pending.audioPrefix = prefix;
        if (pending.streamMusic) bufferTrack(pending.assetId, prefix);
      }
    }
    pending.lastProgress = percent;
    this.resetIdleTimeout(metadata.requestId);
    this.patchSession({ lastRequestAt: nowIso(), message: `Ресурс сцены загружается: ${Math.round(percent * 100)}%.` });
  }

  private finish(requestId: string, ok: boolean): void {
    const pending = this.pending.get(requestId);
    if (!pending) {
      return;
    }
    window.clearTimeout(pending.idleTimeout);
    window.clearTimeout(pending.hardTimeout);
    this.pending.delete(requestId);
    pending.resolve(ok);
  }

  private startRequest(input: {
    assetId: string;
    reason: AssetRequestReason;
    expected?: RoomMediaAsset;
    streamMusic?: boolean;
    sourcePeerId: string;
    resolve: (ok: boolean) => void;
    failOnPublishError: boolean;
    hardDeadline?: number;
  }): string {
    const requestId = createId('asset_request');
    const hardDeadline = input.hardDeadline ?? Date.now() + ASSET_REQUEST_HARD_TIMEOUT_MS;
    const remainingHardTime = Math.max(0, hardDeadline - Date.now());
    const idleTimeout = window.setTimeout(() => this.failTimedOutRequest(requestId, 'Передача ресурса сцены остановилась.'), ASSET_REQUEST_IDLE_TIMEOUT_MS);
    const hardTimeout = window.setTimeout(() => this.failTimedOutRequest(requestId, 'Передача ресурса сцены заняла слишком много времени.'), remainingHardTime);
    this.pending.set(requestId, {
      assetId: input.assetId,
      reason: input.reason,
      expected: input.expected,
      streamMusic: input.streamMusic ?? input.reason === 'scene-music',
      sourcePeerId: input.sourcePeerId,
      idleTimeout,
      hardTimeout,
      hardDeadline,
      lastProgress: 0,
      resolve: input.resolve
    });
    void this.syncService.publishAssetMessage({
      type: 'request',
      requestId,
      assetId: input.assetId,
      reason: input.reason,
      requestedAt: nowIso()
    }, input.sourcePeerId).catch(() => {
      if (input.failOnPublishError) {
        this.finish(requestId, false);
      }
    });
    return requestId;
  }

  private resetIdleTimeout(requestId: string): void {
    const pending = this.pending.get(requestId);
    if (!pending) return;
    window.clearTimeout(pending.idleTimeout);
    pending.idleTimeout = window.setTimeout(
      () => this.failTimedOutRequest(requestId, 'Передача ресурса сцены остановилась.'),
      ASSET_REQUEST_IDLE_TIMEOUT_MS
    );
  }

  private failTimedOutRequest(requestId: string, message: string): void {
    const pending = this.pending.get(requestId);
    if (!pending) return;
    this.finish(requestId, false);
    this.patchSession({ lastRequestAt: nowIso(), message });
  }
}

function isAssetBinaryMetadata(value: unknown): value is AssetBinaryMetadata {
  if (!value || typeof value !== 'object') return false;
  const metadata = value as Partial<AssetBinaryMetadata>;
  return (
    metadata.type === 'asset' &&
    typeof metadata.requestId === 'string' &&
    Boolean(metadata.asset) &&
    typeof metadata.asset?.id === 'string' &&
    typeof metadata.asset?.name === 'string' &&
    typeof metadata.asset?.mimeType === 'string' &&
    metadata.asset?.storage === 'indexeddb' &&
    typeof metadata.asset?.createdAt === 'string'
  );
}
