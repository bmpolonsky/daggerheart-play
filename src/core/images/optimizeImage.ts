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
  options: { maxDimension?: number; quality?: number; resizeWebp?: boolean; failureMessage?: string } = {}
): Promise<OptimizedImage> {
  const resizeWebp = options.resizeWebp && source.type.toLowerCase() === WEBP_MIME_TYPE;
  const original = { blob: source, name, optimized: false };
  if (!isOptimizableImageType(source.type) && !resizeWebp) return original;
  const fallback = () => {
    if (options.failureMessage) throw new Error(options.failureMessage);
    return original;
  };
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') return fallback();

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(source);
    const maxDimension = options.maxDimension ?? 3072;
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    if (resizeWebp && scale === 1) return original;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return fallback();
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, WEBP_MIME_TYPE, options.quality ?? 0.84));
    if (!blob?.size || blob.type !== WEBP_MIME_TYPE) return fallback();
    return { blob, name: webpFileName(name), optimized: true };
  } catch (error) {
    if (!options.failureMessage) console.warn('Image optimization failed; keeping the original asset.', error);
    return fallback();
  } finally {
    bitmap?.close();
  }
}
