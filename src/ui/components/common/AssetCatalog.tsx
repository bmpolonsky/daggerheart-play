import { useEffect, useRef, useState } from 'preact/hooks';
import { Check, Download, File, FolderOpen, ImageOff, Image as ImageIcon, Library, Link2, Trash2, X, ZoomIn } from 'lucide-react';
import type { MapAsset } from '../../../domain/tabletop/types';
import { catalogGroups } from '../../../domain/tabletop/builtinAssets';
import { standardTrack } from '../../../domain/audio/standardTracks';
import { assetKind, assetMetadata, assetUsage } from '../../../domain/tabletop/worldAssets';
import { assetService } from '../../../services/serviceRegistry';
import type { useAudioPreview } from '../../audio/useAudioPreview';
import { AssetImage } from './AssetImage';
import { Badge } from './Badge';
import { Button } from './Button';
import { Card } from './Card';
import { Checkbox } from './Checkbox';
import { Dialog } from './Dialog';
import { IconButton } from './IconButton';
import { Toolbar } from './Toolbar';
import styles from './AssetCatalog.module.css';

export interface AssetCatalogProps {
  assets: MapAsset[];
  grid?: boolean;
  audioOnly?: boolean;
  busy: boolean;
  preview: Pick<ReturnType<typeof useAudioPreview>, 'id' | 'control'>;
  action:
    | { kind: 'pick'; selectedId?: string; select: (asset: MapAsset) => void }
    | { kind: 'enable'; sceneTrackId?: string; checked: (id: string) => boolean; toggle: (id: string, value: boolean) => void }
    | { kind: 'manage'; counts: Record<string, number> | null; failed: boolean;
        download: (asset: MapAsset) => void; remove: (asset: MapAsset) => void };
}

// Read only the visible thumbnails. getObjectUrl can optimise and replace a stored
// image, which a passive preview must never do.
function Thumbnail({ asset }: { asset: MapAsset }) {
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (asset.storage !== 'indexeddb') return;
    let cancelled = false;
    let objectUrl = '';
    async function load() {
      const blob = await assetService.getBlob(asset.id).catch(() => null);
      if (cancelled) return;
      if (!blob) { setFailed(true); return; }
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    }
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer?.disconnect();
      void load();
    }, { rootMargin: '120px' });
    if (observer) observer.observe(root.current!);
    else void load();
    return () => {
      cancelled = true;
      observer?.disconnect();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [asset.id, asset.storage]);
  const src = asset.storage === 'remote' ? asset.url : url;
  const label = failed ? 'Файл недоступен' : 'Увеличить ' + asset.name;
  return <div ref={root} className={styles.art}>
    <IconButton className={styles.thumbnail} title={label} aria-label={label} disabled={!src || failed} onClick={() => setOpen(true)}>
      {failed ? <ImageOff size={18} /> : src ? <AssetImage src={src} alt="" onError={() => setFailed(true)} /> : <ImageIcon size={18} />}
      {src && !failed && <span className={styles.lens}><ZoomIn size={18} aria-hidden="true" /></span>}
    </IconButton>
    {open && src && <Dialog aria-label="Просмотр изображения" title={<strong>{asset.name}</strong>}
      className={styles.zoom} onClose={() => setOpen(false)}
      actions={<IconButton variant="ghost" aria-label="Закрыть просмотр" onClick={() => setOpen(false)}><X size={18} /></IconButton>}>
      <AssetImage src={src} alt={asset.name} />
    </Dialog>}
  </div>;
}

export function AssetCatalog({ assets, action, busy, grid, audioOnly, preview }: AssetCatalogProps) {
  return <div className={styles.catalog} data-sticky-preview={!!preview.id && !audioOnly}>
    {catalogGroups(assets).map(({ builtin, group }) => {
      const manage = !builtin && action.kind === 'manage';
      const Icon = builtin ? Library : FolderOpen;
      const title = builtin ? 'Встроенные' : 'Файлы мира';
      return <section key={title} aria-label={title} className={grid ? styles.grid : styles.list}
        data-action={action.kind} data-audio={audioOnly} data-builtin={builtin}>
        <div className={styles.header}>
          <h3><Icon size={16} aria-hidden="true" />{title} <Badge>{group.length}</Badge></h3>
          {!audioOnly && <span>Тип</span>}<span>Формат</span>{!builtin && <span>Размер</span>}{manage && <span>Использование</span>}
        </div>
        {group.map(asset => {
          const { name, id } = asset;
          const kind = assetKind(asset);
          const meta = assetMetadata(asset);
          const artist = audioOnly && builtin ? standardTrack(id)?.author : undefined;
          const selected = action.kind === 'pick' && action.selectedId === id;
          const pinned = action.kind === 'enable' && action.sceneTrackId === id;
          const usage = action.kind === 'manage' && !builtin
            ? assetUsage(action.counts ? action.counts[id] ?? 0 : undefined, action.failed) : null;
          return <Card key={id} className={styles.entry}>
            <div className={styles.row} data-selected={selected} data-listening={preview.id === id}>
              {kind === 'image' ? <Thumbnail asset={asset} /> :
                <div className={styles.art}>{kind === 'audio' ? preview.control(asset) : <File size={20} />}</div>}
              <div className={styles.identity} title={name}>
                {action.kind === 'enable'
                  ? <Checkbox label={name} aria-label={name} boxPosition="start" wrapLabel checked={action.checked(id)}
                    onChange={e => action.toggle(id, e.currentTarget.checked)} />
                  : <h4>{name}</h4>}
                {pinned && <small>Трек сцены</small>}
                {artist && <small className={styles.artist}>{artist}</small>}
                {meta.dimensions && <small>{meta.dimensions}</small>}
                {!builtin && asset.storage === 'remote' && <small>По ссылке</small>}
              </div>
              <div className={styles.metadata}>
                {!audioOnly && <span>{meta.type}</span>}<span className={styles.format}>{meta.format || '—'}</span>
                {!builtin && <span>{meta.size || '—'}</span>}
                {usage && <span className={styles.usage} data-free={usage.canDelete}>
                  {action.kind === 'manage' && !!action.counts?.[id] && <Link2 size={14} aria-hidden="true" />}
                  {usage.label}
                </span>}
              </div>
              {action.kind === 'pick' && <Button className={styles.select} size="sm" disabled={busy}
                iconBefore={selected && <Check size={14} aria-hidden="true" />}
                aria-pressed={selected} aria-label={'Выбрать ' + name} onClick={() => action.select(asset)}>
                {selected ? 'Выбрано' : 'Выбрать'}
              </Button>}
              {action.kind === 'manage' && usage && <Toolbar className={styles.actions} aria-label={'Действия файла ' + name}>
                {asset.storage === 'indexeddb' && <IconButton size="action" variant="ghost" aria-label={'Скачать ' + name}
                  title="Скачать файл" onClick={() => action.download(asset)}><Download size={16} /></IconButton>}
                <IconButton className={styles.remove} variant="ghost" size="action" disabled={busy || !usage.canDelete}
                  title={usage.canDelete ? 'Удалить файл' : usage.label} aria-label={'Удалить ' + name}
                  onClick={() => action.remove(asset)}><Trash2 size={16} /></IconButton>
              </Toolbar>}
            </div>
          </Card>;
        })}
      </section>;
    })}
  </div>;
}
