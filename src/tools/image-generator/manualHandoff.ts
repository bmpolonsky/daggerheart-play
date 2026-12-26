import { compileImagePrompt, type ImagePromptInput, type ImageSize } from './prompt';

const dimensions: Record<ImageSize, string> = {
  '1536x1024': 'landscape (3:2)', '1024x1024': 'square (1:1)', '1024x1536': 'portrait (2:3)'
};

/** Local prompt, copied as plain text, without sending anything to ChatGPT. */
export function compileManualPrompt(input: ImagePromptInput, size: ImageSize): string {
  return compileImagePrompt(input) + '\n\nOUTPUT FORMAT: Generate one image with a ' + dimensions[size] + ' composition.';
}

export function pngSketchBlob(dataUrl: string): Blob {
  const prefix = 'data:image/png;base64,';
  if (!dataUrl.startsWith(prefix)) throw new Error('Эскиз не в формате PNG.');
  const decoded = atob(dataUrl.slice(prefix.length));
  const bytes = Uint8Array.from(decoded, c => c.charCodeAt(0));
  return new Blob([bytes], { type: 'image/png' });
}

/** Clipboard write only takes place from the corresponding user click. */
export function copySketchPng(dataUrl: string): Promise<void> {
  const item = new ClipboardItem({ 'image/png': pngSketchBlob(dataUrl) });
  return navigator.clipboard.write([item]);
}

const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
const maxImageBytes = 32 * 1024 * 1024;

export function validateImportedImage(file: File): Blob {
  const ext = file.name.toLowerCase().split('.').at(-1);
  const inferredType = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : '';
  const type = file.type || inferredType;
  if (!imageTypes.has(type) || !file.size || file.size > maxImageBytes) throw new Error('Выберите PNG, JPEG или WebP размером до 32 МБ.');
  return file.type === type ? file : file.slice(0, file.size, type);
}

/** A file-bearing paste is not text editing. Never catch ordinary text paste. */
export function pastedImageFiles(clipboard: Pick<DataTransfer, 'items' | 'files'> | null): File[] {
  if (!clipboard) return [];
  const items = Array.from(clipboard.items)
    .filter(item => item.kind === 'file' && item.type.startsWith('image/'))
    .map(item => item.getAsFile()).filter((item): item is File => !!item);
  return items.length ? items : Array.from(clipboard.files).filter(file => file.type.startsWith('image/'));
}
