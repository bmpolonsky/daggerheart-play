// Single audio track, 20 ms Opus packets. Matroska uses big-endian integers,
// EBML variable-length element sizes and nanoseconds for delay and padding.
type Bytes = Uint8Array<ArrayBuffer>;

function integer(n: number, width = 1): Bytes {
  while (n >= 256 ** width) width++;
  const out = new Uint8Array(width);
  for (let i = width - 1; i >= 0; i--) {
    out[i] = n;
    n = Math.floor(n / 256);
  }
  return out;
}

function join(...items: Bytes[]): Bytes {
  const out = new Uint8Array(items.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const item of items) {
    out.set(item, offset);
    offset += item.length;
  }
  return out;
}

function prefix(id: number, size: number) {
  let mark = 128;
  while (size >= mark - 1) mark *= 128;
  return join(integer(id), integer(mark + size));
}

function element(id: number, ...parts: (string | number | Bytes)[]): Bytes {
  const bytes = parts.map(p => typeof p === 'number' ? integer(p)
    : typeof p === 'string' ? new TextEncoder().encode(p) : p);
  const size = bytes.reduce((n, b) => n + b.length, 0);
  return join(prefix(id, size), ...bytes);
}

function float(n: number): Bytes {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, n);
  return b;
}

export function webmOpus(head: Bytes, packets: Bytes[], frames: number, channels: number): Blob {
  if (new TextDecoder().decode(head.subarray(0, 8)) !== 'OpusHead' || head[9] !== channels || head[18] !== 0)
    throw Error('Unsupported Opus header');
  const delay = head[10] + 256 * head[11];
  const padding = packets.length * 960 - frames - delay;
  if (!delay || padding < 0 || padding >= 960) throw Error('Unexpected Opus duration');
  const ns = (samples: number) => Math.round(samples * 1e9 / 48000);
  const header = element(0x1a45dfa3, element(0x4286, 1), element(0x42f7, 1), element(0x42f2, 4),
    element(0x42f3, 8), element(0x4282, 'webm'), element(0x4287, 4), element(0x4285, 2));
  const info = element(0x1549a966, element(0x2ad7b1, 1000000), element(0x4489, float(frames / 48)),
    element(0x4d80, 'Play'), element(0x5741, 'Play'));
  const tracks = element(0x1654ae6b, element(0xae, element(0xd7, 1), element(0x73c5, 1), element(0x83, 2),
    element(0x86, 'A_OPUS'), element(0x63a2, head), element(0x56aa, ns(delay)), element(0x56bb, 80000000),
    element(0xe1, element(0xb5, float(48000)), element(0x9f, channels))));
  const cuesId = 0x1c53bb6b;
  const seek = (offset: number) => element(0x114d9b74,
    element(0x4dbb, element(0x53ab, cuesId), element(0x53ac, integer(offset, 4))));
  const clusters: Bytes[] = [];
  const cues: Bytes[] = [];
  let offset = seek(0).length + info.length + tracks.length;
  for (let start = 0; start < packets.length; start += 50) {
    const blocks = packets.slice(start, start + 50).map((packet, i) => {
      const time = i * 20;
      if (padding && start + i === packets.length - 1) {
        // DiscardPadding is signed. Leading zero prevents a negative value.
        return element(0xa0, element(0xa1, 0x81, integer(time, 2), 0, packet),
          element(0x75a2, 0, ns(padding)));
      }
      return element(0xa3, 0x81, integer(time, 2), 0x80, packet);
    });
    const cluster = element(0x1f43b675, element(0xe7, start * 20), ...blocks);
    cues.push(element(0xbb, element(0xb3, start * 20), element(0xb7, element(0xf7, 1), element(0xf1, offset))));
    clusters.push(cluster);
    offset += cluster.length;
  }
  const index = element(cuesId, ...cues);
  return new Blob([header, prefix(0x18538067, offset + index.length), seek(offset), info, tracks, ...clusters, index],
    { type: 'audio/webm' });
}
