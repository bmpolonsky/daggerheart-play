// Versioned, content-bound metadata. It is an optimization hint, not proof of
// trusted origin: callers still decode and enforce their current size limits.
const tag = new TextEncoder().encode('DHP1');
const pngTag = new TextEncoder().encode('dhPv'); // private, ancillary, safe-to-copy PNG chunk
const matches = (bytes: Uint8Array, offset: number, value: Uint8Array) =>
  offset >= 0 && offset + value.length <= bytes.length && value.every((v, i) => bytes[offset + i] === v);
const fourCC = (bytes: Uint8Array, offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const concat = (...parts: Uint8Array[]) => {
  const result = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.length; }
  return result;
};
const digest = async (bytes: Uint8Array<ArrayBuffer>) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
const validWebp = (b: Uint8Array) => b.length >= 20 && fourCC(b, 0) === 'RIFF' && fourCC(b, 8) === 'WEBP' && view(b).getUint32(4, true) === b.length - 8;
const validPng = (b: Uint8Array) => b.length >= 20 && matches(b, 0, Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)) && fourCC(b, b.length - 8) === 'IEND';
function jpegMetadataEnd(b: Uint8Array) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return -1;
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff && ((b[i + 1] >= 0xe0 && b[i + 1] <= 0xef) || b[i + 1] === 0xfe)) {
    const length = view(b).getUint16(i + 2);
    if (length < 2 || i + 2 + length > b.length) return -1;
    i += 2 + length;
  }
  return i;
}
function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export async function markProcessedImage(blob: Blob, maxBytes = Infinity): Promise<Blob> {
  if (!globalThis.crypto?.subtle || !/^image\/(?:webp|png|jpeg)$/.test(blob.type) || blob.size + 48 > maxBytes) return blob;
  const b = new Uint8Array(await blob.arrayBuffer());
  let output: Uint8Array<ArrayBuffer>;
  if (blob.type === 'image/webp' && validWebp(b)) {
    const header = b.slice(0, 12);
    const chunk = new Uint8Array(40);
    chunk.set(tag); view(chunk).setUint32(4, 32, true); chunk.set(await digest(b), 8);
    view(header).setUint32(4, b.length + chunk.length - 8, true);
    output = concat(header, b.subarray(12), chunk);
  } else if (blob.type === 'image/png' && validPng(b)) {
    const chunk = new Uint8Array(48);
    view(chunk).setUint32(0, 36); chunk.set(pngTag, 4); chunk.set(tag, 8); chunk.set(await digest(b), 12);
    view(chunk).setUint32(44, crc32(chunk.subarray(4, 44)));
    output = concat(b.subarray(0, -12), chunk, b.subarray(-12));
  } else if (blob.type === 'image/jpeg') {
    const offset = jpegMetadataEnd(b);
    if (offset < 0) return blob;
    const chunk = new Uint8Array(40);
    chunk.set([0xff, 0xef, 0, 38]); chunk.set(tag, 4); chunk.set(await digest(b), 8);
    output = concat(b.subarray(0, offset), chunk, b.subarray(offset));
  } else return blob;
  return new Blob([output], { type: blob.type });
}

export async function hasProcessedImageMarker(blob: Blob): Promise<boolean> {
  if (!globalThis.crypto?.subtle || !/^image\/(?:webp|png|jpeg)$/.test(blob.type)) return false;
  const b = new Uint8Array(await blob.arrayBuffer());
  let original: Uint8Array<ArrayBuffer>;
  let expected: Uint8Array;
  if (blob.type === 'image/webp' && validWebp(b) && matches(b, b.length - 40, tag) && view(b).getUint32(b.length - 36, true) === 32) {
    original = b.slice(0, -40); view(original).setUint32(4, original.length - 8, true);
    expected = b.slice(-32);
  } else if (blob.type === 'image/png' && validPng(b) && matches(b, b.length - 56, pngTag) && matches(b, b.length - 52, tag) && view(b).getUint32(b.length - 60) === 36 && view(b).getUint32(b.length - 16) === crc32(b.subarray(-56, -16))) {
    original = concat(b.subarray(0, -60), b.subarray(-12));
    expected = b.slice(-48, -16);
  } else if (blob.type === 'image/jpeg') {
    const end = jpegMetadataEnd(b);
    const offset = end - 40;
    if (offset < 2 || !matches(b, offset, Uint8Array.of(0xff, 0xef, 0, 38)) || !matches(b, offset + 4, tag)) return false;
    original = concat(b.subarray(0, offset), b.subarray(end));
    expected = b.slice(offset + 8, end);
  } else return false;
  return matches(await digest(original), 0, expected);
}
