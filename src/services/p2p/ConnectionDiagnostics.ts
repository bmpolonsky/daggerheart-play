import { recordNetworkStage, recordTechnicalEvent } from '../../core/observability/technicalJournal';
import { CONNECTION_STAGE_TIMEOUT_MS, connectionErrorCode, nextConnectionAttempt, observedHttpStatus, type ConnectionStageDiagnostic, type ConnectionStageId } from '../../domain/p2p/connectionDiagnostics';

export class ConnectionStageError extends Error {
  constructor(readonly code: 'timeout' | 'cancelled', readonly stage: ConnectionStageId) {
    super(code === 'timeout' ? `Превышено время ожидания этапа ${stage}.` : 'Подключение отменено.');
    this.name = 'ConnectionStageError';
  }
}

/** Local, allow-listed diagnostics. Never records requests, tokens, identities or raw errors. */
export class ConnectionDiagnostics {
  private stages = new Map<ConnectionStageId, ConnectionStageDiagnostic>();
  private active = new Map<ConnectionStageId, AbortController>();
  private generation = 0;
  private peakMs = 0;
  private sampleStart = Date.now();
  private attempt = nextConnectionAttempt();
  constructor(private changed: () => void) {}
  snapshot(): ConnectionStageDiagnostic[] { return [...this.stages.values()].map(stage => ({ ...stage })); }
  reset(ids: ConnectionStageId[], attempt = nextConnectionAttempt()): void {
    this.cancel();
    this.attempt = attempt;
    this.sampleStart = Date.now();
    this.peakMs = 0;
    this.stages = new Map(ids.map(id => [id, { id, attempt: this.attempt, status: 'pending', startedAt: null, finishedAt: null, timeoutMs: CONNECTION_STAGE_TIMEOUT_MS }]));
    this.changed();
  }
  cancel(): void {
    this.generation += 1;
    this.active.forEach(controller => controller.abort());
    this.active.clear();
  }
  /** Local board packing can fail after all HTTP stages have succeeded. */
  runSync<T>(id: ConnectionStageId, operation: () => T): T {
    const previous = this.stages.get(id);
    const stage: ConnectionStageDiagnostic = { id, attempt: this.attempt, status: 'running', startedAt: Date.now(), finishedAt: null, timeoutMs: CONNECTION_STAGE_TIMEOUT_MS };
    try {
      const result = operation();
      stage.status = 'succeeded';
      return result;
    } catch (error) {
      stage.errorCode = connectionErrorCode(error);
      stage.status = 'failed';
      if (stage.errorCode === 'board_too_large' && error && typeof error === 'object') {
        const size = error as { byteSize?: number; limitBytes?: number };
        stage.byteSize = size.byteSize;
        stage.limitBytes = size.limitBytes;
      }
      throw error;
    } finally {
      stage.finishedAt = Date.now();
      // Do not evict useful failures with every successful board update.
      if (!previous || previous.status !== stage.status || previous.errorCode !== stage.errorCode) {
        this.stages.set(id, stage);
        recordNetworkStage(stage);
        this.changed();
      }
    }
  }
  async run<T>(
    id: ConnectionStageId,
    operation: (signal: AbortSignal) => PromiseLike<T>,
    timeoutMs = CONNECTION_STAGE_TIMEOUT_MS,
    mode: 'each' | 'changes' = 'each'
  ): Promise<T> {
    // Polling can run several times a second. Keep the last result visible during
    // retries and only publish the first attempt, changed failures and recovery.
    const previous = this.stages.get(id);
    const quiet = mode === 'changes' && previous && previous.finishedAt !== null;
    const generation = this.generation;
    const controller = new AbortController();
    const stage: ConnectionStageDiagnostic = { id, attempt: this.attempt, status: 'running', startedAt: Date.now(), finishedAt: null, timeoutMs };
    if (!quiet) this.stages.set(id, stage);
    this.active.set(id, controller);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    const cancelled = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(new ConnectionStageError(timedOut ? 'timeout' : 'cancelled', id)), { once: true });
      timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    });
    if (!quiet) {
      recordNetworkStage(stage);
      this.changed();
    }
    try {
      const result = await Promise.race([Promise.resolve().then(() => {
        if (generation !== this.generation || controller.signal.aborted) throw new ConnectionStageError('cancelled', id);
        return operation(controller.signal);
      }), cancelled]);
      if (generation !== this.generation || controller.signal.aborted) throw new ConnectionStageError('cancelled', id);
      stage.status = 'succeeded';
      return result;
    } catch (error) {
      stage.errorCode = connectionErrorCode(error);
      stage.httpStatus = observedHttpStatus(error);
      stage.status = timedOut || stage.errorCode === 'timeout' ? 'timed-out' : generation !== this.generation || controller.signal.aborted ? 'cancelled' : 'failed';
      throw error;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      stage.finishedAt = Date.now();
      // Bound journal/storage overhead independently of the polling rate. The
      // interval includes token-independent HTTP, body read and JSON parsing.
      if (id === 'roomstep-exchange' && stage.status === 'succeeded' && generation === this.generation) {
        this.peakMs = Math.max(this.peakMs, stage.finishedAt - stage.startedAt!);
        if (stage.finishedAt - this.sampleStart >= 30000) {
          recordTechnicalEvent({ area: 'network', operation: 'roomstep-exchange-peak', phase: 'succeeded',
            attempt: stage.attempt, durationMs: this.peakMs });
          this.sampleStart = stage.finishedAt;
          this.peakMs = 0;
        }
      }
      if (this.active.get(id) === controller) this.active.delete(id);
      if (!quiet || (generation === this.generation && (previous.status !== stage.status
        || previous.errorCode !== stage.errorCode || previous.httpStatus !== stage.httpStatus))) {
        if (quiet) this.stages.set(id, stage);
        recordNetworkStage(stage);
        if (this.stages.get(id) === stage) this.changed();
      }
    }
  }
}
