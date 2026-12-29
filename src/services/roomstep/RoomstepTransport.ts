import { audioNow, AudioClock } from './audioClock';
import { isObject, key, RoomError, Session, token, type Report, type Request as Exchange } from '@bmpolonsky/roomstep';
import { strFromU8, strToU8 } from 'fflate';
import { boardModel, changes, fields, materialize, type Board, type Command } from '../../domain/roomstep/board';
import type { RoomBard } from '../../domain/roomstep/roomBard';
import { publicTable } from '../../domain/roomstep/publicTable';
import { withSessionFeatures } from '../../domain/p2p/sessionFeatures';
import type { PersistedState } from '../../domain/rules/types';
import type { SyncEvent } from '../../domain/tabletop/types';
import { isP2PWireEnvelope, type P2PTransportAdapter, type P2PTransportFactoryContext,
  type P2PWireEnvelope, type P2PTransportMessageContext, type P2PBinaryPayload, type P2PBinaryProgressHandler } from '../p2p/P2PTransportAdapter';
import { recordTechnicalEvent } from '../../core/observability/technicalJournal';
import { connectionErrorCode } from '../../domain/p2p/connectionDiagnostics';
import { ConnectionDiagnostics } from '../p2p/ConnectionDiagnostics';
import type { Call } from './api';

type Member = { room: string; peer: string; gm: string; seat: string };
type Delivery = { seq: number; envelope: P2PWireEnvelope };
type Listener = (envelope: P2PWireEnvelope, context: P2PTransportMessageContext) => void;
type Binary = (data: ArrayBuffer, peerId: string, metadata?: unknown) => void;
type Packet = { envelope: P2PWireEnvelope; target?: string; gm: string };
const CHUNK = 384 * 1024;

function listen<T>(set: Set<T>, listener: T) {
  set.add(listener);
  return () => { set.delete(listener); };
}

/**
 * Roomstep owns order, retries, checkpoint compaction and reconnect. Only the
 * public table is replayable. Delivery of addressed requests is separate from
 * the reducer: replaying a checkpoint must never roll dice or send a file.
 */
export class RoomstepTransport implements P2PTransportAdapter {
  readonly id = 'roomstep';
  readonly label = 'Roomstep';
  readonly sessionMode = 'roomstep' as const;
  peerId: string;
  private member?: Member;
  private session?: Session<Board, Command>;
  private controller = new AbortController();
  private readonly listeners = new Set<Listener>();
  private readonly binary = new Set<Binary>();
  private readonly errors = new Set<(error: string) => void>();
  private readonly progress = new Set<P2PBinaryProgressHandler>();
  private readonly packets = new Map<string, Packet>();
  private readonly deliveries = new Map<number, P2PWireEnvelope>();
  private readonly downloads = new Map<string, {
    prefix: Blob; next: number; ready: number; reading: boolean; startedAt: number; timeout?: ReturnType<typeof setTimeout>;
  }>();
  private audioClock = new AudioClock();
  private watermark = -1;
  private displayed = 'empty';
  private queued?: { state: PersistedState & { bard?: RoomBard | null; preloadRoomMedia?: boolean }; force: boolean };
  private publishing = false;
  private blocked = false;
  private lastRejectedMediaPlan = '';

  constructor(private context: P2PTransportFactoryContext, private call: Call) {
    this.peerId = context.participantId;
  }

  private diagnosticListeners = new Set<() => void>();
  private diagnostics = new ConnectionDiagnostics(() => this.diagnosticListeners.forEach(fn => fn()));
  getConnectionDiagnostics() { return this.diagnostics.snapshot(); }
  onDiagnosticsChange(listener: () => void) { return listen(this.diagnosticListeners, listener); }
  // All peers are reached through the HTTPS relay.
  getDirectPeerIds(): string[] { return []; }

  async connect(code: string, diagnosticAttempt?: number) {
    this.controller = new AbortController();
    const signal = this.controller.signal;
    this.diagnostics.reset(['auth-session', 'roomstep-open', 'roomstep-exchange'], diagnosticAttempt);
    const member = await this.call<Member>({ action: 'open', code, role: this.context.role, peer: this.peerId }, signal, this.diagnostics);
    signal.throwIfAborted();
    this.member = member;
    this.peerId = member.peer;
    const client = new Session(boardModel, (request, signal) => this.exchange(request, signal), {
      room: member.room, seat: member.seat
    });
    this.session = client;
    do { await client.sync(); } while (!client.status.caughtUp);
    signal.throwIfAborted();
    if (this.context.role === 'gm') {
      this.queued = { state: this.context.initialSnapshot as PersistedState, force: true };
    }
    this.update(true);
    client.run({
      intervalMs: 350, idleMs: 1300, checkpointMs: 15000,
      onUpdate: () => this.update(), onError: e => this.error(e)
    });
  }

  private async exchange(request: Exchange, signal?: AbortSignal) {
    if (request.action !== 'sync') throw Error('Unexpected client allocation');
    const packets = Object.fromEntries(request.ops.filter(op => this.packets.has(op.id)).map(op => [op.id, this.packets.get(op.id)]));
    const sent = audioNow();
    const reply = await this.call<{ result: Report; deliveries: Delivery[]; serverMs?: number }>({
      action: 'exchange', room: request.room, request, packets
    }, signal, this.diagnostics);
    this.audioClock.observe(sent, audioNow(), reply.serverMs);
    if (this.watermark < 0) this.watermark = reply.result.head.seq;
    for (const { seq, envelope } of reply.deliveries) {
      if (seq > this.watermark && isP2PWireEnvelope(envelope) && envelope.sender.peerId !== this.peerId)
        this.deliveries.set(seq, envelope);
    }
    return reply.result;
  }

  private update(throwOnError = false) {
    const client = this.session;
    if (!client) return;
    const status = client.status;
    const pending = new Set(client.pending);
    for (const id of this.packets.keys()) if (!pending.has(id)) this.packets.delete(id);
    for (const [seq, envelope] of this.deliveries) {
      if (seq > status.seq) continue;
      this.deliveries.delete(seq);
      this.emit(envelope);
    }
    this.watermark = Math.max(status.seq, this.watermark);
    if (!status.caughtUp) return;
    const { revision } = client.state;
    if (this.context.role === 'player' && revision !== this.displayed) {
      const gm = this.member!.gm;
      const state = withSessionFeatures(materialize(client.state.fields), gm) as PersistedState & { bard?: RoomBard };
      if (isObject(state.bard)) {
        state.bard.authorityMinusLocalMs = this.audioClock.authorityMinusLocalMs(state.bard.serverMinusAuthorityMs);
      }
      const now = new Date().toISOString();
      this.displayed = revision;
      this.emit({ version: 2, id: revision, sentAt: now, channel: 'data', sender: { peerId: gm, role: 'gm' },
        payload: { id: revision, kind: 'snapshot', authorId: gm, createdAt: now, value: state } });
    }
    // A delivery handler can synchronously enqueue a snapshot reply. Keep
    // publishing locked until that revision is applied to the local board.
    if (!client.status.pending) {
      this.publishing = false;
      this.flush(throwOnError);
    }
  }

  private flush(throwOnError = false) {
    const client = this.session;
    if (!client || !this.queued || this.blocked || this.publishing || !client.status.caughtUp || client.status.pending > 128) return;
    const { state, force } = this.queued;
    const bard = state.bard ? { ...state.bard, serverMinusAuthorityMs: this.audioClock.serverMinusLocalMs } : null;
    try {
      const patch = this.diagnostics.runSync('roomstep-board', () => {
        const view = publicTable(state, bard, state.preloadRoomMedia === true);
        let patch;
        try {
          patch = changes(client.state, fields(view), force);
        } catch (error) {
          if (!view.roomMediaV1) throw error;
          // Optional warm-up metadata must never make a room unjoinable.
          patch = changes(client.state, fields(publicTable(state, bard)), force);
          const signature = JSON.stringify(view.roomMediaV1);
          if (signature !== this.lastRejectedMediaPlan) {
            this.lastRejectedMediaPlan = signature;
            recordTechnicalEvent({ area: 'media', operation: 'publish', phase: 'failed', errorCode: 'invalid_data' });
          }
        }
        for (const chunk of patch) client.send(chunk);
        return patch;
      });
      this.queued = undefined;
      this.publishing = patch.length > 0;
    } catch (error) {
      // Retain the latest local snapshot, but don't retry the same invalid data on every poll.
      this.blocked = true;
      this.errors.forEach(fn => fn(error instanceof Error ? error.message : 'Не удалось передать состояние стола.'));
      if (throwOnError) throw error;
    }
  }

  private emit(envelope: P2PWireEnvelope) {
    const peer = envelope.sender.peerId;
    if (envelope.channel === 'control' && isObject(envelope.payload) && envelope.payload.type === 'file-progress') {
      const { fraction, metadata, ready } = envelope.payload;
      if (peer !== this.member?.gm) return;
      if (typeof ready === 'number') {
        void this.receiveFile(peer, envelope.payload, ready).catch(error => this.error(error, 'roomstep-file'));
      } else if (typeof fraction === 'number' && fraction > 0 && fraction <= 0.5) {
        this.progress.forEach(fn => fn(fraction, peer, metadata));
      }
      return;
    }
    if (envelope.channel === 'control' && isObject(envelope.payload) && envelope.payload.type === 'file') {
      void this.receiveFile(peer, envelope.payload).catch(error => this.error(error, 'roomstep-file'));
      return;
    }
    for (const listener of this.listeners)
      listener(envelope, { sourcePeerId: peer, verifiedSourcePeerId: 'roomstep:' + this.member!.room + ':' + peer });
  }

  async send(envelope: P2PWireEnvelope, target?: string) {
    const client = this.session;
    if (!client || !this.member) return;
    const event = envelope.payload as SyncEvent;
    if (envelope.channel === 'data' && event.kind === 'snapshot') {
      if (this.context.role !== 'gm') throw Error('Only the GM can publish a table');
      this.queued = { state: event.value as PersistedState, force: Boolean(target || this.queued?.force) };
      this.blocked = false;
      this.flush(true);
      return;
    }
    const id = token();
    client.send({ type: 'packet', id }, id);
    this.packets.set(id, { envelope, target, gm: this.member.gm });
    if (envelope.channel === 'control' && (envelope.payload as { type: string }).type === 'goodbye') {
      await client.sync();
    }
  }

  // Chunk writes are keyed by transfer and part. Retrying a lost reply is safe.
  private async transferPart<T>(body: Record<string, unknown>, signal: AbortSignal) {
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      try {
        return await this.call<T>(body, signal);
      } catch (error) {
        const transient = error instanceof RoomError ? error.status === 429 || error.status >= 500 :
          error instanceof TypeError || (error instanceof Error && error.name === 'TimeoutError');
        if (signal.aborted || !transient || attempt >= 2) throw error;
        await new Promise(resolve => setTimeout(resolve, 250 * 2 ** attempt));
      }
    }
  }

  async sendBinary(data: P2PBinaryPayload, target?: string, metadata?: unknown, progress?: P2PBinaryProgressHandler) {
    const member = this.member;
    if (!member || !target) throw Error('Нет получателя файла.');
    const blob = data instanceof Blob ? data : new Blob([data as BlobPart]);
    const transfer = token();
    const count = Math.ceil(blob.size / CHUNK);
    if (!count || count > 384) throw Error('Файл пуст или превышает 144 МиБ.');
    const startedAt = Date.now();
    let sentBytes = 0;
    try {
      const stream = this.context.role === 'gm' && isObject(metadata) && metadata.type === 'asset' &&
        isObject(metadata.asset) && typeof metadata.asset.mimeType === 'string' && metadata.asset.mimeType.startsWith('audio/');
      let lastProgress = 0;
      for (let part = 0; part < count; part++) {
        const bytes = new Uint8Array(await blob.slice(part * CHUNK, (part + 1) * CHUNK).arrayBuffer());
        await this.transferPart({ action: 'upload', room: member.room, transfer, other: target, part,
          data: btoa(strFromU8(bytes, true)) }, this.controller.signal);
        sentBytes += bytes.byteLength;
        const sent = (part + 1) / count;
        progress?.(sent, target, metadata);
        // The receiver's idle timer also covers the first leg (GM -> relay).
        if (this.context.role === 'gm' && count > 1 && sent < 1 && Date.now() - lastProgress >= (stream ? 500 : 3000)) {
          lastProgress = Date.now();
          await this.send({ version: 2, channel: 'control', sender: { role: 'gm', peerId: this.peerId },
            id: token(), sentAt: new Date().toISOString(), payload: { type: 'file-progress', metadata,
              ...(stream ? { transfer, count, ready: part + 1 } : { fraction: sent / 2 }) } }, target);
        }
      }
      await this.send({ version: 2, channel: 'control', sender: { role: this.context.role, peerId: this.peerId },
        id: token(), sentAt: new Date().toISOString(), payload: { type: 'file', transfer, count, metadata } }, target);
      this.recordFileTransfer('roomstep-file-upload', startedAt, sentBytes, 'succeeded');
    } catch (error) {
      this.recordFileTransfer('roomstep-file-upload', startedAt, sentBytes, 'failed', error);
      throw error;
    }
  }

  // One sequential reader per transfer. The first committed audio chunk is
  // playable while the sender is still uploading the tail. The final notice
  // also works alone, e.g. after losing an intermediate progress update.
  private async receiveFile(peer: string, payload: Record<string, unknown>, available?: number) {
    const { transfer, count, metadata } = payload;
    const member = this.member;
    if (!member || !key(transfer) || typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > 384) return;
    const ready = available ?? count;
    if (!Number.isInteger(ready) || ready < 1 || ready > count) return;
    const keyId = peer + '/' + transfer;
    let job = this.downloads.get(keyId);
    if (!job) {
      job = { prefix: new Blob(), next: 0, ready, reading: false, startedAt: Date.now() };
      this.downloads.set(keyId, job);
    }
    job.ready = Math.max(job.ready, ready);
    if (job.reading) return;
    const signal = this.controller.signal;
    job.reading = true;
    clearTimeout(job.timeout);
    try {
      while (job.next < job.ready) {
        const result = await this.transferPart<{ data: string }>({ action: 'download', room: member.room,
          other: peer, transfer, part: job.next }, signal);
        signal.throwIfAborted();
        job.prefix = new Blob([job.prefix, strToU8(atob(result.data), true) as BlobPart]);
        job.next++;
        const { next, prefix } = job;
        this.progress.forEach(fn => fn(0.5 + next / (2 * count), peer, metadata, prefix));
      }
      if (job.next === count) {
        const data = await job.prefix.arrayBuffer();
        if (!signal.aborted) {
          this.recordFileTransfer('roomstep-file-download', job.startedAt, job.prefix.size, 'succeeded');
          this.binary.forEach(fn => fn(data, peer, metadata));
        }
      }
    } catch (error) {
      this.recordFileTransfer('roomstep-file-download', job.startedAt, job.prefix.size, 'failed', error);
      throw error;
    } finally {
      job.reading = false;
      if (job.next === count || signal.aborted) this.downloads.delete(keyId);
      else job.timeout = setTimeout(() => this.downloads.delete(keyId), 30000);
    }
  }

  private recordFileTransfer(operation: 'roomstep-file-upload' | 'roomstep-file-download', startedAt: number, byteSize: number,
      phase: 'succeeded' | 'failed', error?: unknown) {
    const errorCode = phase === 'failed' ? connectionErrorCode(error) : undefined;
    recordTechnicalEvent({ area: 'network', operation,
      phase: errorCode === 'timeout' ? 'timed-out' : errorCode === 'cancelled' ? 'cancelled' : phase,
      attempt: this.diagnostics.snapshot()[0]?.attempt, durationMs: Math.max(0, Date.now() - startedAt), byteSize, errorCode });
  }

  private error(e: unknown, operation: 'roomstep-sync' | 'roomstep-file' = 'roomstep-sync') {
    if (this.controller.signal.aborted) return;
    // The SDK and file reader can fail outside a tracked HTTP stage. Classify
    // before reducing to a message, without duplicating a failed poll.
    const stages = this.diagnostics.snapshot();
    if (operation === 'roomstep-file' || !stages.some(s => s.status === 'failed' || s.status === 'timed-out')) {
      const errorCode = connectionErrorCode(e);
      recordTechnicalEvent({ area: 'network', operation, attempt: stages[0]?.attempt,
        phase: errorCode === 'timeout' ? 'timed-out' : 'failed', errorCode });
    }
    this.errors.forEach(fn => fn(e instanceof Error ? e.message : 'network_error'));
  }
  // A tab refresh only disconnects. The explicit Stop / replace-code command
  // closes the old room to all members without deleting any local or legacy data.
  async closeRoom() {
    if (this.member && this.context.role === 'gm') {
      await this.call({ action: 'close', room: this.member.room }, this.controller.signal);
      this.session?.close();
      this.session = undefined;
    }
  }
  async disconnect() {
    this.controller.abort();
    this.diagnostics.cancel();
    this.session?.close();
    this.session = undefined;
    this.member = undefined;
    this.queued = undefined;
    this.publishing = false;
    this.blocked = false;
    this.lastRejectedMediaPlan = '';
    this.displayed = 'empty';
    this.audioClock = new AudioClock();
    this.watermark = -1;
    this.packets.clear();
    this.deliveries.clear();
    this.downloads.forEach(job => clearTimeout(job.timeout));
    this.downloads.clear();
  }
  subscribe(listener: Listener) { return listen(this.listeners, listener); }
  subscribeBinary(listener: Binary) { return listen(this.binary, listener); }
  subscribeBinaryProgress(listener: P2PBinaryProgressHandler) { return listen(this.progress, listener); }
  onError(listener: (message: string) => void) { return listen(this.errors, listener); }
  // Join/leave are derived from verified hello, ping and goodbye envelopes.
  onPeerJoin() { return () => {}; }
  onPeerLeave() { return () => {}; }
}
