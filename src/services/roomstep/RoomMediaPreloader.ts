import { Store } from '../../core/store/Store';
import { standardTrack } from '../../domain/audio/standardTracks';
import { publicAssetUrl } from '../../domain/content/publicAssets';
import { roomMediaBlobMatches, type RoomMediaAsset, type RoomMediaPlan } from '../../domain/roomstep/roomMedia';

export interface RoomMediaProgress {
  active: boolean;
  background: boolean;
  bytes: number;
  totalBytes: number;
  completed: number;
  total: number;
  failed: number;
}

const idle: RoomMediaProgress = { active: false, background: false, bytes: 0, totalBytes: 0, completed: 0, total: 0, failed: 0 };

type Job = { key: string; size: number; run: () => Promise<boolean> };
const ROOM_WORKERS = 2;
const STATIC_WORKERS = 3;

/** Bounded, reconnect-safe warm-up. Only actual received player bytes count.
 * Checking the persistent cache precedes any network request. */
export class RoomMediaPreloader {
  private store = new Store<RoomMediaProgress>(idle);
  readonly progress$ = this.store.toStream();
  private signature = '';
  private current: { scope: string; plan: RoomMediaPlan; priority: string[] } | null = null;
  private generation = 0;
  private controller = new AbortController();
  private sizes = new Map<string, number>();
  private received = new Map<string, number>();
  private staticReady = new Set<string>();

  constructor(
    private getBlob: (id: string) => Promise<Blob | null>,
    private request: (asset: RoomMediaAsset) => Promise<boolean>,
    private warmStatic: (url: string, signal: AbortSignal) => Promise<void> = prefetchPublicMedia
  ) {}

  setPlan(scope: string, plan: RoomMediaPlan | null, priority: string[] = []): void {
    if (!plan || !scope) {
      this.clear();
      return;
    }
    const signature = JSON.stringify([scope, plan]);
    if (this.signature === signature) return;
    const background = this.current?.scope === scope && (this.store.get().background || !this.store.get().active);
    if (this.current?.scope !== scope) this.staticReady.clear();
    this.current = { scope, plan, priority };
    this.signature = signature;
    this.run(Boolean(background));
  }

  clear(): void {
    this.controller.abort();
    this.generation++;
    this.signature = '';
    this.current = null;
    this.sizes.clear();
    this.received.clear();
    this.staticReady.clear();
    this.store.set(idle);
  }

  continueInBackground(): void {
    this.store.update(value => ({ ...value, background: true }));
  }

  retry(): void {
    if (this.current && !this.store.get().active) this.run(this.store.get().background);
  }

  receivedBytes(id: string, bytes: number): void {
    const size = this.sizes.get(id);
    if (size === undefined || !Number.isFinite(bytes) || bytes <= (this.received.get(id) ?? 0)) return;
    this.received.set(id, Math.min(size, bytes));
    this.reportBytes();
  }

  private reportBytes() {
    const bytes = [...this.received.values()].reduce((sum, value) => sum + value, 0);
    this.store.update(value => ({ ...value, bytes }));
  }

  private run(background: boolean): void {
    const plan = this.current!.plan;
    this.controller.abort();
    this.controller = new AbortController();
    const signal = this.controller.signal;
    const generation = ++this.generation;
    this.sizes = new Map(plan.assets.map(asset => [asset.id, asset.byteSize]));
    this.received.clear();
    const urls = [...new Set([
      ...plan.tracks.flatMap(id => { const track = standardTrack(id); return track ? [track.url] : []; }),
      ...plan.images.map(path => publicAssetUrl(path))
    ])];
    const priority = new Set(this.current!.priority);
    const orderedAssets = [...plan.assets].sort((a, b) => Number(priority.has(b.id)) - Number(priority.has(a.id)));
    const roomJobs: Job[] = orderedAssets.map(asset => ({
      key: asset.id,
      size: asset.byteSize,
      run: async () => {
        if (roomMediaBlobMatches(await this.getBlob(asset.id), asset)) return true;
        if (signal.aborted) return false;
        return await this.request(asset) && roomMediaBlobMatches(await this.getBlob(asset.id), asset);
      }
    }));
    // Public media uses the site's HTTP connection, not the master's relay queue.
    const staticJobs: Job[] = urls.map(url => ({
      key: 'url:' + url,
      size: 0, // Static HTTP sizes are not in the room manifest.
      run: async () => {
        if (this.staticReady.has(url)) return true;
        await this.warmStatic(url, signal);
        if (signal.aborted) return false;
        this.staticReady.add(url);
        return true;
      }
    }));
    const totalBytes = plan.assets.reduce((sum, asset) => sum + asset.byteSize, 0);
    const total = roomJobs.length + staticJobs.length;
    this.store.set({ active: total > 0, background, bytes: 0, totalBytes, completed: 0, total, failed: 0 });
    if (!total) return;
    const runQueue = (jobs: Job[], limit: number) => {
      let next = 0;
      const worker = async () => {
        while (generation === this.generation && !signal.aborted && next < jobs.length) {
          const job = jobs[next++];
          const ok = await job.run().catch(() => false);
          if (generation !== this.generation || signal.aborted) return;
          if (ok && job.size > 0) this.receivedBytes(job.key, job.size);
          if (!ok && job.size > 0) { this.received.delete(job.key); this.reportBytes(); }
          this.store.update(value => ({ ...value, completed: value.completed + 1, failed: value.failed + Number(!ok) }));
        }
      };
      return Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, worker));
    };
    void Promise.all([runQueue(roomJobs, ROOM_WORKERS), runQueue(staticJobs, STATIC_WORKERS)]).then(() => {
      if (generation === this.generation) this.store.update(value => ({ ...value, active: false }));
    });
  }
}

/** Existing service worker caches immutable hashed tracks. Use a same-origin
 * full GET (rather than metadata or Range) so the player has the complete file. */
async function prefetchPublicMedia(value: string, signal: AbortSignal): Promise<void> {
  const url = new URL(value, window.location.href);
  if (url.origin !== window.location.origin) throw new Error('Недопустимый адрес ресурса.');
  // A previous join or offline preparation may already hold the complete file.
  if (typeof caches !== 'undefined') {
    const cached = await caches.match(url.href).catch(() => undefined);
    if (cached?.ok && cached.status !== 206 && (await cached.blob()).size > 0) return;
  }
  signal.throwIfAborted();
  const response = await fetch(url.href, { cache: 'force-cache', signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]) });
  if (!response.ok || response.status === 206) throw new Error('Не удалось загрузить ресурс.');
  const blob = await response.blob();
  if (!blob.size) throw new Error('Пустой ресурс.');
}
