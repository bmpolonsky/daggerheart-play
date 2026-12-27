import { webmOpus } from './webm';

async function encode(planes: Float32Array[], bitrate: number) {
  const frames = planes[0].length;
  const channels = planes.length;
  const config: AudioEncoderConfig = { codec: 'opus', sampleRate: 48000, numberOfChannels: channels, bitrate };
  if (!(await AudioEncoder.isConfigSupported(config)).supported) throw Error('No Opus');
  const packets: Uint8Array<ArrayBuffer>[] = [];
  let head: Uint8Array<ArrayBuffer> | undefined;
  let wake: (() => void) | undefined;
  const encoder = new AudioEncoder({
    output(chunk, metadata) {
      const desc = metadata?.decoderConfig?.description;
      if (desc) {
        const header = ArrayBuffer.isView(desc) ? new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength) : new Uint8Array(desc);
        head = header.slice();
      }
      const bytes = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      packets.push(bytes);
    },
    error() { wake?.(); }
  });
  try {
    encoder.configure(config);
    for (let start = 0; start < frames; start += 4800) {
      const count = Math.min(frames - start, 4800);
      const data = new Float32Array(count * channels);
      planes.forEach((plane, i) => data.set(plane.subarray(start, start + count), i * count));
      const audio = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: count,
        numberOfChannels: channels, timestamp: Math.round(start * 1e6 / 48000), data });
      try { encoder.encode(audio); } finally { audio.close(); }
      if (encoder.encodeQueueSize > 8) await new Promise<void>(resolve => {
        wake = resolve;
        encoder.ondequeue = () => resolve();
      });
    }
    await encoder.flush();
    if (!head) throw Error('Encoding failed');
    return webmOpus(head, packets, frames, channels);
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
}

self.onmessage = async ({ data }) => {
  try {
    const result = await encode(data.planes, data.bitrate);
    self.postMessage(result, { transfer: [result.buffer] });
  } catch {
    self.postMessage(null);
  }
};
