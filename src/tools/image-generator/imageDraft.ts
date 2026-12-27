import { createKeyValueStore, type KeyValueDocumentStore } from '../../core/persistence/keyValueStore';
import { GAME_DOCUMENT_STORAGE } from '../../core/persistence/storageKeys';
import { imageStyles, type ImageMode, type ImageModel, type ImageQuality, type ImageSize, type ImageStyle } from './prompt';
import { sketchFrames } from './sketchGeometry';
import type { Tool } from './sketchStroke';

export interface SketchSettings {
  tool: Tool;
  color: string;
  penWidth: number;
  eraserWidth: number;
  grid: boolean;
  snap: boolean;
  fill: boolean;
  center: boolean;
  constrain: boolean;
}

export interface ImageDraft {
  mode: ImageMode;
  description: string;
  style: ImageStyle;
  model: ImageModel;
  quality: ImageQuality;
  size: ImageSize;
  previousSizes?: Partial<Record<ImageMode, ImageSize>>;
  sketch: string | null;
  undo: (string | null)[];
  tools: SketchSettings;
}

const defaultSizes: Record<ImageMode, ImageSize> = {
  battlemap: '1024x1024', location: '1536x1024', character: '1024x1536'
};

// Older drafts only carry the active size. Remember it before leaving that mode.
export function switchImageMode(draft: ImageDraft, mode: ImageMode): ImageDraft {
  if (mode === draft.mode) return draft;
  const previousSizes = { ...draft.previousSizes, [draft.mode]: draft.size };
  return { ...draft, mode, previousSizes, size: previousSizes[mode] ?? defaultSizes[mode] };
}

export const emptyDraft: ImageDraft = {
  mode: 'battlemap', description: '', style: 'realistic', model: 'gpt-image-2.5-flare',
  quality: 'medium', size: defaultSizes.battlemap, sketch: null, undo: [],
  tools: { tool: 'pen', color: '#ffffff', penWidth: 8, eraserWidth: 28, grid: false, snap: false, fill: false, center: false, constrain: false }
};

// A null world scopes the standalone draft separately from every world ID.
export function draftKey(worldId: string | null, profile: string | null) {
  if (worldId === '' || profile === '') throw new Error('Не удалось определить владельца черновика.');
  return 'image-draft:v1:' + JSON.stringify([worldId, profile]);
}

// PNGs are already encoded by the sketch for manual handoff. Keep at most
// three small undo frames, never 30 full RGBA canvases or gallery assets.
export function recentUndo(frames: (string | null)[]) {
  let remaining = 256 * 1024;
  const result: (string | null)[] = [];
  for (const frame of frames.slice(-3).reverse()) {
    remaining -= frame?.length ?? 0;
    if (remaining < 0) break;
    result.unshift(frame);
  }
  return result;
}

function validPng(value: unknown) {
  return value === null || (typeof value === 'string' && value.length <= 4 * 1024 * 1024 && value.startsWith('data:image/png;base64,iVBORw0KGgo'));
}

// The same allowlist applies in both directions. Session, auth and gateway
// objects, imported files and scene-specific details never enter the record.
export function draftRecord(draft: ImageDraft): ImageDraft {
  const { mode, description, style, model, quality, size, sketch, undo, tools } = draft;
  const { tool, color, penWidth, eraserWidth, grid, snap, fill, center, constrain } = tools;
  if (typeof description !== 'string' || description.length > 6000 ||
    !['battlemap', 'location', 'character'].includes(mode) || !Object.hasOwn(imageStyles, style) ||
    !Object.hasOwn(sketchFrames, size) || !['low', 'medium', 'high'].includes(quality) ||
    !/^gpt-image-2\.[56]-(flare|sunburst)$/.test(model) ||
    !['pen', 'eraser', 'bucket', 'rect', 'ellipse', 'line'].includes(tool) || !/^#[0-9a-f]{6}$/i.test(color) ||
    ![penWidth, eraserWidth].every(n => Number.isInteger(n) && n >= 1 && n <= 50) ||
    ![grid, snap, fill, center, constrain].every(v => typeof v === 'boolean') ||
    !validPng(sketch) || !Array.isArray(undo) || !undo.every(validPng)) {
    throw new Error('Повреждён черновик генератора.');
  }
  const previousSizes: ImageDraft['previousSizes'] = {};
  for (const key of Object.keys(defaultSizes) as ImageMode[]) {
    const saved = draft.previousSizes?.[key];
    if (key !== mode && typeof saved === 'string' && Object.hasOwn(sketchFrames, saved)) previousSizes[key] = saved;
  }
  return { mode, description, style, model, quality, size, sketch, undo: recentUndo(undo),
    ...(Object.keys(previousSizes).length ? { previousSizes } : {}),
    tools: { tool, color, penWidth, eraserWidth, grid, snap, fill, center, constrain } };
}

async function decodeFrame(png: string | null, size: ImageSize): Promise<ImageData> {
  const { width, height } = sketchFrames[size];
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  if (png) {
    const img = new Image();
    img.src = png;
    await img.decode();
    if (img.naturalWidth !== width || img.naturalHeight !== height) throw new Error('Неверный размер эскиза.');
    ctx.drawImage(img, 0, 0);
  } else {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, width, height);
  }
  return ctx.getImageData(0, 0, width, height);
}

let documents: KeyValueDocumentStore | null = null;
export function localDraft(key: string) {
  documents ??= createKeyValueStore(GAME_DOCUMENT_STORAGE.dbName, GAME_DOCUMENT_STORAGE.storeName);
  if (!documents) throw new Error('Локальное хранилище недоступно.');
  return new DraftSession(documents, key);
}

export class DraftSession {
  private latest: ImageDraft | null = null;
  private writing: Promise<void> | null = null;
  constructor(private store: Pick<KeyValueDocumentStore, 'get' | 'put' | 'delete'>, readonly key: string) {}

  // A reload can terminate an IndexedDB transaction after put() has started.
  // Only a pending write needs a synchronous, tab-local handoff at page exit.
  private get pendingKey() { return this.key + ':pending'; }

  stagePending() {
    if (!this.latest) return true;
    try {
      sessionStorage.setItem(this.pendingKey, JSON.stringify(draftRecord(this.latest)));
      return true;
    } catch { return false; }
  }

  private forgetPending() {
    try { sessionStorage.removeItem(this.pendingKey); } catch { /* Storage may be blocked. */ }
  }

  async load() {
    let pending: string | null = null;
    try { pending = sessionStorage.getItem(this.pendingKey); } catch { /* IndexedDB still works. */ }
    const record = pending ? JSON.parse(pending) : await this.store.get<ImageDraft>(this.key);
    const draft = record === null ? emptyDraft : draftRecord(record);
    const frames = draft.sketch || draft.undo.length
      ? await Promise.all([...draft.undo, draft.sketch].map(png => decodeFrame(png, draft.size)))
      : [];
    if (pending) await this.save(draft);
    return { draft, frames };
  }

  // Start writes immediately. If changes arrive during a write, coalesce them
  // into one newer snapshot and keep failed data available for retry on close.
  save(draft: ImageDraft) {
    this.latest = draft;
    return this.flush();
  }

  get dirty() { return this.latest !== null; }

  async flush(): Promise<void> {
    while (this.latest) {
      const next = this.latest;
      this.writing ??= this.store.put(this.key, draftRecord(next)).then(() => {
        if (next === this.latest) {
          this.latest = null;
          this.forgetPending();
        }
      }).finally(() => { this.writing = null; });
      await this.writing;
    }
  }

  async clear() {
    await this.flush().catch(() => undefined);
    await this.store.delete(this.key);
    this.forgetPending();
    this.latest = null;
  }
}
