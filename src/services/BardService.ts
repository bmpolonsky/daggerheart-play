import { playbackIssue, type AudioIssue } from './audioPlayback';
import { BufferedMusic, decodeMusic } from './BufferedMusic';
import { AmbienceLoops } from './AmbienceLoops';
import { audioNow } from './roomstep/audioClock';
import { localAppStorageStore } from '../core/persistence/appBrowserStorage';
import { Store } from '../core/store/Store';
import { standardTrack } from '../domain/audio/standardTracks';
import { ambience } from '../domain/audio/ambience';
import { bardTracks, initialBard, layers, positionAt, type BardSnapshot, type Layer } from '../domain/audio/bard';
import type { MapAsset } from '../domain/tabletop/types';
import type { BardLibrary } from '../domain/audio/bardLibrary';
import type { AssetService } from './AssetService';

type Channel = 'music' | Layer;
type Voice = { audio: HTMLAudioElement; url: string; owned: boolean; attempt: number; catchUp: boolean };
type Output = { volume: number; muted: boolean };
type Playback = Output & { duration: number; position: number; loading: boolean; decodeFailed: boolean; errors: Partial<Record<Channel, { message: string; blocked: boolean }>>; loadingLayers: Layer[] };
const level = (n: number) => Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
const initialPlayback = (): Playback => ({ volume: 0.8, muted: false, duration: 0, position: 0, loading: false, decodeFailed: false, errors: {}, loadingLayers: [] });

/** Lives for the table, independently of the GM tab. No transport dependencies. */
export class BardService {
  private readonly state = new Store(initialBard());
  private readonly playback = new Store(initialPlayback());
  readonly snapshot$ = this.state.toStream();
  readonly playback$ = this.playback.toStream();
  private readonly voices = new Map<Channel, Voice>();
  // Keep the media-element fallback for browsers without Web Audio.
  private readonly loops = typeof AudioContext === 'undefined' ? null : new AmbienceLoops(
    () => this.now() + this.offsetMs, (key, issue) => {
      const loadingLayers = this.playback.get().loadingLayers.filter(layer => layer !== key);
      if (issue === 'loading') loadingLayers.push(key);
      this.patch({ loadingLayers });
      this.report(key, issue === 'loading' ? undefined : issue);
    });
  private music?: BufferedMusic;
  private ready?: BufferedMusic;
  private context?: AudioContext;
  private decoding?: AbortController;
  private queue: string[] = [];
  private preferredId?: string;
  private follower = false;
  private offsetMs = 0;
  private generation = 0;
  // undefined uses the local library, null waits for the room hook to provide a URL.
  private roomSource: string | null | undefined;

  constructor(private assets: Pick<AssetService, 'getBlob'>,
    private makeAudio = () => new Audio(), private now = audioNow) {
    const saved = localAppStorageStore.getState().preferences?.bardOutput;
    if (saved) this.patch(saved);
  }

  setLibrary(assets: Record<string, MapAsset>, preferred?: string, library?: BardLibrary) {
    if (this.follower) return;
    this.queue = bardTracks(assets, '', library, preferred).map(track => track.id);
    const current = this.state.get().assetId;
    if (current && !standardTrack(current) && !assets[current]) this.change({ assetId: null, position: 0, startedAtMs: null });
    if (preferred && (standardTrack(preferred) || this.queue.includes(preferred)) && this.state.get().startedAtMs === null
      && (preferred !== this.preferredId || !this.state.get().assetId)) {
      this.change({ assetId: preferred, position: 0, startedAtMs: null }, true);
    }
    this.preferredId = preferred;
  }

  /** Explicit authority stream. Call reset before changing room/authority.
   * A follower never advances through its own library on ended. */
  applySnapshot(next: BardSnapshot, authorityMinusLocalMs = 0, source?: string | null) {
    const current = this.state.get();
    if (this.follower && next.revision < current.revision) return false;
    const same = this.follower && next.revision === current.revision;
    if (same && (next.assetId !== current.assetId || source === undefined || this.roomSource === source)) return false;
    const reload = source !== this.roomSource;
    this.roomSource = source;
    const joining = !this.follower;
    this.follower = true;
    this.offsetMs = authorityMinusLocalMs;
    const previous = this.state.get();
    const timelineChanged = previous.position !== next.position || previous.startedAtMs !== next.startedAtMs
      || previous.repeat !== next.repeat;
    this.render(same ? current : next, joining || timelineChanged, reload);
    return true;
  }

  select(id: string) {
    if (!this.queue.includes(id)) return;
    this.change({ assetId: id, position: 0, startedAtMs: this.now() }, true);
  }

  skip(direction: 1 | -1) {
    const index = this.queue.indexOf(this.state.get().assetId ?? '');
    const count = this.queue.length;
    if (!count) return;
    const start = index < 0 && direction === -1 ? 0 : index;
    this.select(this.queue[(start + count + direction) % count]);
  }

  toggleMusic() {
    const state = this.state.get();
    if (!state.assetId) return this.skip(1);
    const { position, duration } = this.playback.get();
    if (state.startedAtMs !== null) {
      this.change({ position: this.music?.position ?? this.voices.get('music')?.audio.currentTime ?? position, startedAtMs: null });
    } else {
      this.change({ position: duration && position >= duration ? 0 : position, startedAtMs: this.now() }, true);
    }
  }

  seek(seconds: number) {
    const { duration } = this.playback.get();
    if (!duration || !Number.isFinite(seconds)) return;
    this.change({ position: Math.max(0, Math.min(seconds, duration)),
      startedAtMs: this.state.get().startedAtMs === null ? null : this.now() }, true);
  }

  toggleRepeat() {
    const state = this.state.get();
    const playing = state.startedAtMs !== null;
    const position = this.music?.position ?? this.voices.get('music')?.audio.currentTime ?? this.playback.get().position;
    this.change({ repeat: !state.repeat, position,
      startedAtMs: playing ? this.now() : null });
  }

  setVolume(channel: Channel | 'global', volume: number) {
    if (channel === 'global') return this.change({ globalVolume: level(volume) });
    if (channel === 'music') this.change({ volume: level(volume) });
    else this.layerChange(channel, { volume: level(volume) });
  }

  toggleLayer(layer: Layer) {
    const current = this.state.get().ambience[layer];
    this.layerChange(layer, { startedAtMs: current.startedAtMs === null ? this.now() : null });
  }

  setOutput(update: Partial<Output>) {
    const current = this.playback.get();
    const bardOutput = { volume: level(update.volume ?? current.volume), muted: update.muted ?? current.muted };
    this.patch(bardOutput);
    localAppStorageStore.update(state => ({ preferences: { ...state.preferences, bardOutput } }));
    this.mix();
  }

  stopAll() {
    const ambience = { ...this.state.get().ambience };
    for (const key of layers) ambience[key] = { ...ambience[key], startedAtMs: null };
    this.change({ startedAtMs: null, position: 0, ambience }, true);
    if (!this.follower) this.patch({ errors: {} });
  }

  /** Retry after a user gesture or after Roomstep has stored the missing blob. */
  retry(channel: Channel) {
    const state = this.state.get();
    const voice = this.voices.get(channel);
    this.error(channel);
    if (channel === 'music' && (this.ready || this.music)) {
      this.useBuffer();
    } else if (voice && !voice.audio.error) {
      if (channel === 'music') voice.audio.loop = state.repeat;
      this.align(channel, voice);
      this.play(channel, voice);
    } else if (channel === 'music' && state.assetId) {
      void this.loadMusic(state.assetId);
    } else if (channel !== 'music') {
      this.loops?.stop(channel);
      this.release(channel);
      this.render(state);
    }
  }

  reset() {
    this.loops?.close();
    this.clearMusic();
    if (this.context) void this.context.close();
    this.context = undefined;
    ++this.generation;
    for (const key of this.voices.keys()) this.release(key);
    this.queue = [];
    this.preferredId = undefined;
    this.roomSource = undefined;
    this.follower = false;
    this.offsetMs = 0;
    const { volume, muted } = this.playback.get();
    this.playback.set({ ...initialPlayback(), volume, muted });
    this.state.set(initialBard());
  }

  private patch(update: Partial<Playback>) {
    this.playback.update(current => ({ ...current, ...update }));
  }

  private report(channel: Channel, issue?: AudioIssue) {
    if (issue === 'blocked') this.error(channel, 'Браузер приостановил звук.', true);
    else this.error(channel, issue ? 'Не удалось воспроизвести звук.' : undefined);
  }

  private error(channel: Channel, message?: string, blocked = false) {
    const errors = { ...this.playback.get().errors };
    if (message) errors[channel] = { message, blocked };
    else delete errors[channel];
    this.patch({ errors });
  }

  private layerChange(layer: Layer, patch: Partial<BardSnapshot['ambience'][Layer]>) {
    const { ambience } = this.state.get();
    this.change({ ambience: { ...ambience, [layer]: { ...ambience[layer], ...patch } } });
  }

  private change(patch: Partial<BardSnapshot>, align = false) {
    if (this.follower) return;
    const state = this.state.get();
    this.render({ ...state, ...patch, revision: state.revision + 1 }, align);
  }

  private render(next: BardSnapshot, align = false, reload = false) {
    const prev = this.state.get();
    this.state.set(next);
    const timelineChanged = align || prev.startedAtMs !== next.startedAtMs || prev.repeat !== next.repeat;
    const stream = this.voices.get('music')?.audio;
    const completing = reload && next.assetId === prev.assetId && this.roomSource?.startsWith('blob:')
      && stream?.src.includes('/roomstep-audio/') && !stream.error;
    if (completing) void this.prepareMusic(this.roomSource!, this.generation);
    if ((reload && !completing) || next.assetId !== prev.assetId) {
      if (next.assetId) void this.loadMusic(next.assetId);
      else {
        ++this.generation;
        this.clearMusic();
        this.patch({ duration: 0, position: 0, loading: false, decodeFailed: false });
        this.error('music');
      }
    } else if (this.music || (this.ready && timelineChanged)) {
      if (timelineChanged) this.useBuffer();
    } else {
      const voice = this.voices.get('music');
      const unavailable = (!voice && !this.playback.get().loading) || voice?.audio.error || this.playback.get().errors.music;
      if (next.assetId && next.startedAtMs !== null && unavailable && !this.follower && align) {
        this.retry('music');
      } else if (voice) {
        voice.audio.loop = next.repeat && !this.ready;
        if (align) {
          // A seek outside the prefix fires waiting while seeking. Arm one
          // correction for the new timeline, never for the correction itself.
          voice.catchUp = true;
          this.align('music', voice);
        }
        if (next.startedAtMs === null) {
          ++voice.attempt;
          voice.audio.pause();
        } else if (prev.startedAtMs === null || (next.startedAtMs !== prev.startedAtMs && voice.audio.paused)) {
          this.play('music', voice);
        }
      }
    }
    if (this.loops) this.loops.sync(next);
    else for (const layer of layers) {
      const start = next.ambience[layer].startedAtMs;
      const voice = this.voices.get(layer);
      if (start === null) {
        if (voice) this.release(layer);
        if (this.playback.get().errors[layer]) this.error(layer);
      } else if (!voice) {
        this.attach(layer, ambience[layer].url);
      } else if (prev.ambience[layer].startedAtMs !== start) this.align(layer, voice);
    }
    this.mix();
  }

  private async loadMusic(id: string) {
    const token = ++this.generation;
    this.clearMusic();
    this.error('music');
    this.patch({ position: 0, duration: 0, loading: true, decodeFailed: false });
    // Each client resolves the stable ID against its own build. A room can
    // neither override the URL nor turn a built-in track into a world blob.
    const included = standardTrack(id);
    if (included) {
      await this.prepareMusic(included.url, token);
      return;
    }
    if (this.roomSource !== undefined) {
      if (this.roomSource?.includes('/roomstep-audio/')) this.attach('music', this.roomSource);
      else if (this.roomSource) await this.prepareMusic(this.roomSource, token);
      return;
    }
    try {
      const blob = await this.assets.getBlob(id);
      if (token !== this.generation) return;
      if (!blob) throw new Error();
      await this.prepareMusic(blob, token);
    } catch {
      if (token !== this.generation) return;
      this.patch({ loading: false });
      this.error('music', 'Файл недоступен на этом устройстве.');
    }
  }

  private clearMusic() {
    this.decoding?.abort();
    this.music?.dispose();
    this.ready?.dispose();
    this.music = this.ready = undefined;
    this.release('music');
  }

  private async prepareMusic(source: Blob | string, token: number) {
    if (typeof AudioContext !== 'undefined') {
      this.decoding?.abort();
      const request = this.decoding = new AbortController();
      try {
        const context = this.context ??= new AudioContext();
        const track = await decodeMusic(context, source, request.signal);
        if (token !== this.generation || request.signal.aborted) return;
        this.ready = new BufferedMusic(context, track, () => this.now() + this.offsetMs,
          position => this.patch({ position }),
          issue => this.report('music', issue),
          () => this.musicEnded());
        const audio = this.voices.get('music')?.audio;
        // Do not jump from a running, partially downloaded element to a
        // different decoder mid-phrase. Hand off at seek, pause or first end.
        if (audio && !audio.paused && !audio.error && !audio.ended) audio.loop = false;
        else this.useBuffer();
        return;
      } catch {
        if (token !== this.generation || request.signal.aborted) return;
        // Some media types are playable by the browser but not decodeAudioData.
      }
    }
    if (!this.voices.has('music')) this.attach('music', source);
  }

  private useBuffer() {
    if (this.ready) {
      this.release('music');
      this.music = this.ready;
      this.ready = undefined;
      this.patch({ duration: this.music.duration, loading: false, decodeFailed: false });
    }
    this.mix();
    void this.music?.sync(this.state.get());
  }

  private musicEnded() {
    const state = this.state.get();
    if (this.follower || state.repeat || state.startedAtMs === null) return;
    const index = this.queue.indexOf(state.assetId ?? '');
    if (index >= 0 && index + 1 < this.queue.length) this.skip(1);
    else this.change({ position: 0, startedAtMs: null }, true);
  }

  private attach(channel: Channel, blob: Blob | string) {
    const voice = { audio: this.makeAudio(), owned: typeof blob !== 'string', url: typeof blob === 'string' ? blob : URL.createObjectURL(blob), attempt: 0, catchUp: true };
    const { audio } = voice;
    this.voices.set(channel, voice);
    audio.loop = channel !== 'music' || this.state.get().repeat;
    this.mix();
    audio.onloadedmetadata = () => {
      if (channel === 'music') this.patch({ duration: Number.isFinite(audio.duration) ? audio.duration : 0, loading: false });
      this.align(channel, voice);
    };
    // Metadata can arrive well before playback, especially after a seek beyond
    // the downloaded prefix. Correct once on actual startup or after rebuffering.
    audio.onwaiting = () => {
      if (!audio.seeking) voice.catchUp = true;
      if (channel === 'music' && !audio.paused) this.patch({ loading: true });
    };
    audio.onplaying = () => {
      if (channel === 'music') this.patch({ loading: false });
      if (!voice.catchUp || audio.paused) return;
      voice.catchUp = false;
      this.align(channel, voice, 0.045);
    };
    audio.onerror = () => {
      if (channel === 'music' && this.ready) return this.useBuffer();
      if (channel === 'music') this.patch({ loading: false, decodeFailed: true });
      this.error(channel, 'Не удалось прочитать звук. Проверьте формат файла.');
    };
    if (channel === 'music') {
      audio.ontimeupdate = () => this.patch({ position: audio.currentTime });
      audio.ondurationchange = () => {
        if (Number.isFinite(audio.duration)) this.patch({ duration: audio.duration });
      };
      audio.onended = () => {
        if (audio.loop || !audio.ended) return;
        if (this.ready && this.state.get().repeat) this.useBuffer();
        else this.musicEnded();
      };
    }
    audio.preload = 'metadata';
    audio.src = voice.url;
    this.play(channel, voice);
  }

  private align(channel: Channel, voice: Voice, tolerance = 0) {
    const state = this.state.get();
    const time = this.now() + this.offsetMs;
    const target = channel === 'music'
      ? positionAt(state, time, this.playback.get().duration)
      : positionAt({ startedAtMs: state.ambience[channel].startedAtMs, position: 0, repeat: true }, time,
        Number.isFinite(voice.audio.duration) && voice.audio.duration > 0 ? voice.audio.duration : ambience[channel].seconds);
    if (Math.abs(voice.audio.currentTime - target) < tolerance) return;
    voice.audio.currentTime = target;
    if (channel === 'music') this.patch({ position: target });
  }

  private play(channel: Channel, voice: Voice) {
    if (channel === 'music' && this.state.get().startedAtMs === null) return;
    const attempt = ++voice.attempt;
    void voice.audio.play().catch(error => {
      if (voice.attempt !== attempt || voice.audio.error) return;
      this.report(channel, playbackIssue(error));
    });
  }

  private mix() {
    const state = this.state.get();
    const output = this.playback.get();
    const gain = output.volume * state.globalVolume;
    this.music?.mix(level(gain * state.volume), output.muted);
    this.loops?.mix(state, gain, output.muted);
    for (const [channel, { audio }] of this.voices) {
      audio.volume = level(gain * (channel === 'music' ? state.volume : state.ambience[channel].volume));
      audio.muted = output.muted;
    }
  }

  private release(channel: Channel) {
    const voice = this.voices.get(channel);
    if (!voice) return;
    ++voice.attempt;
    this.voices.delete(channel);
    const { audio } = voice;
    audio.onplaying = audio.onwaiting = audio.onloadedmetadata = audio.onerror = audio.ontimeupdate = audio.ondurationchange = audio.onended = null;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    if (voice.owned) URL.revokeObjectURL(voice.url);
  }
}
