import { useRef, useState } from 'preact/hooks';
import { Upload, X } from 'lucide-react';
import { useFileImport } from '../components/common/useFileImport';
import { audioAccept } from '../../core/audio/localAudio';
import { useStream } from '../../core/hooks/useStream';
import { bardTracks } from '../../domain/audio/bard';
import { inLibrary, readBardLibrary } from '../../domain/audio/bardLibrary';
import { useAudioPreview } from './useAudioPreview';
import { catalogTracks, type CatalogSource } from '../../domain/tabletop/builtinAssets';
import type { MapAsset } from '../../domain/tabletop/types';
import { assetService, gameService, p2pSessionService, sceneTableService } from '../../services/serviceRegistry';
import { AssetCatalog, Button, Dialog, IconButton, Notice, SearchField, SegmentedControl, Toolbar } from '../components/common';
import styles from './AudioLibraryDialog.module.css';

interface Props {
  onClose: () => void;
  onSelect?: (asset: MapAsset) => void | Promise<void>;
  selectedId?: string;
}

export function AudioLibraryDialog(props: Props) {
  const session = useStream(p2pSessionService.session$);
  if (session.role === 'player') return null;
  return <Library {...props} />;
}

function Library({ onSelect, selectedId, onClose }: Props) {
  const table = useStream(sceneTableService.sceneTable$);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const preview = useAudioPreview(true);
  const [source, setSource] = useState<CatalogSource>('all');
  const batch = useFileImport();
  const game = gameService.game$.get().id;
  const isCurrent = () => game === gameService.game$.get().id && p2pSessionService.session$.get().role !== 'player';
  const library = table.bardLibrary ?? readBardLibrary(undefined, table.assets);
  const tracks = catalogTracks(bardTracks(table.assets, query), table.assets, source);
  const count = bardTracks(table.assets, '', library).length;
  const title = onSelect ? 'Выбор файла мира' : 'Фонотека Барда';
  const live = table.scenes[table.liveSceneId] ?? table.scenes[table.sceneOrder[0]];

  async function upload(files: File[]) {
    if (busy) return;
    setBusy(true);
    setError('');
    setQuery('');
    setSource('all');
    try {
      const result = await batch.run(files, 'audio', asset => {
        if (!onSelect) sceneTableService.setBardTrackEnabled(asset.id, true);
      });
      if (result?.failed.length) setError('Не удалось загрузить аудио — ' + result.failed.join(' — '));
    } catch { setError('Не удалось загрузить файл'); }
    finally { setBusy(false); }
  }

  async function choose(asset: MapAsset) {
    if (!onSelect || busy) return;
    setBusy(true);
    try {
      if (asset.storage === 'indexeddb' && !await assetService.getBlob(asset.id)) throw Error('Файл недоступен на этом устройстве.');
      if (!isCurrent()) return;
      await onSelect(asset);
      onClose();
    } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось выбрать файл'); }
    finally { setBusy(false); }
  }

  return <Dialog aria-label={title} className={styles.dialog} onClose={onClose}
    title={<><strong>{onSelect ? 'Музыка сцены' : title}</strong>{!onSelect && <div className={styles.summary}>Выбрано для игры: {count}</div>}</>}
    actions={onSelect ? <IconButton variant="ghost" aria-label="Закрыть выбор файла" onClick={onClose}><X size={18} /></IconButton>
      : <Button size="sm" variant="primary" disabled={busy} onClick={onClose}>Готово</Button>}>
    <div className={styles.body} onDragOver={e => e.preventDefault()}
      onDrop={e => { e.preventDefault(); void upload(Array.from(e.dataTransfer?.files ?? [])); }}>
      <Toolbar className={styles.line} aria-label="Поиск и загрузка">
        <SearchField aria-label="Найти трек" placeholder="Найти трек" value={query} onInput={e => setQuery(e.currentTarget.value)} />
        <input ref={input} hidden multiple type="file" accept={audioAccept} aria-label="Загрузить файлы мира"
          onChange={e => { void upload(Array.from(e.currentTarget.files ?? [])); e.currentTarget.value = ''; }} />
        <Button iconBefore={<Upload size={16} />} disabled={busy} onClick={() => input.current?.click()}>Загрузить</Button>
      </Toolbar>
      {batch.indicator}
      {error && <Notice tone="error" role="alert">{error}</Notice>}
      <SegmentedControl label="Источник треков" value={source} onChange={setSource}
        options={[{ value: 'all', label: 'Все' }, { value: 'world', label: 'Файлы мира' }, { value: 'builtin', label: 'Встроенные' }]} />
      <div className={styles.list}>
        {!tracks.length && <p>Треки не найдены</p>}
        <AssetCatalog audioOnly assets={tracks} preview={preview} busy={busy}
          action={onSelect ? { kind: 'pick', selectedId, select: choose } : {
            kind: 'enable', sceneTrackId: live?.music.assetId,
            checked: id => inLibrary(library, id),
            toggle: (id, enabled) => sceneTableService.setBardTrackEnabled(id, enabled)
          }} />
      </div>
      {preview.footer}
    </div>
  </Dialog>;
}
