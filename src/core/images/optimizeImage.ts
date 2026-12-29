const WEBP_MIME_TYPE = 'image/webp';
const OPTIMIZABLE_IMAGE_TYPES = new Set(['image/jpeg', 'image/png']);

export interface OptimizedImage {
  blob: Blob;
  name: string;
  optimized: boolean;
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
  options: { maxDimension?: number; maxBytes?: number; quality?: number; resizeWebp?: boolean; failureMessage?: string } = {}
): Promise<OptimizedImage> {
  const resizeWebp = options.resizeWebp && source.type.toLowerCase() === WEBP_MIME_TYPE;
  const original = { blob: source, name, optimized: false };
  const maxBytes = options.maxBytes ?? Infinity;
  const overBudget = source.size > maxBytes;
  if (!isOptimizableImageType(source.type) && !resizeWebp && !overBudget) return original;
  const fallback = () => {
    if (options.failureMessage || overBudget) throw new Error(options.failureMessage ?? 'Не удалось сжать изображение.');
    return original;
  };
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') return fallback();

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(source);
    const maxDimension = options.maxDimension ?? 3072;
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    if (resizeWebp && scale === 1 && !overBudget) return original;
    const quality = options.quality ?? 0.84;
    const canvas = document.createElement('canvas');
    // Only byte-budgeted portraits retry, preserving resolution whenever possible.
    const attempts = [[1, quality], ...(options.maxBytes == null ? [] : [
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
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, WEBP_MIME_TYPE, attemptQuality));
      if (!blob?.size || blob.type !== WEBP_MIME_TYPE) return fallback();
      if (blob.size <= maxBytes) return { blob, name: webpFileName(name), optimized: true };
    }
    return fallback();
  } catch (error) {
    if (!options.failureMessage) console.warn('Image optimization failed; keeping the original asset.', error);
    return fallback();
  } finally {
    bitmap?.close();
  }
}
