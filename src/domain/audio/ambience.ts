import type { Layer } from './bard';

export const ambienceSeconds = 17;

// A deterministic, non-musical noise loop. No stable URLs or file transfer needed.
// Each layer uses an independent seed, envelope and noise filter.
export function createAmbience(layer: Layer): Blob {
  const rate = 22050;
  const samples = rate * ambienceSeconds;
  const bytes = new ArrayBuffer(44 + samples * 2);
  const data = new DataView(bytes);
  const tag = (at: number, value: string) => {
    for (let i = 0; i < value.length; i++) data.setUint8(at + i, value.charCodeAt(i));
  };
  tag(0, 'RIFF');
  data.setUint32(4, bytes.byteLength - 8, true);
  tag(8, 'WAVEfmt ');
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, rate, true);
  data.setUint32(28, rate * 2, true);
  data.setUint16(32, 2, true);
  data.setUint16(34, 16, true);
  tag(36, 'data');
  data.setUint32(40, samples * 2, true);
  let seed = { wind: 39, rain: 137, fire: 521 }[layer];
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  let low = 0, mid = 0, pop = 0, gust = 0;
  for (let i = 0; i < samples; i++) {
    const noise = random() * 2 - 1;
    low += (noise - low) * 0.024;
    mid += (noise - mid) * 0.29;
    gust += (noise - gust) * 0.0001;
    const strength = Math.min(1.5, Math.max(0.4, 1 + gust * 65));
    if (random() < (layer === 'rain' ? 0.004 : 0.00045)) pop = random() ** 2;
    pop *= layer === 'rain' ? 0.991 : 0.975;
    const sample = layer === 'wind' ? low * strength + mid * 0.045
      : layer === 'rain' ? mid * (0.24 + pop * 0.42) + noise * 0.037
      : low * 0.51 + mid * 0.04 + pop * noise * 0.86;
    const edge = Math.min(1, i / 200, (samples - 1 - i) / 200);
    data.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sample)) * edge * 32767, true);
  }
  return new Blob([bytes], { type: 'audio/wav' });
}
