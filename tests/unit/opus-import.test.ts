import { expect, test } from 'vitest';
import { losslessInfo, optimizeAudio } from '../../src/core/audio/optimizeAudio';
import { webmOpus } from '../../src/core/audio/webm';
import { silentFile } from '../e2e/silent-file';

test('bounds PCM expansion using declared frames, channel count and rate before decoding', () => {
  const wav = silentFile('test', 12).buffer;
  const header = () => Uint8Array.from(wav.subarray(0, 44)).buffer;
  expect(losslessInfo(header(), wav.length)).toBeUndefined(); // 8 kHz
  wav.writeUInt32LE(48000, 24);
  wav.writeUInt32LE(48000, 28);
  expect(losslessInfo(header(), wav.length)).toEqual({ channels: 1, seconds: 2 });
  expect(losslessInfo(header(), wav.length - 1)).toBeUndefined();
  wav.writeUInt16LE(85, 20); // MPEG in a wave container
  expect(losslessInfo(header(), wav.length)).toBeUndefined();
  const flac = new ArrayBuffer(42);
  const v = new DataView(flac);
  v.setUint32(0, 0x664c6143);
  v.setUint32(4, 0x80000022);
  v.setUint32(18, (44100 << 12) | (1 << 9) | (15 << 4));
  for (const seconds of [0, 180, 181]) {
    v.setUint32(22, 44100 * seconds);
    expect(losslessInfo(flac, 1234567)).toEqual(seconds === 180 ? { channels: 2, seconds } : undefined);
  }
});

test('cancelled optimization returns the exact original', async () => {
  const file = new File([new Uint8Array(320000)], 'original.wav', { type: 'audio/wav' });
  expect(await optimizeAudio(file, AbortSignal.abort())).toBe(file);
});

test('WebM accounts for Opus pre-skip and the final partial packet', () => {
  const head = Uint8Array.of(...new TextEncoder().encode('OpusHead'), 1, 2, 56, 1, 128, 187, 0, 0, 0, 0, 0);
  const packets = [Uint8Array.of(252, 255, 254), Uint8Array.of(252, 255, 254)];
  const webm = Buffer.from(webmOpus(head, packets, 960, 2));
  expect(webm.readUInt32BE()).toBe(0x1a45dfa3);
  expect(webm.includes('A_OPUS')).toBe(true);
  expect(webm.includes(Buffer.from('56aa83632ea0', 'hex'))).toBe(true); // 312 samples
  expect(webm.includes(Buffer.from('75a28400cdfe60', 'hex'))).toBe(true); // 648 samples
  expect(() => webmOpus(head, packets, 1920, 2)).toThrow();
  expect(() => webmOpus(head, packets, 960, 1)).toThrow();
});
