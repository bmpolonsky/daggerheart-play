import type { LosslessInfo } from './lossless';
import { webmOpus } from './webm';

// FLAC frame sync can occur in the audio payload. Only split where the
// previous complete frame (including its checksum) has a zero CRC-16.
const crc = Uint16Array.from({ length: 256 }, (_, i) => {
  let value = i << 8;
  for (let bit = 0; bit < 8; bit++) value = (value << 1) ^ (value & 0x8000 ? 0x8005 : 0);
  return value;
});

async function* flacPackets(file: File) {
  let offset = 4;
  for (;;) {
    const header = new DataView(await file.slice(offset, offset + 4).arrayBuffer());
    offset += 4 + (header.getUint32(0) & 0xffffff);
    if (header.getUint8(0) & 128) break;
    if (offset > 16 * 1024 * 1024) throw Error('Excessive FLAC metadata');
  }
  let tail = new Uint8Array();
  while (offset < file.size) {
    const part = await file.slice(offset, offset + 512 * 1024).arrayBuffer();
    offset += part.byteLength;
    const bytes = new Uint8Array(tail.length + part.byteLength);
    bytes.set(tail);
    bytes.set(new Uint8Array(part), tail.length);
    let start = 0, sum = 0;
    for (let i = 0; i < bytes.length; i++) {
      if (i > start && !sum && bytes[i] === 255 && (bytes[i + 1] & 0xfe) === 0xf8) {
        yield bytes.subarray(start, i);
        start = i;
      }
      sum = ((sum << 8) & 0xffff) ^ crc[(sum >> 8) ^ bytes[i]];
    }
    tail = bytes.slice(start);
    if (tail.length > 512 * 1024 || (offset === file.size && sum)) throw Error('Invalid FLAC frame');
  }
  if (tail.length) yield tail;
}

async function readFlac(file: File, info: LosslessInfo, push: (audio: AudioData) => void, drain: () => Promise<void>) {
  const description = await file.slice(8, 42).arrayBuffer();
  const blockSize = new DataView(description).getUint16(2);
  let count = 0;
  const decoder = new AudioDecoder({ output: push, error() { /* flush rejects */ } });
  try {
    decoder.configure({ codec: 'flac', sampleRate: info.sourceRate, numberOfChannels: info.channels, description });
    for await (const data of flacPackets(file)) {
      decoder.decode(new EncodedAudioChunk({ data, type: 'key', timestamp: Math.round(count * blockSize * 1e6 / info.sourceRate) }));
      if (++count % 16 === 0) {
        await decoder.flush();
        await drain();
      }
    }
    await decoder.flush();
  } finally {
    if (decoder.state !== 'closed') decoder.close();
  }
}

async function readWave(file: File, info: LosslessInfo, push: (audio: AudioData) => void, drain: () => Promise<void>) {
  const { offset, stride, float } = info.pcm!;
  const { sourceRate, channels, frames } = info;
  const width = stride / channels;
  const format = float ? 'f32' : width === 1 ? 'u8' : width === 2 ? 's16' : 's32';
  for (let start = 0; start < frames; start += 8192) {
    const numberOfFrames = Math.min(8192, frames - start);
    const pos = offset + stride * start;
    const bytes = await file.slice(pos, pos + numberOfFrames * stride).arrayBuffer();
    // WebCodecs has no packed 24-bit PCM format.
    let data = bytes;
    if (width === 3) {
      const input = new Uint8Array(bytes);
      const pcm = new Int32Array(numberOfFrames * channels);
      for (let n = 0; n < pcm.length; n++) pcm[n] = input[3*n] << 8 | input[3*n+1] << 16 | input[3*n+2] << 24;
      data = pcm.buffer;
    }
    push(new AudioData({ data, format, numberOfFrames, numberOfChannels: channels,
      sampleRate: sourceRate, timestamp: Math.round(start * 1e6 / sourceRate) }));
    await drain();
  }
}

async function encode(file: File, info: LosslessInfo) {
  const { channels, sourceRate, frames } = info;
  const config = { codec: 'opus', sampleRate: sourceRate, numberOfChannels: channels, bitrate: channels === 2 ? 160000 : 96000 };
  if (!(await AudioEncoder.isConfigSupported(config)).supported) throw Error('No Opus');
  const packets: Uint8Array<ArrayBuffer>[] = [];
  let head: Uint8Array<ArrayBuffer> | undefined;
  let wake: (() => void) | undefined;
  let read = 0, lastReport = 0, failed = false;
  const encoder = new AudioEncoder({
    output(chunk, metadata) {
      const desc = metadata?.decoderConfig?.description;
      if (desc) {
        const header = ArrayBuffer.isView(desc) ? new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength) : new Uint8Array(desc);
        head = header.slice();
      }
      if (chunk.duration !== 20000 || packets.length > info.seconds * 50 + 2) failed = true;
      const bytes = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      packets.push(bytes);
    },
    error() { failed = true; wake?.(); }
  });
  function push(audio: AudioData) {
    try {
      read += audio.numberOfFrames;
      if (audio.numberOfChannels !== channels || audio.sampleRate !== sourceRate || read > frames) failed = true;
      if (!failed) encoder.encode(audio);
    } catch { failed = true; } finally { audio.close(); }
  }
  async function drain() {
    if (failed) throw Error('Unexpected audio format');
    if (encoder.encodeQueueSize > 8) await new Promise<void>(resolve => {
      wake = resolve;
      encoder.ondequeue = () => { if (encoder.encodeQueueSize <= 4) resolve(); };
    });
    const now = performance.now();
    if (read === frames || now - lastReport >= 100) {
      self.postMessage(read / frames);
      lastReport = now;
    }
  }
  try {
    encoder.configure(config);
    await (info.pcm ? readWave : readFlac)(file, info, push, drain);
    if (read !== frames || failed) throw Error('Incomplete audio');
    // Give the native resampler a final packet of lookahead. Mux only the
    // packets needed for the exact source timeline plus the codec delay.
    if (sourceRate !== 48000) {
      const tail = new AudioData({ format: 'f32', sampleRate: sourceRate, numberOfChannels: channels,
        numberOfFrames: Math.ceil(sourceRate / 50), timestamp: Math.round(info.seconds * 1e6),
        data: new Float32Array(Math.ceil(sourceRate / 50) * channels) });
      try { encoder.encode(tail); } finally { tail.close(); }
    }
    await encoder.flush();
    if (!head || failed) throw Error('Encoding failed');
    const samples = Math.round(info.seconds * 48000);
    const count = Math.ceil((samples + head[10] + 256 * head[11]) / 960);
    if (packets.length > count && sourceRate !== 48000) packets.length = count;
    return webmOpus(head, packets, samples, channels);
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
}

self.onmessage = async ({ data }) => {
  try { self.postMessage(await encode(data.file, data.info)); }
  catch { self.postMessage(null); }
};
