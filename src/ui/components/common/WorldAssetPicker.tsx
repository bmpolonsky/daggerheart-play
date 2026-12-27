import { AudioLibraryDialog } from '../../audio/AudioLibraryDialog';
import { Download, FileAudio, FileImage, FolderOpen, HardDrive, Trash2, Upload, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { MapAsset } from '../../../domain/tabletop/types';
import { acceptsWorldAsset, assetKind, filterWorldAssets, formatAssetSize, WORLD_ASSET_LABELS, type WorldAssetFilter } from '../../../domain/tabletop/worldAssets';
import { assetService, persistenceService, p2pSessionService, sceneTableService } from '../../../services/serviceRegistry';
import { audioAccept, normalizeLocalAudio } from '../../../core/audio/localAudio';
import { useStream } from '../../../core/hooks/useStream';
import { builtinAssets } from '../../../domain/tabletop/builtinAssets';
import { publicAssetUrl } from '../../../domain/content/publicAssets';
import { Checkbox } from './Checkbox';
import { useBuiltinAssets } from './useBuiltinAssets';
import { Button } from './Button';
import { Badge } from './Badge';
import { Card } from './Card';
import { ConfirmDialog } from './ConfirmDialog';
import { Dialog } from './Dialog';
import { EmptyState } from './EmptyState';
import { IconButton } from './IconButton';
import { Notice } from './Notice';
import { SearchField } from './SearchField';
import { SectionHeader } from './SectionHeader';
import { SegmentedControl } from './SegmentedControl';
import { Toolbar } from './Toolbar';
import styles from './WorldAssetPicker.module.css';

type SelectAsset = (asset: MapAsset) => void | Promise<void>;

export interface WorldAssetBrowserProps {
  assets: Record<string, MapAsset>;
  kind?: WorldAssetFilter;
  onSelect?: SelectAsset;
  selectedId?: string;
}

/** Same world resource catalog for management and scoped selection.
 * A browser file always enters the canonical AssetService/IndexedDB store. */
export function WorldAssetBrowser({ assets, kind = 'all', onSelect, selectedId }: WorldAssetBrowserProps) {
  const input = useRef<HTMLInputElement | null>(null);
  const [filter, setFilter] = useState<WorldAssetFilter>(kind);
  const [query, setQuery] = useState('');
  const [usageCounts, setUsageCounts] = useState<Record<string, number> | null>(null);
  const [usageError, setUsageError] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<MapAsset | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error' | 'warning'; message: string } | null>(null);
  const builtins = useBuiltinAssets();
  const catalog = useMemo(() => builtins.visible ? { ...assets, ...builtinAssets } : assets, [assets, builtins.visible]);
  const visible = useMemo(() => filterWorldAssets(catalog, kind === 'all' ? filter : kind, query), [catalog, kind, filter, query]);
  const selectableCount = useMemo(() => filterWorldAssets(catalog, kind === 'all' ? filter : kind, '').length, [catalog, kind, filter]);
  const management = !onSelect;

  useEffect(() => {
    if (!management) return;
    let cancelled = false;
    setUsageCounts(null);
    setUsageError(false);
    void persistenceService.getWorldAssetUsageCounts().then((counts) => {
      if (!cancelled) setUsageCounts(counts);
    }).catch(() => { if (!cancelled) setUsageError(true); });
    return () => { cancelled = true; };
  }, [assets, management]);

  const upload = async (files: File[]) => {
    if (!files.length || busy) return;
    setBusy(true);
    setNotice(null);
    let imported = 0;
    const failed: string[] = [];
    // Sequential processing limits parallel decoding and IndexedDB memory pressure.
    for (const inputFile of files) {
      const file = await normalizeLocalAudio(inputFile);
      if (!acceptsWorldAsset(file, kind)) {
        failed.push(file.name);
        continue;
      }
      try {
        await assetService.saveFile(file);
        imported++;
      } catch {
        failed.push(file.name);
      }
    }
    setNotice(failed.length
      ? { tone: imported ? 'warning' : 'error', message: `Загружено: ${imported}. Не удалось загрузить: ${failed.join(', ')}.` }
      : { tone: 'success', message: `Загружено файлов: ${imported}.` });
    if (imported) {
      setQuery('');
      setFilter(kind);
    }
    setBusy(false);
  };

  const remove = async () => {
    if (!pendingDelete || busy) return;
    const asset = pendingDelete;
    setPendingDelete(null);
    setBusy(true);
    try {
      const deleted = await persistenceService.deleteUnusedWorldAsset(asset.id);
      setNotice(deleted
        ? { tone: 'success', message: 'Файл удалён.' }
        : { tone: 'warning', message: 'Файл используется в мире и не был удалён.' });
    } catch {
      setNotice({ tone: 'error', message: 'Не удалось безопасно проверить или удалить файл.' });
    } finally {
      setBusy(false);
    }
  };

  const select = async (asset: MapAsset) => {
    if (!onSelect || busy) return;
    setBusy(true);
    try {
      if (asset.storage === 'indexeddb' && !await assetService.getBlob(asset.id)) throw new Error('Файл недоступен на этом устройстве.');
      await onSelect(asset);
    } catch (error) {
      setNotice({ tone: 'error', message: error instanceof Error ? error.message : 'Не удалось выбрать файл.' });
    } finally {
      setBusy(false);
    }
  };

  const download = async (asset: MapAsset) => {
    const blob = await assetService.getBlob(asset.id).catch(() => null);
    if (!blob) {
      setNotice({ tone: 'error', message: 'Файл недоступен на этом устройстве.' });
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = asset.name;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };

  return (
    <section
      aria-label="Файлы локального мира"
      className={`${styles.browser} ${dragging ? styles.dragging : ''}`}
      onDragOver={(event) => {
        if (!event.dataTransfer?.types.includes('Files')) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        if (!event.dataTransfer?.types.includes('Files')) return;
        event.preventDefault();
        setDragging(false);
        void upload(Array.from(event.dataTransfer.files));
      }}
    >
      <SectionHeader title={management ? 'Файлы мира' : 'Хранилище мира'}
        subtitle={`Доступно файлов для всех игр мира: ${selectableCount}`}
        actions={<Button disabled={busy} size="sm" iconBefore={<Upload size={15} aria-hidden="true" />} onClick={() => input.current?.click()}>Загрузить файлы</Button>}
      />
      <Toolbar className={styles.toolbar} aria-label="Фильтры хранилища">
        {kind === 'all' && <SegmentedControl label="Тип файла" value={filter}
          options={(['all', 'image', 'audio', 'other'] as const).map((value) => ({ value, label: WORLD_ASSET_LABELS[value] }))}
          onChange={setFilter} />}
        <Checkbox label="Показывать встроенные ресурсы" size="sm" boxPosition="start" wrapLabel
          checked={builtins.visible} onChange={event => {
            void builtins.setVisible(event.currentTarget.checked).catch(() =>
              setNotice({ tone: 'error', message: 'Не удалось сохранить выбор для этого мира.' }));
          }} />
        <SearchField aria-label="Поиск файлов" placeholder="Поиск" value={query} onInput={(event) => setQuery(event.currentTarget.value)} />
      </Toolbar>
      {busy && <span role="status" className={styles.status}>Обработка файлов…</span>}
      {notice && <Notice role={notice.tone === 'error' ? 'alert' : 'status'} tone={notice.tone}>{notice.message}</Notice>}
      {usageError && <Notice tone="warning">Не удалось проверить использования. Удаление файлов недоступно.</Notice>}
      {visible.length > 0 ? (
        <div className={styles.grid}>
          {visible.map((asset) => {
            const type = assetKind(asset);
            const builtin = builtinAssets[asset.id] === asset;
            const usages = usageCounts?.[asset.id] ?? 0;
            const protectedAsset = usageCounts === null || usages > 0;
            return (
              <Card key={asset.id} className={`${styles.card} ${selectedId === asset.id ? styles.selected : ''}`}
                title={asset.name}
                subtitle={builtin ? 'Встроенный ресурс' : [
                  formatAssetSize(asset.byteSize), management && usageCounts !== null ? usages ? `использований: ${usages}` : 'не используется' : ''
                ].filter(Boolean).join(', ')}
              >
                <WorldAssetPreview asset={asset} />
                <div className={styles.cardFooter}>
                  <Badge size="xs" tone="neutral">{!builtin && asset.storage === 'remote' ? 'По ссылке' : type === 'audio' ? 'Аудио' : type === 'image' ? 'Изображение' : 'Файл'}</Badge>
                  {management && !builtin && <Toolbar className={styles.cardActions} aria-label={`Действия файла ${asset.name}`}>
                    {asset.storage === 'indexeddb' && <IconButton size="sm" variant="ghost" aria-label={`Скачать ${asset.name}`} title="Скачать файл" onClick={() => void download(asset)}><Download size={14} /></IconButton>}
                    <IconButton variant="danger" size="sm" disabled={busy || protectedAsset}
                      title={usageCounts === null ? 'Проверяются использования' : usages ? 'Файл используется в играх мира' : 'Удалить файл'}
                      aria-label={`Удалить ${asset.name}`} onClick={() => setPendingDelete(asset)}><Trash2 size={14} /></IconButton>
                  </Toolbar>}
                  {onSelect && <Button size="sm" variant={selectedId === asset.id ? 'secondary' : 'primary'} disabled={busy}
                    aria-label={`Выбрать ${asset.name}`} onClick={() => void select(asset)}>{selectedId === asset.id ? 'Выбрано' : 'Выбрать'}</Button>}
                </div>
              </Card>
            );
          })}
        </div>
      ) : (
        <EmptyState icon={<HardDrive size={22} />} title={selectableCount ? 'Ничего не найдено' : 'Файлов пока нет'}
          body={selectableCount ? undefined : 'Загрузите файлы или перетащите их сюда.'} />
      )}
      <input ref={input} hidden type="file" multiple accept={kind === 'image' ? 'image/*' : kind === 'audio' ? audioAccept : undefined}
        aria-label="Загрузить файлы мира" disabled={busy} onChange={(event) => {
          const target = event.currentTarget;
          const files = Array.from(target.files ?? []);
          target.value = '';
          void upload(files);
        }} />
      {pendingDelete && <ConfirmDialog title={`Удалить «${pendingDelete.name}»?`} body="Файл будет удалён с этого устройства и из текущего мира."
        onCancel={() => setPendingDelete(null)} onConfirm={() => void remove()} />}
    </section>
  );
}

function WorldAssetPreview({ asset }: { asset: MapAsset }) {
  const root = useRef<HTMLDivElement | null>(null);
  const kind = assetKind(asset);
  const [requested, setRequested] = useState(false);
  const [url, setUrl] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    if (kind !== 'image' || requested) return;
    if (typeof IntersectionObserver === 'undefined') { setRequested(true); return; }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      setRequested(true);
      observer.disconnect();
    }, { rootMargin: '120px' });
    if (root.current) observer.observe(root.current);
    return () => observer.disconnect();
  }, [kind, requested]);
  useEffect(() => {
    if (!requested) return;
    if (asset.storage === 'remote') { setUrl(kind === 'image' && asset.url ? publicAssetUrl(asset.url) : asset.url ?? ''); return; }
    let cancelled = false;
    let objectUrl = '';
    void assetService.getObjectUrl(asset.id).then((nextUrl) => {
      objectUrl = nextUrl ?? '';
      if (!cancelled) {
        setUrl(objectUrl);
        if (!objectUrl) setUnavailable(true);
      } else if (objectUrl) URL.revokeObjectURL(objectUrl);
    }).catch(() => { if (!cancelled) setUnavailable(true); });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [asset.id, asset.storage, asset.url, kind, requested]);
  return (
    <div ref={root} className={styles.preview}>
      {unavailable ? <span className={styles.status}>Файл недоступен</span> : (
        kind === 'image' && url ? <img src={url} alt="" onError={() => setUnavailable(true)} /> :
        kind === 'audio' && url ? <audio controls autoPlay preload="metadata" src={url} onError={() => setUnavailable(true)} /> :
        kind === 'audio' ? <Button size="xs" variant="ghost" disabled={requested} iconBefore={<FileAudio size={15} />} onClick={() => setRequested(true)}>Прослушать</Button> :
        kind === 'image' ? <FileImage size={26} /> : <HardDrive size={26} />
      )}
    </div>
  );
}

export interface WorldAssetPickerDialogProps {
  kind?: WorldAssetFilter;
  onSelect: SelectAsset;
  selectedId?: string;
  onClose: () => void;
}

/** Dialog for GM-side editors; never exposes the full world catalog to players. */
export function WorldAssetPickerDialog({ kind, onSelect, selectedId, onClose }: WorldAssetPickerDialogProps) {
  const table = useStream(sceneTableService.sceneTable$);
  const session = useStream(p2pSessionService.session$);
  if (session.role === 'player') return null;
  if (kind === 'audio') return <AudioLibraryDialog onClose={onClose} onSelect={onSelect} selectedId={selectedId} />;
  return (
    <Dialog aria-label="Выбор файла мира" className={styles.dialog} title={<strong>Выбор файла мира</strong>}
      actions={<IconButton variant="ghost" title="Закрыть" aria-label="Закрыть выбор файла" onClick={onClose}><X size={18} /></IconButton>}
      onClose={onClose}>
      <WorldAssetBrowser assets={table.assets} kind={kind} selectedId={selectedId}
        onSelect={async (asset) => { await onSelect(asset); onClose(); }} />
    </Dialog>
  );
}

export interface WorldAssetPickerProps extends Omit<WorldAssetPickerDialogProps, 'onClose'> {
  compact?: boolean;
  disabled?: boolean;
}

/** Use in an editor next to its native file picker; selected assets retain IDs. */
export function WorldAssetPicker({ compact, disabled, ...props }: WorldAssetPickerProps) {
  const session = useStream(p2pSessionService.session$);
  const [open, setOpen] = useState(false);
  if (session.role === 'player') return null;
  return (
    <>
      {compact
        ? <IconButton type="button" disabled={disabled} className={styles.compact} size="sm" title="Из хранилища" aria-label="Из хранилища" onClick={() => setOpen(true)}><FolderOpen size={15} /></IconButton>
        : <Button type="button" disabled={disabled} variant="ghost" size="sm" iconBefore={<FolderOpen size={15} />} onClick={() => setOpen(true)}>Из хранилища</Button>}
      {open && <WorldAssetPickerDialog {...props} onClose={() => setOpen(false)} />}
    </>
  );
}
