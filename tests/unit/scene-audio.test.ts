import { test } from "vitest";
import assert from "node:assert/strict";
import { createSceneTableState } from "../../src/domain/rules/factories";
import {
  createSceneMusicState,
  effectiveSceneMusicPosition,
  pauseSceneMusic,
  playSceneMusic,
  setSceneMusicTrack,
  setSceneMusicDeliveryMode,
  setSceneMusicVolume,
  stopSceneMusic
} from "../../src/domain/audio/sceneAudio";
import { createTableScene } from "../../src/domain/tabletop/factories";
import { resetAllStores, sceneTableStore } from "../../src/stores/gameStores";
import { sceneTableService } from "../../src/services/serviceRegistry";
import { AudioService } from "../../src/services/AudioService";
import { createFakeSceneAudioElement } from "./helpers";
import { migratePersistedState } from '../../src/domain/migrations/persistedState';
import { snapshotPersistedState } from '../../src/stores/persistedState';

test('scene music helpers normalize track, playback position and volume', () => {
  const base = createSceneMusicState({ sourceUrl: ' https://cdn.example.com/scene.mp3 ', volume: 2, position: -10, updatedAt: '2026-05-24T10:00:00.000Z' });
  assert.equal(base.sourceUrl, 'https://cdn.example.com/scene.mp3');
  assert.equal(base.volume, 1);
  assert.equal(base.position, 0);
  assert.equal(base.deliveryMode, 'download');

  const changed = setSceneMusicTrack(base, { sourceUrl: 'https://cdn.example.com/forest.mp3', title: 'Forest' }, '2026-05-24T10:00:01.000Z');
  assert.equal(changed.playing, false);
  assert.equal(changed.position, 0);
  assert.equal(changed.revision, base.revision + 1);

  const localTrack = setSceneMusicTrack(changed, { assetId: 'asset-music-1', sourceUrl: '', title: 'Local Forest' }, '2026-05-24T10:00:01.500Z');
  assert.equal(localTrack.assetId, 'asset-music-1');
  assert.equal(localTrack.sourceUrl, '');
  assert.equal(playSceneMusic(localTrack, '2026-05-24T10:00:01.750Z').playing, true);
  assert.equal(setSceneMusicDeliveryMode(localTrack, 'broadcast').deliveryMode, 'broadcast');

  const playing = playSceneMusic(changed, '2026-05-24T10:00:02.000Z');
  assert.equal(playing.playing, true);
  assert.equal(effectiveSceneMusicPosition(playing, Date.parse('2026-05-24T10:00:07.500Z')), 5.5);

  const paused = pauseSceneMusic(playing, '2026-05-24T10:00:08.000Z');
  assert.equal(paused.playing, false);
  assert.equal(paused.position, 6);
  assert.equal(setSceneMusicVolume(paused, -1).volume, 0);
  assert.equal(stopSceneMusic(playing).position, 0);
});

test('scene table factory backfills scene music for older snapshots', () => {
  const legacyScene = createTableScene({ id: 'scene-old', name: 'Old scene' });
  const { music: _music, ...sceneWithoutMusic } = legacyScene;
  const state = createSceneTableState({
    activeSceneId: 'scene-old',
    liveSceneId: 'scene-old',
    scenes: { 'scene-old': sceneWithoutMusic as typeof legacyScene },
    sceneOrder: ['scene-old']
  });

  assert.equal(state.scenes['scene-old'].music.sourceUrl, '');
  assert.equal(state.scenes['scene-old'].music.playing, false);
  assert.equal(state.scenes['scene-old'].music.deliveryMode, 'download');
});

test('scene table persists the session music delivery preference and reads legacy scene settings', () => {
  resetAllStores();
  const sceneId = sceneTableStore.get().liveSceneId;
  sceneTableService.setSceneMusicDeliveryMode('broadcast');
  assert.equal(sceneTableStore.get().musicDeliveryMode, 'broadcast');
  const roundTripped = createSceneTableState(sceneTableStore.get());
  assert.equal(roundTripped.musicDeliveryMode, 'broadcast');

  const legacyState = createSceneTableState({
    activeSceneId: sceneId,
    liveSceneId: sceneId,
    scenes: {
      [sceneId]: createTableScene({
        ...sceneTableStore.get().scenes[sceneId],
        music: createSceneMusicState({ deliveryMode: 'broadcast' })
      })
    },
    sceneOrder: [sceneId],
    musicDeliveryMode: undefined
  });
  assert.equal(legacyState.musicDeliveryMode, 'broadcast');
});

test('current save files without a session preference inherit the legacy live-scene mode', () => {
  resetAllStores();
  const snapshot = snapshotPersistedState();
  const sceneId = snapshot.sceneTable.liveSceneId;
  const legacySnapshot = {
    ...snapshot,
    sceneTable: {
      ...snapshot.sceneTable,
      scenes: {
        ...snapshot.sceneTable.scenes,
        [sceneId]: createTableScene({
          ...snapshot.sceneTable.scenes[sceneId],
          music: createSceneMusicState({ deliveryMode: 'broadcast' })
        })
      }
    }
  };
  delete (legacySnapshot.sceneTable as Partial<typeof legacySnapshot.sceneTable>).musicDeliveryMode;

  assert.equal(migratePersistedState(legacySnapshot).sceneTable.musicDeliveryMode, 'broadcast');
});

test('publishing a scene carries active scene music playback to the next scene track', () => {
  resetAllStores();
  const firstSceneId = sceneTableStore.get().liveSceneId;
  sceneTableService.setSceneMusicTrack(firstSceneId, { sourceUrl: 'https://cdn.example.com/first.mp3', title: 'First' });
  sceneTableService.playSceneMusic(firstSceneId);

  const secondScene = sceneTableService.createScene({
    name: 'Second scene',
    music: createSceneMusicState({ sourceUrl: 'https://cdn.example.com/second.mp3', title: 'Second' })
  });

  assert.equal(sceneTableService.publishScene(secondScene.id), true);
  assert.equal(sceneTableStore.get().scenes[secondScene.id].music.playing, true);

  sceneTableService.stopSceneMusic(secondScene.id);
  const thirdScene = sceneTableService.createScene({
    name: 'Third scene',
    music: createSceneMusicState({ sourceUrl: 'https://cdn.example.com/third.mp3', title: 'Third' })
  });

  assert.equal(sceneTableService.publishScene(thirdScene.id), true);
  assert.equal(sceneTableStore.get().scenes[thirdScene.id].music.playing, false);
});

test('audio service attempts scene music playback and exposes autoplay block for retry', async () => {
  const audio = new AudioService();
  const fakeAudio = createFakeSceneAudioElement([
    new DOMException('Autoplay blocked', 'NotAllowedError'),
    undefined
  ]);

  audio.attachSceneAudioElement(fakeAudio.element);
  await audio.syncSceneMusic(createSceneMusicState({
    sourceUrl: 'https://cdn.example.com/battle.mp3',
    title: 'Battle',
    playing: true
  }));

  assert.equal(fakeAudio.playCalls(), 1);
  assert.equal(fakeAudio.element.getAttribute('src'), 'https://cdn.example.com/battle.mp3');
  assert.equal(audio.audio$.get().sceneAudioStatus, 'blocked');

  await audio.unlockSceneAudio();

  assert.equal(fakeAudio.playCalls(), 2);
  assert.equal(audio.audio$.get().sceneAudioStatus, 'playing');
  assert.equal(audio.audio$.get().sceneAudioUnlocked, true);

  await audio.syncSceneMusic(createSceneMusicState({
    sourceUrl: 'https://cdn.example.com/battle.mp3',
    title: 'Battle',
    playing: true,
    volume: 0.35
  }));

  assert.equal(fakeAudio.playCalls(), 2);
  assert.equal(fakeAudio.element.volume, 0.35);
});

test('audio service seeks to the live position when a delayed scene asset becomes available', async () => {
  const audio = new AudioService();
  const fakeAudio = createFakeSceneAudioElement([undefined]);
  audio.attachSceneAudioElement(fakeAudio.element);
  const startedAt = new Date(Date.now() - 4_000).toISOString();

  await audio.syncSceneMusic(createSceneMusicState({
    assetId: 'delayed-music',
    sourceUrl: 'blob:http://localhost/delayed-music',
    title: 'Delayed',
    playing: true,
    position: 3,
    startedAt
  }));

  assert.ok(fakeAudio.element.currentTime >= 6.5, `expected delayed playback near 7s, got ${fakeAudio.element.currentTime}`);
  assert.equal(audio.audio$.get().sceneAudioStatus, 'playing');
});

test('late join starts in the current loop and stop rewinds even within the drift tolerance', async () => {
  const audio = new AudioService();
  const { element } = createFakeSceneAudioElement([undefined]);
  Object.defineProperty(element, 'duration', { value: 10 });
  audio.attachSceneAudioElement(element);
  const playing = createSceneMusicState({ sourceUrl: 'blob:sample', playing: true, position: 24 });
  await audio.syncSceneMusic(playing);
  assert.ok(Math.abs(element.currentTime - 4) < 0.5);
  element.currentTime = 0.8;
  await audio.syncSceneMusic(stopSceneMusic(playing));
  assert.equal(element.currentTime, 0);
  assert.equal(element.paused, true);
});
