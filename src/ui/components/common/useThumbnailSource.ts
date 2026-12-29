import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { assetIdFromReference } from '../../../domain/game/assetReferences';
import { assetService } from '../../../services/serviceRegistry';

// Passive previews must never optimise a stored file or request it from the room.
// Delay IndexedDB reads until the row is near the visible part of its list.
export function useThumbnailSource<T extends HTMLElement>(source: string) {
  const root = useRef<T>(null);
  const id = assetIdFromReference(source);
  const [loaded, setLoaded] = useState<{ id: string; url: string }>();
  const [failure, setFailure] = useState<string>();
  useLayoutEffect(() => {
    setLoaded(undefined);
    setFailure(undefined);
    if (!id) return;
    let cancelled = false;
    let objectUrl = '';
    async function load(assetId: string) {
      const blob = await assetService.getBlob(assetId).catch(() => null);
      if (cancelled) return;
      if (!blob) { setFailure(source); return; }
      objectUrl = URL.createObjectURL(blob);
      setLoaded({ id: assetId, url: objectUrl });
    }
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer?.disconnect();
      void load(id);
    }, { rootMargin: '120px' });
    if (observer && root.current) observer.observe(root.current);
    else void load(id);
    return () => {
      cancelled = true;
      observer?.disconnect();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, source]);
  const src = id ? (loaded?.id === id ? loaded.url : '') : source;
  return { root, src, failed: failure === source, onError: () => setFailure(source) };
}
