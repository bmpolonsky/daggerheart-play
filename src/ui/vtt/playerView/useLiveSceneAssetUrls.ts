import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useStream } from '../../../core/hooks/useStream';
import type { MapAsset, TableScene } from '../../../domain/tabletop/types';
import { assetService, bardService, p2pSessionService } from '../../../services/serviceRegistry';
import { watchTrack } from '../../../services/roomstep/bufferedTrack';
import type { TableViewRole } from './types';

export function useLiveSceneAssetUrls(
  viewedScene: TableScene,
  sceneAssets: Record<string, MapAsset>,
  role: TableViewRole,
  musicAssetId?: string
): Record<string, string> {
  const p2pSession = useStream(p2pSessionService.session$);
  const [assetUrls, setAssetUrls] = useState<Record<string, string>>({});
  const objectUrls = useRef<Record<string, string>>({});
  const [stream, setStream] = useState<{ id: string; url: string } | null>(null);
  const track = role === 'player' && musicAssetId ? sceneAssets[musicAssetId] : undefined;
  useEffect(() => {
    setStream(null);
    if (!track?.byteSize || track.storage !== 'indexeddb' || !p2pSession.connected) return;
    return watchTrack(track.id, track.mimeType, track.byteSize, url => setStream({ id: track.id, url }));
  }, [track?.id, track?.byteSize, track?.storage, track?.mimeType, p2pSession.connected]);
  // An older worker, incompatible decoder or interrupted stream can always
  // fall back to the completed IndexedDB blob. Never restart a healthy player.
  useEffect(() => {
    if (!stream) return;
    return bardService.playback$.subscribe(state => {
      if (state.decodeFailed) setStream(null);
    });
  }, [stream]);
  const liveSceneAssetIds = useMemo(() => [
    viewedScene?.backgroundAssetId,
    musicAssetId
  ].filter((assetId): assetId is string => Boolean(assetId)), [viewedScene?.backgroundAssetId, musicAssetId]);

  useEffect(() => () => {
    for (const objectUrl of Object.values(objectUrls.current)) {
      URL.revokeObjectURL(objectUrl);
    }
    objectUrls.current = {};
  }, []);

  useEffect(() => {
    const liveAssetIds = new Set(liveSceneAssetIds);
    setAssetUrls((current) => {
      let changed = false;
      const next: Record<string, string> = {};
      for (const [assetId, objectUrl] of Object.entries(current)) {
        if (liveAssetIds.has(assetId)) {
          next[assetId] = objectUrl;
          continue;
        }
        if (objectUrls.current[assetId]) {
          URL.revokeObjectURL(objectUrls.current[assetId]);
          delete objectUrls.current[assetId];
        }
        changed = true;
      }
      return changed ? next : current;
    });
  }, [liveSceneAssetIds]);

  // Replayed snapshots rebuild the asset dictionary. Keep in-flight requests
  // alive while the set of required files stays the same.
  const requiredFiles = JSON.stringify(liveSceneAssetIds.filter(id => sceneAssets[id]?.storage === 'indexeddb'));
  useEffect(() => {
    const missingAssetIds = (JSON.parse(requiredFiles) as string[]).filter(id => !objectUrls.current[id]);
    if (missingAssetIds.length === 0) return;
    let cancelled = false;
    let timer: number | undefined;
    const load = async (assetId: string) => {
      const localUrl = await assetService.getObjectUrl(assetId);
      if (localUrl || cancelled || role !== 'player' || !p2pSession.connected) return localUrl;
      const reason = assetId === musicAssetId ? 'scene-music' : 'scene-background';
      const received = await p2pSessionService.requestAsset(assetId, reason);
      return received ? assetService.getObjectUrl(assetId) : null;
    };
    const run = async () => {
      const missing = missingAssetIds.filter(id => !objectUrls.current[id]);
      await Promise.all(missing.map(async id => {
        const url = await load(id).catch(() => null);
        if (!url) return;
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        objectUrls.current[id] = url;
        setAssetUrls(current => ({ ...current, [id]: url }));
      }));
      if (!cancelled && role === 'player' && p2pSession.connected && missing.some(id => !objectUrls.current[id]))
        timer = window.setTimeout(run, 5000);
    };
    void run();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [requiredFiles, p2pSession.connected, role, musicAssetId]);

  return stream && stream.id === musicAssetId && !assetUrls[stream.id] ? { ...assetUrls, [stream.id]: stream.url } : assetUrls;
}
