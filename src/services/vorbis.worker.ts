import { StbVorbis } from 'stb-vorbis';

self.onmessage = async ({ data }: MessageEvent<ArrayBuffer>) => {
  try {
    await StbVorbis.ready;
    const decoded = StbVorbis.decode(data);
    self.postMessage(decoded, { transfer: decoded.channels.map(c => c.buffer) });
  } catch {
    self.postMessage(null);
  }
};
