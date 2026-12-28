import { expect, test, vi } from 'vitest';
import { createFakeSceneAudioElement } from './helpers';
import { createMapAsset } from '../../src/domain/tabletop/factories';
import { initialBard, positionAt, bardTracks, timeLabel } from '../../src/domain/audio/bard';
import { BardService } from '../../src/services/BardService';

const catalogIds = 'M17 J2 M18 M13 I1 E1 04 3A 3B B1 B2 01 I3 01b 1A J1 E2 2B 1B 2A F'.split(' ');
const track = (id: string) => createMapAsset({ id, name: id + '.wav', mimeType: 'audio/wav', storage: 'indexeddb', createdAt: '2026-01-01' });
const library = { a: track('a'), b: track('b') };
function setup(getBlob: (id: string) => Promise<Blob | null> = async () => new Blob(['test']), blocked = false) {
  const voices: HTMLAudioElement[] = [];
  let now = 12000;
  const service = new BardService({ getBlob }, () => {
    const { element } = createFakeSceneAudioElement(blocked ? [new DOMException('blocked', 'NotAllowedError')] : []);
    Object.defineProperty(element, 'duration', { value: 10 });
    voices.push(element);
    return element;
  }, () => now);
  service.setLibrary(library);
  return { service, voices, setTime(value: number) { now = value; } };
}

test('only built-ins and local audio enter the queue and filtering is case insensitive', () => {
  const tracks = bardTracks({ ...library, c: { ...track('c'), storage: 'remote' }, d: { ...track('d'), mimeType: 'image/jpeg' } });
  expect(tracks.map(item => item.id)).toEqual([...catalogIds.map(id => 'bard:v1:' + id), 'a', 'b']);
  expect(bardTracks(library, ' B. ')).toEqual([library.b]);
});

test('M17 keeps its asset ID and is searchable by Магия and its original title', () => {
  for (const query of ['Магия', 'Dark Fantasy Exploration 1']) {
    expect(bardTracks({}, query)).toMatchObject([{ id: 'bard:v1:M17', name: 'Магия' }]);
  }
});

test('Winter Festival is searchable by its localized name and stable across saved scenes', () => {
  const [festival] = bardTracks({}, 'зимний праздник');
  expect(festival).toMatchObject({ id: 'bard:v1:F', name: 'Зимний праздник', author: 'Sound' });
  expect(bardTracks({}, '', undefined, festival.id)[0]).toBe(festival);
});

test('clock labels tolerate sub-millisecond decode drift but truncate fractional seconds', () => {
  expect(timeLabel(15.999886621315193)).toBe('00:16');
  expect(timeLabel(15.999)).toBe('00:15');
  expect(timeLabel(59.9999)).toBe('01:00');
  expect(timeLabel(3601)).toBe('60:01');
});

test('position handles pre-start, looping, natural end and pause', () => {
  const s = { position: 8, repeat: true, startedAtMs: 4000 };
  expect(positionAt(s, 3000, 10)).toBe(8);
  expect(positionAt(s, 8500, 10)).toBe(2.5);
  expect(positionAt({ ...s, repeat: false }, 8500, 10)).toBe(10);
  expect(positionAt({ ...s, startedAtMs: null }, 9000, 10)).toBe(8);
});

test('delayed late join uses corrected room clock, applies newer pause/seek, never rebroadcasts local gain', async () => {
  const getBlob = vi.fn(async () => new Blob(['test']));
  const { service, voices, setTime } = setup(getBlob);
  const live = { ...initialBard(), revision: 3, assetId: 'a', startedAtMs: 2000, position: 1 };
  service.setOutput({ volume: 0.5, muted: true });
  expect(service.applySnapshot(live, 1000)).toBe(true);
  await Promise.resolve();
  setTime(15000);
  const music = voices[0];
  music.onloadedmetadata?.(new Event('loadedmetadata'));
  expect(music.currentTime).toBe(5);
  expect(music.muted).toBe(true);
  expect(music.volume).toBeCloseTo(0.35);
  const paused = { ...live, revision: 5, startedAtMs: null, position: 7 };
  service.applySnapshot(paused);
  expect(music.paused).toBe(true);
  expect(music.currentTime).toBe(7);
  expect(service.applySnapshot(live)).toBe(false);
  service.applySnapshot({ ...paused, position: 3, revision: 6 });
  expect(music.currentTime).toBe(3);
  service.setOutput({ muted: false });
  service.skip(1);
  expect(service.snapshot$.get().revision).toBe(6);
  expect(getBlob).toHaveBeenCalledTimes(1);
  service.reset();
});

test('skipping during a blob read cannot resurrect stale audio and reset releases active URLs', async () => {
  let resolve!: (blob: Blob) => void;
  const pending = new Promise<Blob>(done => { resolve = done; });
  const { service, voices } = setup(id => id === 'a' ? pending : Promise.resolve(new Blob(['b'])));
  service.select('a');
  service.skip(1);
  await Promise.resolve();
  resolve(new Blob(['a']));
  await Promise.resolve();
  expect(voices).toHaveLength(1);
  expect(voices[0].paused).toBe(false);
  const released = vi.spyOn(URL, 'revokeObjectURL');
  const src = voices[0].src;
  service.reset();
  expect(released).toHaveBeenCalledWith(src);
  released.mockRestore();
  expect(voices[0].paused).toBe(true);
  expect(voices[0].src).toBe('');
});

test('local output affects every voice, pause affects only music and stop preserves mix levels', async () => {
  const { service, voices } = setup();
  service.skip(-1);
  expect(service.snapshot$.get().assetId).toBe('b');
  await Promise.resolve();
  voices[0].onloadedmetadata?.(new Event('loadedmetadata'));
  service.toggleLayer('rain');
  service.toggleLayer('fire');
  service.setVolume('rain', 0.2);
  service.setOutput({ muted: true, volume: 0.4 });
  expect(voices.map(v => v.muted)).toEqual([true, true, true]);
  expect(voices[1].volume).toBeCloseTo(0.08);
  service.setVolume('global', 0.5);
  expect(voices[0].volume).toBeCloseTo(0.14);
  expect(voices[1].volume).toBeCloseTo(0.04);
  expect(service.playback$.get().volume).toBe(0.4);
  voices[0].currentTime = 5;
  service.toggleMusic();
  expect(service.snapshot$.get().position).toBe(5);
  expect(voices.map(v => v.paused)).toEqual([true, false, false]);
  service.seek(6);
  expect(voices[0].currentTime).toBe(6);
  service.toggleMusic();
  service.toggleRepeat();
  expect(voices[0].loop).toBe(false);
  service.stopAll();
  expect(voices.every(v => v.paused)).toBe(true);
  expect(voices[0].currentTime).toBe(0);
  expect(service.snapshot$.get().ambience.rain).toEqual({ volume: 0.2, startedAtMs: null });
  service.reset();
});

test('blocked playback is retried with a user gesture without loading another resource', async () => {
  const { service, voices } = setup(undefined, true);
  service.select('a');
  await Promise.resolve();
  await Promise.resolve();
  expect(service.playback$.get().errors.music?.blocked).toBe(true);
  service.retry('music');
  expect(service.playback$.get().errors.music).toBeUndefined();
  expect(voices[0].paused).toBe(false);
  expect(voices).toHaveLength(1);
  service.reset();
});

test('missing file can arrive after a newer paused snapshot without starting playback', async () => {
  let ready = false;
  const { service, voices } = setup(async () => ready ? new Blob(['test']) : null);
  const source = { ...initialBard(), assetId: 'a', revision: 1, startedAtMs: 5000 };
  service.applySnapshot(source);
  await Promise.resolve();
  expect(service.playback$.get().errors.music?.blocked).toBe(false);
  service.applySnapshot({ ...source, revision: 2, position: 3, startedAtMs: null });
  ready = true;
  service.retry('music');
  await Promise.resolve();
  voices[0].onloadedmetadata?.(new Event('loadedmetadata'));
  expect(voices[0].paused).toBe(true);
  expect(voices[0].currentTime).toBe(3);
  service.reset();
});

test('mix-only updates do not seek or restart the track on a follower', async () => {
  const { service, voices } = setup();
  const state = { ...initialBard(), assetId: 'a', revision: 2, startedAtMs: 11000 };
  service.applySnapshot(state);
  await Promise.resolve();
  const music = voices[0];
  music.onloadedmetadata?.(new Event('loadedmetadata'));
  music.currentTime = 2.3;
  service.applySnapshot({ ...state, revision: 3, volume: 0.25 });
  expect(music.currentTime).toBe(2.3);
  expect(voices).toHaveLength(1);
  service.reset();
});

test('a missing source can be reselected after stop-all', async () => {
  let ready = false;
  const { service, voices } = setup(async () => ready ? new Blob(['test']) : null);
  service.select('a');
  await Promise.resolve();
  service.stopAll();
  ready = true;
  service.toggleMusic();
  await Promise.resolve();
  expect(voices[0].paused).toBe(false);
  service.reset();
});

test('natural end advances once and stops at the end of the unfiltered queue', async () => {
  const { service, voices } = setup();
  service.toggleRepeat();
  service.select('a');
  await Promise.resolve();
  for (const index of [0, 1]) {
    const audio = voices[index];
    Object.defineProperty(audio, 'ended', { value: true });
    audio.onended?.(new Event('ended'));
    await Promise.resolve();
    expect(service.snapshot$.get().assetId).toBe('b');
  }
  expect(voices).toHaveLength(2);
  expect(service.snapshot$.get().startedAtMs).toBeNull();
  service.reset();
});

test('room URL is borrowed once and aligned to the newest snapshot, even when paused before arrival', () => {
  const getBlob = vi.fn(async () => null);
  const { service, voices } = setup(getBlob);
  const start = { ...initialBard(), revision: 1, assetId: 'a', startedAtMs: 2000 };
  const pause = { ...start, revision: 2, startedAtMs: null, position: 4 };
  service.applySnapshot(start, 0, null);
  service.applySnapshot(pause, 0, null);
  expect(voices).toHaveLength(0);
  expect(service.applySnapshot(start, 0, 'stale')).toBe(false);
  service.applySnapshot(pause, 0, 'prefix');
  voices[0].onloadedmetadata?.call(voices[0], new Event('loadedmetadata'));
  expect(voices[0].currentTime).toBe(4);
  expect(service.applySnapshot(pause, 0, 'prefix')).toBe(false);
  service.applySnapshot({ ...start, revision: 3, assetId: 'b' }, 0, null);
  expect(service.applySnapshot(pause, 0, 'finished')).toBe(false);
  expect(voices).toHaveLength(1);
  expect(getBlob).not.toHaveBeenCalled();
  expect(service.playback$.get().loading).toBe(true);
});

test('the built-in queue uses local static URLs on both sides and never reads world blobs', async () => {
  const getBlob = vi.fn(async () => null);
  const { service: gm, voices } = setup(getBlob);
  const { service: guest, voices: followers } = setup(getBlob);
  gm.setLibrary({});
  for (const id of catalogIds) {
    gm.skip(1);
    const state = gm.snapshot$.get();
    expect(state.assetId).toBe('bard:v1:' + id);
    guest.applySnapshot(state, 0, null);
    expect(voices.at(-1)?.src).toMatch(/\.(ogg|mp3|wav)(\?|$)/);
    expect(followers.at(-1)?.src).toBe(voices.at(-1)?.src);
    expect(voices.filter(v => v.src)).toHaveLength(1);
    expect(followers.filter(v => v.src)).toHaveLength(1);
  }
  gm.reset();
  guest.reset();
  expect(getBlob).not.toHaveBeenCalled();
});

test('late join wraps each ambience loop independently and mix changes keep its playback position', () => {
  const getBlob = vi.fn(async () => null);
  const voices: HTMLAudioElement[] = [];
  const bard = new BardService({ getBlob }, () => {
    const { element } = createFakeSceneAudioElement([]);
    voices.push(element);
    return element;
  }, () => 96500);
  const state = initialBard();
  for (const layer of Object.values(state.ambience)) layer.startedAtMs = 1000;
  bard.applySnapshot(state, 0, null);
  for (const voice of voices) voice.onloadedmetadata?.call(voice, new Event('loadedmetadata'));
  expect(voices.map(v => v.currentTime)).toEqual([15.5, 5.5, 3.5]);
  expect(voices.every(v => v.loop && !v.paused)).toBe(true);
  expect(getBlob).not.toHaveBeenCalled();
  voices[0].currentTime = 18;
  bard.applySnapshot({ ...state, revision: 1, ambience: { ...state.ambience,
    wind: { ...state.ambience.wind, volume: 0.1 }
  } }, 0, null);
  expect(voices).toHaveLength(3);
  expect(voices[0].currentTime).toBe(18);
  bard.reset();
  expect(voices.every(v => v.paused && !v.src)).toBe(true);
});

test('a follower corrects a buffered seek once even when waiting fires during seeking', async () => {
  const { service, voices, setTime } = setup();
  const live = { ...initialBard(), revision: 1, assetId: 'a', startedAtMs: 12000, position: 0 };
  service.applySnapshot(live);
  await Promise.resolve();
  const audio = voices[0];
  audio.onloadedmetadata?.(new Event('loadedmetadata'));
  audio.onplaying?.(new Event('playing'));
  service.applySnapshot({ ...live, revision: 2, position: 3 });
  expect(audio.currentTime).toBe(3);
  Object.defineProperty(audio, 'seeking', { value: true });
  audio.onwaiting?.(new Event('waiting'));
  setTime(15500);
  audio.onplaying?.(new Event('playing'));
  expect(audio.currentTime).toBe(6.5);
  audio.onwaiting?.(new Event('waiting'));
  setTime(15800);
  audio.onplaying?.(new Event('playing'));
  expect(audio.currentTime).toBe(6.5);
  service.reset();
});

test('audio clock combines opposite offsets and ignores delayed and missing samples', async () => {
  const { AudioClock } = await import('../../src/services/roomstep/audioClock');
  const gm = new AudioClock();
  const p = new AudioClock();
  expect(p.authorityMinusLocalMs()).toBe(0);
  gm.observe(84990,85010,100000);
  p.observe(114990,115010,100000);
  p.observe(115000,115800,100790);
  expect(p.authorityMinusLocalMs(gm.serverMinusLocalMs)).toBe(-30000);
  expect(gm.authorityMinusLocalMs(p.serverMinusLocalMs)).toBe(30000);
  const legacy = new AudioClock();
  legacy.observe(0,10);
  legacy.observe(0,3000,100000);
  expect(legacy.authorityMinusLocalMs(15000)).toBe(0);
  expect(p.authorityMinusLocalMs(legacy.serverMinusLocalMs)).toBe(0);
});
