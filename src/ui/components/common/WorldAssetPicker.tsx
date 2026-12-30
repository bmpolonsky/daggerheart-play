import { AudioLibraryDialog } from '../../audio/AudioLibraryDialog';
import { FolderOpen, HardDrive, LayoutGrid, List, Upload, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { MapAsset } from '../../../domain/tabletop/types';
import { filterWorldAssets, WORLD_ASSET_LABELS, type WorldAssetFilter } from '../../../domain/tabletop/worldAssets';
import { assetService, importExportService, persistenceService, p2pSessionService, sceneTableService } from '../../../services/serviceRegistry';
import { useFileImport } from './useFileImport';
import { audioAccept } from '../../../core/audio/localAudio';
import { useStream } from '../../../core/hooks/useStream';
import { builtinAssets } from '../../../domain/tabletop/builtinAssets';
import { useAudioPreview } from '../../audio/useAudioPreview';
import { Checkbox } from './Checkbox';
import { useBuiltinAssets } from './useBuiltinAssets';
import { Button } from './Button';
import { AssetCatalog } from './AssetCatalog';
import { ConfirmDialog } from './ConfirmDialog';
import { Dialog } from './Dialog';
import { EmptyState } from './EmptyState';
import { IconButton } from './IconButton';
import { Notice } from './Notice';
import { SearchField } from './SearchField';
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
  const [view, setView] = useState<'list' | 'grid'>('list');
  const showView = (kind === 'all' ? filter : kind) === 'image';
  const preview = useAudioPreview();
  const [usage, setUsage] = useState<{ assets: typeof assets; counts: Record<string, number> }>();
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
  const batch = useFileImport();

  useEffect(() => {
    if (!management) return;
    let cancelled = false;
    setUsage(undefined);
    setUsageError(false);
    void persistenceService.getWorldAssetUsageCounts().then((counts) => {
      if (!cancelled) setUsage({ assets, counts });
    }).catch(() => { if (!cancelled) setUsageError(true); });
    return () => { cancelled = true; };
  }, [assets, management]);

  const upload = async (files: File[]) => {
    if (!files.length || busy) return;
    setBusy(true);
    setNotice(null);
    const result = await batch.run(files, kind).finally(() => setBusy(false));
    if (!result) return;
    const { imported, failed, cancelled } = result;
    if (cancelled) {
      setNotice({ tone: 'warning', message: 'Импорт отменён. Сохранено файлов: ' + imported });
      return;
    }
    setNotice(failed.length
      ? { tone: imported ? 'warning' : 'error', message: `Загружено: ${imported}. Не удалось загрузить: ${failed.join(', ')}.` }
      : { tone: 'success', message: `Загружено файлов: ${imported}.` });
    if (imported) {
      setQuery('');
      setFilter(kind);
    }
  };

  const remove = async () => {
    if (!pendingDelete || busy) return;
    const asset = pendingDelete;
    setPendingDelete(null);
    setBusy(true);
    try {
      const deleted = await persistenceService.deleteUnusedWorldAsset(asset.id, asset);
      if (deleted) preview.stop(asset.id);
      setNotice(deleted
        ? { tone: 'success', message: 'Файл удалён из мира.' }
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
      <Toolbar className={styles.controls} aria-label="Поиск и загрузка">
        <SearchField aria-label="Поиск файлов" placeholder="Найти файл" value={query}
          onInput={event => setQuery(event.currentTarget.value)} />
        {showView && <SegmentedControl label="Вид изображений" value={view} onChange={setView} options={[
          { value: 'list', iconLabel: 'Список', label: <List size={17} /> },
          { value: 'grid', iconLabel: 'Сетка', label: <LayoutGrid size={17} /> }
        ]} />}
        <Button disabled={busy} aria-label="Загрузить файлы" iconBefore={<Upload size={16} aria-hidden="true" />}
          onClick={() => input.current?.click()}>Загрузить</Button>
      </Toolbar>
      <Toolbar className={styles.toolbar} aria-label="Фильтры хранилища">
        {kind === 'all' && <SegmentedControl label="Тип файла" value={filter}
          options={(['all', 'image', 'audio', 'other'] as const).map((value) => ({ value, label: WORLD_ASSET_LABELS[value] }))}
          onChange={setFilter} />}
        <Checkbox label="Показывать встроенные ресурсы" size="sm" boxPosition="start" wrapLabel
          checked={builtins.visible} onChange={event => {
            void builtins.setVisible(event.currentTarget.checked).catch(() =>
              setNotice({ tone: 'error', message: 'Не удалось сохранить выбор для этого мира.' }));
          }} />
      </Toolbar>
      {batch.indicator ?? (busy && <span role="status" className={styles.status}>Обработка файлов…</span>)}
      {notice && <Notice role={notice.tone === 'error' ? 'alert' : 'status'} tone={notice.tone}>{notice.message}</Notice>}
      {usageError && <Notice tone="warning">Не удалось проверить использования. Удаление файлов недоступно.</Notice>}
      {preview.footer}
      {visible.length > 0 ? (
        <AssetCatalog assets={visible} grid={showView && view === 'grid'} busy={busy} preview={preview}
          action={onSelect ? { kind: 'pick', selectedId, select } : {
            kind: 'manage', counts: usage?.assets === assets ? usage.counts : null,
            failed: usageError, download, remove: setPendingDelete
          }} />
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
      {pendingDelete && <ConfirmDialog title={`Удалить «${pendingDelete.name}»?`} body="Файл исчезнет из текущего мира. В других мирах и у персонажей он останется."
        onCancel={() => setPendingDelete(null)} onConfirm={() => void remove()} />}
    </section>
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
    <Dialog aria-label="Выбор файла мира" className={styles.dialog} title={<strong>{kind === 'image' ? 'Выбор изображения' : 'Выбор файла мира'}</strong>}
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
