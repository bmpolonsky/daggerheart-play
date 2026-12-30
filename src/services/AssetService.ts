import { collectOrphans, withAssetLock } from '../core/persistence/assetLifetime';
import { createMapAsset } from '../domain/tabletop/factories';
import type { MapAsset } from '../domain/tabletop/types';
import { assetResourcePath } from '../domain/game/gameDocument';
import { gameStore, feedStore, sceneTableStore } from '../stores/gameStores';
import { batchStoreUpdates } from '../core/store/Store';
import { assetReference } from '../domain/game/assetReferences';
import { createAssetBlobStore, type AssetBlobStore } from '../core/persistence/assetBlobStore';
import { optimizeImageForStorage, STANDARD_IMAGE_OPTIMIZATION } from '../core/images/optimizeImage';
import { optimizedImageSha256 } from '../core/images/optimizedImageHash';

interface PutAssetBlobOptions {
  updateSceneTable?: boolean;
}

interface SaveFileOptions extends PutAssetBlobOptions {
  reuseIdentical?: boolean;
  imageOptimization?: Parameters<typeof optimizeImageForStorage>[2];
  optimizationSignal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  isCurrent?: () => boolean;
}

export class AssetService {
  constructor(private blobStore: AssetBlobStore | null = createAssetBlobStore()) {}

  async saveFile(file: File, options: SaveFileOptions = {}): Promise<MapAsset> {
    const gameId = gameStore.get().id;
    const isCurrent = () => gameId === gameStore.get().id && (options.isCurrent?.() ?? true);
    // Only fresh local imports reach this path. Restores and transfers use putBlob directly.
    if (/^audio\/(?:x-)?(?:wav|wave|flac)$/i.test(file.type) && file.size >= 256 * 1024 &&
        file.size <= 768 * 1024 * 1024 && typeof AudioEncoder !== 'undefined') {
      const original = file;
      file = await import('../core/audio/optimizeAudio')
        .then(module => module.optimizeAudio(original, options.optimizationSignal, options.onProgress))
        .catch(() => original);
      if (!isCurrent()) throw new Error('Мир изменился.');
    }
    const imageOptimization = options.imageOptimization ?? (
      /^image\/(?:jpeg|png|webp)$/i.test(file.type)
        ? STANDARD_IMAGE_OPTIMIZATION
        : undefined
    );
    const standardPolicy = imageOptimization && imageOptimization.maxDimension === STANDARD_IMAGE_OPTIMIZATION.maxDimension &&
      imageOptimization.maxBytes === STANDARD_IMAGE_OPTIMIZATION.maxBytes && imageOptimization.quality === STANDARD_IMAGE_OPTIMIZATION.quality &&
      imageOptimization.singlePass === true && imageOptimization.reencodeWebp === true && imageOptimization.resizeWebp === true;
    const knownHash = standardPolicy ? await this.findOptimizedHash(file, isCurrent) : undefined;
    if (!isCurrent()) throw Error('Импорт отменён');
    const optimized = await optimizeImageForStorage(file, file.name, { ...imageOptimization, knownOptimized: Boolean(knownHash) });
    // Safari/WebKit may reject a File instance when Dexie sends it through
    // IndexedDB's structured clone. Persist a plain Blob for every asset while
    // keeping the original name in MapAsset metadata.
    const storedBlob = optimized.blob instanceof File
      ? optimized.blob.slice(0, optimized.blob.size, optimized.blob.type || file.type)
      : optimized.blob;
    const optimizedSha256 = standardPolicy && optimized.normalized
      ? (knownHash && optimized.blob === file ? knownHash : await optimizedImageSha256(storedBlob))
      : undefined;
    if (!isCurrent()) throw Error('Импорт отменён');
    options.onProgress?.(.97);
    if (options.reuseIdentical) {
      const existing = await this.findIdenticalFile(storedBlob, isCurrent, storedBlob.type.startsWith('audio/') ? optimized.name : undefined);
      if (!isCurrent()) throw Error('Импорт отменён');
      if (existing) {
        if (optimizedSha256 && existing.optimizedSha256 !== optimizedSha256) {
          const updated = { ...existing, optimizedSha256 };
          sceneTableStore.update(state => ({ ...state, assets: { ...state.assets, [updated.id]: updated } }));
          return updated;
        }
        return existing;
      }
    }
    if (!isCurrent()) throw Error('Импорт отменён');
    const asset = createMapAsset({
      name: optimized.name || 'Ассет сцены',
      mimeType: storedBlob.type || file.type || 'application/octet-stream',
      byteSize: storedBlob.size,
      optimizedSha256,
      storage: 'indexeddb'
    });
    await withAssetLock(async () => {
      await this.putBlob(asset.id, storedBlob);
      if (!isCurrent()) {
        // Insert-only, not yet published, and no concurrent importer.
        await this.deleteBlob(asset.id);
        throw new Error('Мир изменился.');
      }
    });
    if (options.updateSceneTable !== false) {
      sceneTableStore.update((state) => ({
        ...state,
        assets: { ...state.assets, [asset.id]: asset }
      }));
    }
    return asset;
  }

  async saveSketch(png: Blob, isCurrent: () => boolean): Promise<MapAsset> {
    if (png.type !== 'image/png' || !png.size || !isCurrent()) throw new Error('Скетч недоступен.');
    const names = new Set(Object.values(sceneTableStore.get().assets).map(asset => asset.name));
    let index = 1;
    while (names.has(`Скетч ${index}.webp`) || names.has(`Скетч ${index}.png`)) index++;
    const file = new File([png], `Скетч ${index}.png`, { type: png.type });
    return this.saveFile(file, { reuseIdentical: true, isCurrent });
  }

  // Scope to the current world's catalog and verify its local file. The hash
  // is only a compression hint; it never resolves files or grants access.
  private async findOptimizedHash(blob: Blob, current: () => boolean): Promise<string | undefined> {
    const candidates = Object.values(sceneTableStore.get().assets).filter(asset =>
      asset.storage === 'indexeddb' && asset.mimeType === blob.type && asset.byteSize === blob.size &&
      typeof asset.optimizedSha256 === 'string' && /^[a-f0-9]{64}$/.test(asset.optimizedSha256));
    if (!candidates.length) return;
    const hash = await optimizedImageSha256(blob);
    if (!hash) return;
    for (const asset of candidates) {
      if (!current()) throw Error('Импорт отменён');
      if (asset.optimizedSha256 !== hash) continue;
      const saved = await this.getBlob(asset.id);
      if (saved && saved.type === blob.type && await sameBytes(saved, blob, current) &&
          sceneTableStore.get().assets[asset.id]?.optimizedSha256 === hash) return hash;
    }
  }

  // Compare the actual encoded bytes in this world's catalog, including after reload.
  private async findIdenticalFile(blob: Blob, current?: () => boolean, name?: string): Promise<MapAsset | undefined> {
    for (const asset of Object.values(sceneTableStore.get().assets)) {
      if (asset.storage !== 'indexeddb' || asset.mimeType !== blob.type || asset.byteSize !== blob.size) continue;
      if (name && asset.name !== name) continue;
      const saved = await this.getBlob(asset.id);
      if (!saved || saved.type !== blob.type || saved.size !== blob.size) continue;
      if (await sameBytes(saved, blob, current) && sceneTableStore.get().assets[asset.id]) return asset;
    }
  }

  async getObjectUrl(assetId: string): Promise<string | null> {
    // A dangling reference from an imported document is not a file grant.
    if (sceneTableStore.get().assets[assetId]?.storage !== 'indexeddb') return null;
    const blob = await this.getBlob(assetId);
    if (!blob) return null;
    return URL.createObjectURL(blob);
  }

  async exportAssetFiles(assets: MapAsset[] = Object.values(sceneTableStore.get().assets)): Promise<Array<{ asset: MapAsset; path: string; blob: Blob }>> {
    const files: Array<{ asset: MapAsset; path: string; blob: Blob }> = [];
    for (const asset of assets) {
      if (asset.storage !== 'indexeddb') continue;
      const blob = await this.getBlob(asset.id);
      if (!blob) continue;
      files.push({
        asset,
        path: assetResourcePath(asset),
        blob
      });
    }
    return files;
  }

  /** Legacy archives can embed handout images in both the library and chat snapshots.
   * Store their original bytes once before publishing; all public frames carry only references. */
  async normalizeEmbeddedHandoutAssets(): Promise<boolean> {
    if (!this.blobStore) return false;
    const gameId = gameStore.get().id;
    const candidates = new Map<string, string>();
    for (const item of gameStore.get().handouts) {
      if (item.imageUrl && isDataUrl(item.imageUrl)) candidates.set(item.imageUrl, item.title);
    }
    for (const item of feedStore.get()) {
      if (item.type === 'handout' && item.handout.imageUrl && isDataUrl(item.handout.imageUrl)) {
        candidates.set(item.handout.imageUrl, item.handout.title);
      }
    }
    if (!candidates.size) return false;
    const replacements = new Map<string, MapAsset>();
    const created = new Set<string>();
    try {
      for (const [url, title] of candidates) {
        if (gameStore.get().id !== gameId) throw Error('Мир изменился.');
        const blob = dataUrlToBlob(url, 'application/octet-stream');
        if (!blob) continue;
        // Preserve original bytes. A saved world file may already contain this image.
        const existing = await this.findIdenticalFile(blob, () => gameStore.get().id === gameId);
        const asset = existing ?? await this.createAssetFromDataUrl(title || 'Раздатка', url);
        if (!asset) continue;
        if (!existing) created.add(asset.id);
        replacements.set(url, asset);
      }
      if (gameStore.get().id !== gameId) throw Error('Мир изменился.');
      if (!replacements.size) return false;
      const ref = (value: string | null | undefined) => {
        const asset = value ? replacements.get(value) : undefined;
        return asset ? assetReference(asset.id) : value;
      };
      batchStoreUpdates(() => {
        sceneTableStore.update(current => ({
          ...current, assets: { ...current.assets, ...Object.fromEntries([...replacements.values()].map(asset => [asset.id, asset])) }
        }));
        gameStore.update(current => ({
          ...current, handouts: current.handouts.map(item => ({ ...item, imageUrl: ref(item.imageUrl) }))
        }));
        feedStore.update(current => current.map(item => item.type === 'handout'
          ? { ...item, handout: { ...item.handout, imageUrl: ref(item.handout.imageUrl) } }
          : item));
      });
      return true;
    } catch (error) {
      // No reference was published on a failed migration. Don't delete assets
      // already registered in the catalog (which other games may reference).
      for (const id of created) {
        if (!sceneTableStore.get().assets[id]) await this.deleteBlob(id).catch(() => undefined);
      }
      throw error;
    }
  }

  async normalizeEmbeddedSceneAssets(): Promise<boolean> {
    if (!this.blobStore) return false;
    const handoutsChanged = await this.normalizeEmbeddedHandoutAssets();
    const state = sceneTableStore.get();
    const assets = { ...state.assets };
    const scenes = { ...state.scenes };
    let changed = false;

    for (const scene of Object.values(state.scenes)) {
      let nextScene = scene;
      if (isDataUrl(scene.backgroundUrl)) {
        const asset = await this.createAssetFromDataUrl(`${scene.name || 'Сцена'} background`, scene.backgroundUrl);
        if (asset) {
          assets[asset.id] = asset;
          nextScene = {
            ...nextScene,
            backgroundAssetId: asset.id,
            backgroundUrl: ''
          };
          changed = true;
        }
      }

      if (isDataUrl(scene.music.sourceUrl)) {
        const asset = await this.createAssetFromDataUrl(scene.music.title || `${scene.name || 'Сцена'} music`, scene.music.sourceUrl);
        if (asset) {
          assets[asset.id] = asset;
          nextScene = {
            ...nextScene,
            music: {
              ...nextScene.music,
              assetId: asset.id,
              sourceUrl: ''
            }
          };
          changed = true;
        }
      }

      if (nextScene !== scene) {
        scenes[scene.id] = nextScene;
      }
    }

    if (!changed) return handoutsChanged;
    sceneTableStore.update((current) => ({
      ...current,
      assets: {
        ...current.assets,
        ...assets
      },
      scenes: {
        ...current.scenes,
        ...scenes
      }
    }));
    return true;
  }

  // A world owns its metadata. An existing ID always identifies immutable
  // bytes, including during previews, transfers, reloads and archive exports.
  async createAssetBlobTransfer(asset: MapAsset): Promise<{ asset: MapAsset; blob: Blob } | null> {
    if (asset.storage !== 'indexeddb') return null;
    const blob = await this.getBlob(asset.id);
    return blob ? { asset, blob } : null;
  }

  async putAssetBlob(asset: MapAsset, blob: Blob, options: PutAssetBlobOptions = {}): Promise<void> {
    await withAssetLock(async () => {
      const current = await this.getBlob(asset.id);
      if (!current) await this.putBlob(asset.id, blob);
      else if (!await sameBytes(current, blob)) throw new Error('Идентификатор занят другим файлом.');
    });
    if (options.updateSceneTable === false) return;
    sceneTableStore.update(state => ({
      ...state, assets: { ...state.assets, [asset.id]: asset }
    }));
  }

  async matchesStoredFile(id: string, bytes: Uint8Array) {
    const stored = await this.getBlob(id);
    return !!stored && sameBytes(stored, bytes);
  }

  // Caller holds the import lock until both the blobs and document commit.
  async stageArchiveFile(id: string, blob: Blob): Promise<'created' | 'existing' | 'conflict'> {
    const existing = await this.getBlob(id);
    if (existing) return await sameBytes(existing, blob) ? 'existing' : 'conflict';
    await this.putBlob(id, blob);
    return 'created';
  }

  registerRemoteAsset(name: string, url: string, mimeType = 'image/*'): MapAsset {
    const asset = createMapAsset({
      name,
      mimeType,
      storage: 'remote',
      url
    });
    sceneTableStore.update((state) => ({
      ...state,
      assets: { ...state.assets, [asset.id]: asset }
    }));
    return asset;
  }

  async collectUnused(ids: string[]): Promise<void> {
    await collectOrphans(ids, id => this.deleteBlob(id));
  }

  async getBlob(id: string): Promise<Blob | null> {
    return await this.blobStore?.get(id) ?? null;
  }

  private async putBlob(id: string, blob: Blob): Promise<void> {
    if (!this.blobStore) throw new Error('Хранилище файлов недоступно в этом браузере.');
    await this.blobStore.put(id, blob);
  }

  private async deleteBlob(id: string): Promise<void> {
    await this.blobStore?.delete(id);
  }

  private async createAssetFromDataUrl(name: string, dataUrl: string): Promise<MapAsset | null> {
    const blob = dataUrlToBlob(dataUrl, 'application/octet-stream');
    if (!blob) return null;
    const asset = createMapAsset({
      name,
      mimeType: blob.type || 'application/octet-stream',
      byteSize: blob.size,
      storage: 'indexeddb'
    });
    await this.putBlob(asset.id, blob);
    return {
      ...asset,
      resourcePath: assetResourcePath(asset)
    };
  }
}

function isDataUrl(value: string): boolean {
  return /^data:[^;,]+;base64,/.test(value);
}

function dataUrlToBlob(dataUrl: string, fallbackMimeType: string): Blob | null {
  const match = dataUrl.match(/^data:([^;,]+)?;base64,(.*)$/);
  if (!match) {
    return null;
  }
  const mimeType = match[1] || fallbackMimeType || 'application/octet-stream';
  const bytes = base64ToBytes(match[2]);
  return new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: mimeType });
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function sameBytes(a: Blob, b: Blob | Uint8Array, current?: () => boolean) {
  if (a.size !== (b instanceof Blob ? b.size : b.length)) return false;
  const step = 1024 * 1024;
  for (let at = 0; at < a.size; at += step) {
    if (current && !current()) throw Error('Импорт отменён');
    const chunk = async (f: Blob) => new Uint8Array(await f.slice(at, at + step).arrayBuffer());
    const [left, right] = await Promise.all([chunk(a), b instanceof Blob ? chunk(b) : b.subarray(at, at + step)]);
    if (!left.every((byte, i) => byte === right[i])) return false;
  }
  return true;
}
