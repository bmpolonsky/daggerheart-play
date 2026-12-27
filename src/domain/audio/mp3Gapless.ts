// Xing/Info frame counts omit the tag frame. The LAME extension stores two
// 12-bit counts in samples at the encoded rate, before any resampling.
export interface Mp3Timing {
  rate: number;
  frames: number;
  delay: number;
  padding: number;
}

export function mp3Timing(bytes: ArrayBuffer): Mp3Timing | undefined {
  const b = new Uint8Array(bytes);
  const view = new DataView(bytes);
  const text = (i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
  let start = 0;
  if (text(0, 3) === 'ID3') {
    if (b.length < 10 || b.subarray(6, 10).some(v => v > 127)) return;
    start = 10 + b.subarray(6, 10).reduce((a, v) => a * 128 + v, 0);
    if (b[3] === 4 && (b[5] & 16)) start += 10;
  }
  if (start + 4 > b.length || b[start] !== 255 || (b[start + 1] & 0xe6) !== 0xe2) return;
  const version = (b[start + 1] >> 3) & 3;
  const rateIndex = (b[start + 2] >> 2) & 3;
  if (version === 1 || rateIndex === 3) return;
  const mpeg1 = version === 3;
  const rate = [44100, 48000, 32000][rateIndex] / (mpeg1 ? 1 : version === 2 ? 2 : 4);
  const mono = (b[start + 3] >> 6) === 3;
  const xing = start + 4 + (mpeg1 ? mono ? 17 : 32 : mono ? 9 : 17);
  if (xing + 12 > b.length || !['Xing', 'Info'].includes(text(xing, 4))) return;
  const flags = view.getUint32(xing + 4);
  if (!(flags & 1) || flags > 15) return;
  const frames = view.getUint32(xing + 8) * (mpeg1 ? 1152 : 576);
  const tag = xing + 12 + (flags & 2 ? 4 : 0) + (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0);
  if (tag + 24 > b.length || !['LAME', 'Lavc', 'Lavf'].includes(text(tag, 4))) return;
  const delay = b[tag + 21] * 16 + (b[tag + 22] >> 4);
  const padding = (b[tag + 22] & 15) * 256 + b[tag + 23];
  if (delay + padding >= frames || delay === 4095 || padding === 4095) return;
  return { rate, frames, delay, padding };
}

export function musicBounds(timing: Mp3Timing | undefined, sampleRate: number, length: number) {
  // Chromium usually removes both fields. Only compensate a demonstrably
  // untrimmed decode, never infer a cut from quiet samples or the file name.
  if (timing) {
    const scale = sampleRate / timing.rate;
    const samples = Math.round((timing.frames - timing.delay - timing.padding) * scale);
    if (Math.abs(timing.frames * scale - length) <= 1 && length - samples > 1) {
      const start = Math.round(timing.delay * scale);
      if (samples > 0 && start + samples <= length) return { start, end: start + samples };
    }
  }
  return { start: 0, end: length };
}
