import { expect, test } from 'vitest';
import { mp3Timing, musicBounds } from '../../src/domain/audio/mp3Gapless';

function taggedMp3() {
  const bytes = new Uint8Array(200);
  bytes.set([73, 68, 51, 4, 0, 0, 0, 0, 0, 3]);
  bytes.set([0xff, 0xf3, 0xa4, 0], 13); // MPEG-2, layer III, stereo, 24 kHz
  const xing = 13 + 21;
  bytes.set(new TextEncoder().encode('Info'), xing);
  const view = new DataView(bytes.buffer);
  view.setUint32(xing + 4, 15);
  view.setUint32(xing + 8, 2860);
  bytes.set(new TextEncoder().encode('Lavc'), xing + 120);
  bytes.set([0x24, 0x04, 0x2d], xing + 141);
  return bytes.buffer;
}

test('MP3 encoder delay and padding are removed exactly once at the decoded sample rate', () => {
  const timing = mp3Timing(taggedMp3());
  expect(timing).toEqual({ rate: 24000, frames: 1647360, delay: 576, padding: 1069 });
  expect(musicBounds(timing, 48000, 3294720)).toEqual({ start: 1152, end: 3292582 });
  expect(musicBounds(timing, 48000, 3291430)).toEqual({ start: 0, end: 3291430 });
  expect(musicBounds(timing, 44100, 3027024)).toEqual({ start: 1058, end: 1058 + Math.round(1645715 * 44100 / 24000) });
});

test('incomplete tags and ambiguous lengths leave the entire recording intact', () => {
  const bytes = taggedMp3();
  for (let i = 0; i < 178; ++i) expect(mp3Timing(bytes.slice(0, i))).toBeUndefined();
  expect(musicBounds(mp3Timing(bytes), 48000, 3293000)).toEqual({ start: 0, end: 3293000 });
  new Uint8Array(bytes).fill(0);
  expect(musicBounds(mp3Timing(bytes), 44100, 200)).toEqual({ start: 0, end: 200 });
});
