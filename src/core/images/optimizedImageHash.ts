import { STANDARD_IMAGE_OPTIMIZATION } from './optimizeImage';

/** Optional catalog hint, never part of a file or used as its ID. */
export async function optimizedImageSha256(blob: Blob): Promise<string | undefined> {
  if (!globalThis.crypto?.subtle || !/^image\/(?:webp|png|jpeg)$/i.test(blob.type) || !blob.size || blob.size > STANDARD_IMAGE_OPTIMIZATION.maxBytes) return;
  try {
    const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    // Unavailable hashing must not prevent a normal image upload.
    return;
  }
}
