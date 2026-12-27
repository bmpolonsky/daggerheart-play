// Decode only bounded, known lossless sources. The size of a compressed FLAC
// alone says very little about the size of the PCM it expands to.
const maxSeconds = 30 * 60;

export function losslessInfo(bytes: ArrayBuffer, fileSize: number) {
  const view = new DataView(bytes);
  if (view.byteLength < 42) return;
  let pcm: { offset: number; stride: number; float: boolean } | undefined;
  let channels: number, sourceRate: number, frames: number;
  if (view.getUint32(0) === 0x664c6143 && (view.getUint32(4) & 0x7fffffff) === 34) {
    // FLAC STREAMINFO: sample rate (20), channels minus one (3), depth (5), sample count (36).
    const format = view.getUint32(18);
    channels = ((format >>> 9) & 7) + 1;
    sourceRate = format >>> 12;
    frames = (format & 15) * 2 ** 32 + view.getUint32(22);
  } else if (view.getUint32(0) === 0x52494646 && view.getUint32(8) === 0x57415645) {
    let offset = 12;
    let stride = 0;
    let count = 0;
    let float = false;
    channels = sourceRate = 0;
    while (offset + 8 <= view.byteLength) {
      const tag = view.getUint32(offset);
      const length = view.getUint32(offset + 4, true);
      offset += 8;
      if (offset + length > fileSize) return;
      if (tag === 0x666d7420) {
        if (length < 16 || offset + length > view.byteLength || ![1, 3].includes(view.getUint16(offset, true))) return;
        float = view.getUint16(offset, true) === 3;
        channels = view.getUint16(offset + 2, true);
        sourceRate = view.getUint32(offset + 4, true);
        stride = view.getUint16(offset + 12, true);
        if (stride * 8 !== channels * view.getUint16(offset + 14, true)) return;
      }
      if (tag === 0x64617461) { count = length; break; }
      offset += length + length % 2;
    }
    if (float ? stride !== channels * 4 : ![1, 2, 3, 4].includes(stride / channels)) return;
    pcm = { offset, stride, float };
    frames = count / stride;
  } else return;
  if (![1, 2].includes(channels) || sourceRate < 24000 || sourceRate > 96000 ||
      !Number.isInteger(frames) || frames < sourceRate || frames > maxSeconds * sourceRate) return;
  return { channels, seconds: frames / sourceRate, frames, sourceRate, pcm };
}

export type LosslessInfo = NonNullable<ReturnType<typeof losslessInfo>>;
