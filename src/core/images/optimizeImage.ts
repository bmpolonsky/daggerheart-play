const WEBP_MIME_TYPE = 'image/webp';
const OPTIMIZABLE_IMAGE_TYPES = new Set(['image/jpeg', 'image/png']);

// One normal encoding pass. The byte ceiling is a safety guard, not a
// quality target: unusually heavy images are rejected rather than blurred.
export const STANDARD_IMAGE_OPTIMIZATION = {
  maxDimension: 1600,
  maxBytes: 3 * 1024 * 1024,
  quality: 0.8,
  resizeWebp: true,
  reencodeWebp: true,
  singlePass: true,
  failureMessage: 'Не удалось обработать изображение до 3 МиБ. Выберите менее тяжёлый файл.'
} as const;

export interface OptimizedImage {
  blob: Blob;
  name: string;
  optimized: boolean;
  /** A decoded image accepted by the encoding policy, even if retaining the original was smaller. */
  normalized?: true;
  width?: number;
  height?: number;
}

export function isOptimizableImageType(mimeType: string): boolean {
  return OPTIMIZABLE_IMAGE_TYPES.has(mimeType.toLowerCase());
}

export function webpFileName(name: string): string {
  const trimmed = name.trim() || 'image';
  return `${trimmed.replace(/\.[^.]+$/, '')}.webp`;
}

export async function optimizeImageForStorage(
  source: Blob,
  name: string,
  options: { maxDimension?: number; maxBytes?: number; quality?: number; resizeWebp?: boolean; reencodeWebp?: boolean; singlePass?: boolean; flattenGif?: boolean; failureMessage?: string; knownOptimized?: boolean; legacyThresholdBytes?: number } = {}
): Promise<OptimizedImage> {
  const resizeWebp = options.resizeWebp && source.type.toLowerCase() === WEBP_MIME_TYPE;
  const original = { blob: source, name, optimized: false };
  const maxBytes = options.maxBytes ?? Infinity;
  const overBudget = source.size > maxBytes;
  if (!isOptimizableImageType(source.type) && !resizeWebp && !(options.flattenGif && source.type === 'image/gif') && !overBudget) return original;
  const fallback = () => {
    if (options.failureMessage || overBudget) throw new Error(options.failureMessage ?? 'Не удалось сжать изображение.');
    return original;
  };
  // Non-rendering consumers can store bounded fixture/asset bytes without a canvas.
  if (typeof document === 'undefined' && options.singlePass && !overBudget) return original;
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') return fallback();

  let bitmap: ImageBitmap | null = null;
  try {
    // A canvas would silently reduce an animated WebP to one still frame.
    let animatedWebp = false;
    if (resizeWebp) {
      const header = new Uint8Array(await source.slice(0, 21).arrayBuffer());
      if (header.length === 21 && String.fromCharCode(...header.slice(12, 16)) === 'VP8X' && (header[20] & 0x02)) {
        if (overBudget || (options.failureMessage && !options.singlePass)) throw new Error('Анимированный WebP нельзя безопасно сжать.');
        // Older small animations can be accepted byte-for-byte after checking
        // their dimensions, but never pass through a still-image encoder.
        if (options.legacyThresholdBytes === undefined) return original;
        animatedWebp = true;
      }
    }
    bitmap = await createImageBitmap(source);
    const maxDimension = options.maxDimension ?? 3072;
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    const acceptedOriginal = () => ({ ...original, normalized: true as const, width: bitmap!.width, height: bitmap!.height });
    if (scale === 1 && !overBudget && (options.knownOptimized ||
        (options.legacyThresholdBytes !== undefined && source.size <= options.legacyThresholdBytes))) return acceptedOriginal();
    if (animatedWebp || (scale === 1 && !overBudget && resizeWebp && !options.reencodeWebp)) return original;
    const quality = options.quality ?? 0.84;
    const canvas = document.createElement('canvas');
    let encoding = WEBP_MIME_TYPE;
    // Byte-budgeted imports retry, preserving resolution whenever possible.
    const attempts = [[1, quality], ...(options.singlePass || options.maxBytes == null ? [] : [
      [1, Math.min(quality, 0.72)], [1, Math.min(quality, 0.60)],
      [0.75, Math.min(quality, 0.72)], [0.5, Math.min(quality, 0.72)]
    ])];
    for (const [sizeFactor, attemptQuality] of attempts) {
      const width = Math.max(1, Math.round(bitmap.width * scale * sizeFactor));
      const height = Math.max(1, Math.round(bitmap.height * scale * sizeFactor));
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) return fallback();
      context.drawImage(bitmap, 0, 0, width, height);
      const encode = () => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, encoding, attemptQuality));
      let blob = await encode();
      if (!blob?.size) return fallback();
      // Some Safari builds decode WebP but encode PNG when WebP is requested.
      // For capped uploads use a supported encoder, without discarding alpha
      // or silently sending the oversized source.
      if (encoding === WEBP_MIME_TYPE && blob.type === 'image/png' && options.maxBytes != null) {
        if (!options.singlePass && resizeWebp && scale === 1 && !overBudget) return acceptedOriginal();
        const pixels = context.getImageData(0, 0, width, height).data;
        encoding = 'image/jpeg';
        for (let index = 3; index < pixels.length; index += 4) {
          if (pixels[index] !== 255) { encoding = 'image/png'; break; }
        }
        if (encoding === 'image/jpeg') blob = await encode();
      }
      if (!blob?.size || blob.type !== encoding) return fallback();
      if (options.legacyThresholdBytes !== undefined && scale === 1 && !overBudget && blob.size >= source.size) return acceptedOriginal();
      if (blob.size <= maxBytes) {
        if (resizeWebp && scale === 1 && !overBudget && blob.size >= source.size) return acceptedOriginal();
        const outputName = webpFileName(name).replace(/\.webp$/, encoding === 'image/jpeg' ? '.jpg' : encoding === 'image/png' ? '.png' : '.webp');
        return { blob, name: outputName, optimized: true, normalized: true, width, height };
      }
    }
    return fallback();
  } catch (error) {
    if (!options.failureMessage) console.warn('Image optimization failed; keeping the original asset.', error);
    return fallback();
  } finally {
    bitmap?.close();
  }
}
