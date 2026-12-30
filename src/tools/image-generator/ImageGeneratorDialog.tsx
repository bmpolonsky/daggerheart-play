/** @jsxImportSource preact */
import { Check, ChevronDown, Copy, Download, DraftingCompass, ExternalLink, FolderOpen, ImagePlus, Images, ImageUp, Layers2, Map, Maximize2, Mountain, Pencil, RectangleHorizontal, RectangleVertical, RotateCcw, Save, Sparkles, Square, UserRound, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { toastService } from '../../services/ToastService';
import { useStream } from '../../core/hooks/useStream';
import { gameStore, sceneTableStore } from '../../stores/gameStores';
import { publicAssetUrl } from '../../domain/content/publicAssets';
import { DEFAULT_SCENE_BACKGROUND_FRAMING } from '../../domain/tabletop/sceneBackground';
import { assetService, persistenceService, sceneTableService } from '../../services/serviceRegistry';
import { ActionMenu, Button, ChoiceCard, ConfirmDialog, Dialog, IconButton, Notice, SectionHeader, SegmentedControl, SelectField, Surface, TabButton, Tabs, TextAreaField, TextField, Toolbar, WorldAssetPickerDialog } from '../../ui/components/common';
import { generateRpgImage, imageGatewayConfigured, type ImageGateway } from './imageGateway';
import { imageStyles, type ImageMode, type ImageModel, type ImageQuality, type ImageSize, type ImageStyle } from './prompt';
import { compileManualPrompt, copySketchPng, pastedImageFiles, pngSketchBlob, validateImportedImage } from './manualHandoff';
import { DraftLoader } from './DraftLoader';
import { emptyDraft, switchImageMode, type DraftSession, type ImageDraft } from './imageDraft';
import { SketchCanvas } from './SketchCanvas';
import styles from './ImageGenerator.module.css';

const generators = [
  ['ChatGPT', 'https://chatgpt.com/'],
  ['Gemini', 'https://gemini.google.com/'],
  ['Microsoft Copilot', 'https://copilot.microsoft.com/'],
  ['Алиса AI', 'https://alice.yandex.ru/']
] as const;

interface Result {
  id: number;
  blob: Blob;
  url: string;
  name: string;
  savedAssetId?: string;
}
export interface ImageGeneratorDialogProps {
  standalone?: boolean;
  onClose: () => void;
  initialSceneId?: string;
  /** Authorized server gateway, explicitly available for this session. */
  gateway?: ImageGateway;
  /** Common asset picker can use this callback to select the new file. */
  onAssetSaved?: (assetId: string) => void;
}

export function ImageGeneratorDialog(props: ImageGeneratorDialogProps) {
  return <DraftLoader standalone={props.standalone} onClose={props.onClose} render={({ session, draft, frames }) =>
    <Editor key={session.key} {...props} session={session} initial={draft} frames={frames} />} />;
}

interface EditorProps extends ImageGeneratorDialogProps {
  session: DraftSession;
  initial: ImageDraft;
  frames: ImageData[];
}

function Editor({ standalone, onClose, initialSceneId, onAssetSaved, gateway, session, initial, frames }: EditorProps) {
  const sceneTable = useStream(sceneTableService.sceneTable$);
  const initialGameId = useRef(gameStore.get().id);
  const [draft, setDraft] = useState(initial);
  const { mode, style, description, model, quality, size, sketch } = draft;
  const update = (patch: Partial<ImageDraft>) => setDraft(previous => ({ ...previous, ...patch }));
  const [resetCount, setResetCount] = useState(0);
  const [confirmReset, setConfirmReset] = useState(false);
  const [draftError, setDraftError] = useState('');
  const [draftBusy, setDraftBusy] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [reference, setReference] = useState<{ source: Blob | string }>();
  const [pickingImage, setPickingImage] = useState(false);
  const [results, setResults] = useState<Result[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const workspace = useRef<HTMLDivElement>(null);
  const settings = useRef<HTMLElement>(null);
  const gallery = useRef<HTMLDivElement>(null);
  const [targetScene, setTargetScene] = useState(initialSceneId ?? '');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedSketch, setSavedSketch] = useState<{ png: string; id: string }>();
  const [sketchError, setSketchError] = useState('');
  const sketchAsset = savedSketch && savedSketch.png === sketch && sceneTable.assets[savedSketch.id];
  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [sketchFallback, setSketchFallback] = useState(false);
  const [promptFallback, setPromptFallback] = useState(false);
  const [importing, setImporting] = useState(false);
  const referenceInput = useRef<HTMLInputElement>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const nextId = useRef(1);
  const pending = useRef<AbortController | null>(null);
  const urls = useRef<string[]>([]);
  const mounted = useRef(true);
  const acceptedClose = useRef(false);
  const unsavedResults = results.some(item => !item.savedAssetId);
  const current = results.find(item => item.id === selected);
  const [phonePage, setPhonePage] = useState("sketch");
  const viewingResult = galleryOpen && !!current;
  const showGallery = (show: boolean) => {
    setGalleryOpen(show);
    if (!show) setPhonePage("sketch");
    workspace.current?.scrollTo(0, 0);
    settings.current?.scrollTo(0, 0);
  };
  const configured = !standalone && (!!gateway || imageGatewayConfigured());
  const scenes = Object.values(sceneTable.scenes);

  useEffect(() => () => {
    mounted.current = false;
    pending.current?.abort();
    urls.current.forEach(url => URL.revokeObjectURL(url));
  }, []);
  useEffect(() => {
    if (!viewingResult) return;
    const row = gallery.current;
    const active = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (row && active) row.scrollLeft = active.offsetLeft - (row.clientWidth - active.offsetWidth) / 2;
  }, [viewingResult, selected]);
  const changeMode = (next: ImageMode) => {
    setDraft(current => switchImageMode(current, next));
  };

  const previousSize = useRef(initial.size);
  useLayoutEffect(() => {
    // A format change makes the canvas emit a second update with the resized
    // pixels. Never persist the old PNG under the new dimensions.
    const resizing = previousSize.current !== size;
    previousSize.current = size;
    if (resizing || draft === initial || draft === emptyDraft) return;
    let current = true;
    void session.save(draft).then(
      () => { if (current) setDraftError(''); },
      () => { if (current) setDraftError('Черновик не сохранён. Проверьте свободное место на устройстве.'); }
    );
    return () => { current = false; };
  }, [draft]);

  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (session.stagePending() && !unsavedResults && !busy) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const leave = () => { session.stagePending(); };
    window.addEventListener('beforeunload', guard);
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('beforeunload', guard);
      window.removeEventListener('pagehide', leave);
    };
  }, [session, unsavedResults, busy]);

  const resetDraft = async () => {
    setConfirmReset(false);
    setDraftBusy(true);
    try {
      await session.clear();
      setDraft(emptyDraft);
      setSavedSketch(undefined);
      setSketchError('');
      setReference(undefined);
      setResetCount(v => v + 1);
      setPromptFallback(false);
      setSketchFallback(false);
      setDraftError('');
      showGallery(false);
    } catch {
      setDraftError('Не удалось сбросить черновик. Попробуйте ещё раз.');
    } finally { setDraftBusy(false); }
  };
  const pushResult = (blob: Blob, url: string, name: string) => {
    const id = nextId.current++;
    urls.current.push(url);
    setResults(v => [...v, { id, blob, url, name }]);
    setSelected(id);
    showGallery(true);
  };
  const importResults = async (files: File[]) => {
    if (standalone || !files.length || importing || saving || busy) return;
    setImporting(true); setError(''); setStatus('');
    let imported = 0;
    let invalid = 0;
    for (const file of files) {
      try {
        const blob = validateImportedImage(file);
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.src = url;
        try { await img.decode(); }
        catch { URL.revokeObjectURL(url); throw new Error('Не удалось открыть изображение.'); }
        if (!mounted.current) { URL.revokeObjectURL(url); break; }
        const name = file.name.replace(/\.(png|jpe?g|webp)$/i, '').trim();
        pushResult(blob, url, name && !/^image$/i.test(name) ? name.slice(0,100) : (description.trim().split('\n')[0].slice(0,80) || 'Изображение') + ' — ' + nextId.current);
        imported++;
      } catch { invalid++; }
    }
    if (mounted.current) {
      setImporting(false);
      if (imported) setStatus(imported === 1 ? 'Изображение добавлено в галерею.' : 'Добавлено изображений: ' + imported);
      if (invalid) setError('Некоторые изображения не удалось открыть. Поддерживаются PNG, JPEG и WebP до 32 МБ.');
    }
  };
  const pasteResult = (event: ClipboardEvent) => {
    const files = pastedImageFiles(event.clipboardData);
    if (!files.length) return;
    event.preventDefault();
    void importResults(files);
  };
  const generate = async () => {
    if (pending.current || !configured || (!description.trim() && !sketch)) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const blob = await generateRpgImage({ mode, style, description, sketch, model, quality, size }, controller.signal, gateway);
      if (controller.signal.aborted || !mounted.current) return;
      pushResult(blob, URL.createObjectURL(blob), (description.trim().split('\n')[0].slice(0, 80) || (mode === 'battlemap' ? 'Карта' : 'Изображение')) + ' — ' + nextId.current);
    } catch (error) {
      if (!controller.signal.aborted && mounted.current) setError(error instanceof Error ? error.message : 'Не удалось создать изображение.');
    } finally {
      pending.current = null;
      if (mounted.current) setBusy(false);
    }
  };

  const save = async (sceneId?: string) => {
    if (standalone) return;
    if (!current || saving || busy || importing) return;
    if (gameStore.get().id !== initialGameId.current) { setError('Игра изменилась. Откройте генератор в нужном мире.'); return; }
    if (sceneId && !sceneTableStore.get().scenes[sceneId]) { setError('Сцена больше не существует.'); return; }
    setSaving(true); setError(''); setStatus('');
    try {
      let assetId = current.savedAssetId;
      if (!assetId || !sceneTableStore.get().assets[assetId]) {
        const extension = current.blob.type === 'image/webp' ? 'webp' : current.blob.type === 'image/jpeg' ? 'jpg' : 'png';
        const name = current.name.trim().replace(/[\\/:*?"<>|]/g, '-').slice(0, 100) || 'Изображение';
        const asset = await assetService.saveFile(new File([current.blob], name + '.' + extension, { type: current.blob.type }));
        assetId = asset.id;
        setResults(items => items.map(item => item.id === current.id ? { ...item, savedAssetId: assetId } : item));
      }
      if (gameStore.get().id !== initialGameId.current) { setError('Игра изменилась во время сохранения.'); return; }
      if (sceneId) {
        if (!sceneTableStore.get().scenes[sceneId]) { setError('Картинка сохранена в файлах мира, но сцена больше не существует.'); return; }
        sceneTableService.updateScene(sceneId, {
          backgroundAssetId: assetId,
          backgroundUrl: '',
          backgroundFraming: { ...DEFAULT_SCENE_BACKGROUND_FRAMING }
        });
      }
      setStatus(sceneId ? 'Изображение сохранено и назначено сцене.' : 'Изображение сохранено в файлах мира.');
      onAssetSaved?.(assetId);
    } catch {
      setError('Не удалось сохранить изображение. Попробуйте скачать файл или повторить сохранение.');
    } finally { if (mounted.current) setSaving(false); }
  };
  const requestScene = () => {
    const scene = sceneTable.scenes[targetScene];
    if (!scene || !current) return;
    if (scene.backgroundAssetId || scene.backgroundUrl) setConfirmReplace(true);
    else void save(targetScene);
  };
  const download = () => {
    if (!current) return;
    const anchor = document.createElement('a');
    anchor.href = current.url;
    anchor.download = current.name + (current.blob.type === 'image/webp' ? '.webp' : current.blob.type === 'image/jpeg' ? '.jpg' : '.png');
    anchor.click();
  };
  // Same-document Back does not fire beforeunload. Keep the editor mounted
  // for the same confirmation as Close when the gallery would be discarded.
  const entry = useRef({ url: window.location.href, state: window.history.state });
  useLayoutEffect(() => {
    const traverse = (event: Event) => {
      if (acceptedClose.current || window.location.href === entry.current.url) return;
      if (!saving && !importing && !draftBusy && !busy && !unsavedResults && !draftError && session.stagePending()) return;
      event.preventDefault();
      window.history.pushState(entry.current.state, '', entry.current.url);
      void close();
    };
    window.addEventListener('daggerheart-play:before-traverse', traverse);
    return () => window.removeEventListener('daggerheart-play:before-traverse', traverse);
  }, [session, saving, importing, draftBusy, busy, unsavedResults, draftError, pickingImage]);
  const close = async () => {
    // Escape can arrive before the picker has moved focus into its portal.
    if (pickingImage) { setPickingImage(false); return; }
    if (saving || importing || draftBusy) return;
    setDraftBusy(true);
    try {
      await session.flush();
      if (!mounted.current) return;
      setDraftError('');
      if (busy || unsavedResults) setConfirmClose(true);
      else onClose();
    } catch {
      setDiscard(true);
    } finally { if (mounted.current) setDraftBusy(false); }
  };
  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(compileManualPrompt({ mode, style, description, hasSketch: !!sketch }, size));
      toastService.confirm('Промпт скопирован.');
      setPromptFallback(false);
    } catch {
      setPromptFallback(true);
    }
  };
  const saveSketch = async () => {
    if (standalone || locked || !sketch || sketchAsset) return;
    setSaving(true);
    setSketchError('');
    try {
      const asset = await persistenceService.saveSketch(pngSketchBlob(sketch), initialGameId.current);
      if (mounted.current) setSavedSketch({ png: sketch, id: asset.id });
    } catch {
      setSketchError('Не удалось сохранить скетч в файлы мира. Попробуйте ещё раз.');
    } finally { if (mounted.current) setSaving(false); }
  };
  const copySketch = async () => {
    if (!sketch) return;
    try {
      await copySketchPng(sketch);
      setSketchFallback(false);
      toastService.confirm('Скетч скопирован.');
    } catch {
      setSketchFallback(true);
    }
  };
  const downloadSketch = () => {
    if (!sketch) return;
    const anchor = document.createElement('a');
    anchor.href = sketch;
    anchor.download = 'sketch.png';
    anchor.click();
  };
  const locked = busy || saving || importing || draftBusy;
  const pasteShortcut = navigator.platform.includes('Mac') ? '⌘V' : 'Ctrl+V';
  const canGenerate = configured && !locked && (!!description.trim() || !!sketch);
  return (
    <Dialog aria-label="Генератор изображений" className={styles.dialog} onClose={close}>
      <header className={styles.header}>
        <div className={styles.title}>
          <DraftingCompass size={24} aria-hidden="true" />
          <h2>Генератор изображений</h2>
        </div>
        {current && <Tabs label="Рабочая область" className={styles.views} variant="underline">
          <TabButton active={!viewingResult} onClick={() => showGallery(false)}><Pencil size={15} />Эскиз</TabButton>
          <TabButton active={viewingResult} onClick={() => showGallery(true)}><Images size={16} />Галерея <span className="dh-count-text">({results.length})</span></TabButton>
        </Tabs>}
        <IconButton variant="ghost" title="Сбросить черновик" aria-label="Сбросить черновик" onClick={() => setConfirmReset(true)} disabled={locked}><RotateCcw size={17} /></IconButton>
        <IconButton variant="ghost" title="Закрыть" aria-label="Закрыть генератор" onClick={close} disabled={saving || importing || draftBusy}><X size={21} /></IconButton>
      </header>
      {!viewingResult && <SegmentedControl className={styles.phoneNav} label="Раздел генератора" layout="equal"
        value={phonePage} onChange={page => { setPhonePage(page); workspace.current?.scrollTo(0,0); }} options={[
          {value:"description",label:"Описание"},{value:"sketch",label:"Скетч"},{value:"result",label:"Результат"}
        ]} />}
      <div className={styles.workspace} data-page={viewingResult ? 'gallery' : phonePage} ref={workspace} inert={draftBusy}>
        {(draftError || sketchError) && <Notice role="alert" tone="error" className={styles.draftError}>{[draftError, sketchError].filter(Boolean).join(' ')}</Notice>}
        <Surface elementRef={settings} className={styles.settings} tone="subtle" padding="none">
          <div className={styles.fields} hidden={viewingResult}>
            <SegmentedControl<ImageMode> label="Тип изображения" layout="equal" value={mode} onChange={changeMode}
              options={[
                { value: 'battlemap', label: <span title="Боевая карта"><Map size={18} />Карта</span> },
                { value: 'location', label: <span><Mountain size={18} />Локация</span> },
                { value: 'character', label: <span><UserRound size={18} />Персонаж</span> }
              ]} className={styles.modes} />
            <TextAreaField label="Описание" rows={5} maxLength={6000}
              placeholder={mode === 'battlemap' ? 'Лесная река, деревянный мост и брод ниже по течению…' : mode === 'location' ? 'Портовый город на закате…' : 'Следопыт в плаще с серебряной застёжкой…'}
              value={description} onInput={e => update({ description: e.currentTarget.value })} />
            <SelectField className={styles.styleField} label="Стиль" value={style} onChange={e => update({ style: e.currentTarget.value as ImageStyle })}>
              {Object.entries(imageStyles).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
            </SelectField>
            <div className={styles.format}>
              <span>Формат</span>
              <SegmentedControl<ImageSize> label="Ориентация" size="md" layout="equal" value={size} onChange={size => update({ size })} options={[
                { value: '1536x1024', label: <span title="Горизонтальный"><RectangleHorizontal size={18} />3:2</span> },
                { value: '1024x1024', label: <span title="Квадрат"><Square size={15} />1:1</span> },
                { value: '1024x1536', label: <span title="Вертикальный"><RectangleVertical size={18} />2:3</span> }
              ]} />
            </div>
          </div>
          {!viewingResult && <div className={styles.sketchFiles}>
            <SectionHeader title="Добавить фон" actions={sketch && <small className={styles.muted}>Заменит рисунок</small>} />
            <div className={standalone ? undefined : styles.copyActions}>
              <Button fullWidth={standalone} size="sm" disabled={locked} iconBefore={<ImagePlus size={15} />} aria-label="Загрузить на холст с устройства"
                title="Заменить рисунок на холсте. Это можно отменить." onClick={() => referenceInput.current?.click()}>С устройства</Button>
              {!standalone && <Button size="sm" disabled={locked} iconBefore={<FolderOpen size={15} />} aria-label="Загрузить на холст из файлов мира"
                title="Открыть копию на холсте. Оригинал останется в файлах мира." onClick={() => setPickingImage(true)}>Из файлов мира</Button>}
            </div>
          </div>}
          {viewingResult && <div className={styles.saveFields}>
            <TextField label="Название файла" value={current.name} disabled={saving || !!current.savedAssetId} onInput={e => { const name = e.currentTarget.value; setResults(items => items.map(item => item.id === current.id ? { ...item, name } : item)); }} />
            {current.savedAssetId && !status && <p className={styles.muted}><Check size={14} /> Сохранено в файлах мира</p>}
            {!current.savedAssetId && <Button fullWidth variant="primary" disabled={locked} onClick={() => void save()}>Сохранить в файлы мира</Button>}
            <SelectField label="Поместить на сцену" value={targetScene} onChange={e => setTargetScene(e.currentTarget.value)}>
              <option value="">Выберите сцену</option>
              {scenes.map(scene => <option key={scene.id} value={scene.id}>{scene.name}</option>)}
            </SelectField>
            <Button fullWidth variant="secondary" iconBefore={<Map size={16} />} disabled={!targetScene || locked} onClick={requestScene}>Назначить фоном</Button>
            {status && <Notice tone="success" role="status">{status}</Notice>}
          </div>}
          <div className={styles.handoff}>
            <SectionHeader title="Внешний генератор" />
            <p className={styles.muted}>Сервис откроется в новой вкладке. Вставьте туда {sketch ? 'промпт, а затем скетч' : 'скопированный промпт'}.</p>
            <ActionMenu ariaLabel="Генераторы изображений" items={generators.map(([label, url]) => ({
              id: url, label, icon: <ExternalLink size={14} />,
              onSelect: () => window.open(url, '_blank', 'noopener,noreferrer')
            }))} renderTrigger={props =>
              <Button {...props} fullWidth size="sm" iconBefore={<ExternalLink size={15} />} iconAfter={<ChevronDown size={14} />}>Открыть генератор</Button>
            } />
            <div className={styles.copyActions}>
              <Button variant="secondary" iconBefore={<Copy size={15} />} aria-label="Копировать промпт" title="Копировать описание, стиль и формат в буфер обмена" disabled={!description.trim() && !sketch} onClick={() => void copyPrompt()}>Копировать промпт</Button>
              <Button variant="secondary" iconBefore={<Copy size={15} />} aria-label="Копировать скетч" title="Копировать скетч в буфер обмена (PNG)" disabled={!sketch} onClick={() => void copySketch()}>Копировать скетч</Button>
            </div>
            {promptFallback && <small role="status" className={styles.muted}>Копирование недоступно. Выделите промпт вручную.</small>}
            {sketchFallback && <small role="status" className={styles.muted}>Не удалось скопировать PNG. Скачайте эскиз файлом.</small>}
            {viewingResult && sketchFallback && sketch && <Button fullWidth size="sm" variant="ghost" iconBefore={<Download size={14} />} onClick={downloadSketch}>Скачать скетч на устройство (PNG)</Button>}
            {promptFallback && <TextAreaField label="Готовый промпт" readOnly rows={5} value={compileManualPrompt({ mode, style, description, hasSketch: !!sketch }, size)} />}
          </div>
          {configured && !viewingResult && <div className={styles.generateControls}>
            <div className={styles.divider} />
            <SectionHeader title="Прямая генерация" />
            <SelectField label="Модель OpenAI" value={model} onChange={e => update({ model: e.currentTarget.value as ImageModel })}>
              <option value="gpt-image-2.5-flare">GPT Image 2.5 Flare</option>
              <option value="gpt-image-2.5-sunburst">GPT Image 2.5 Sunburst</option>
              <option value="gpt-image-2.6-flare">GPT Image 2.6 Flare</option>
              <option value="gpt-image-2.6-sunburst">GPT Image 2.6 Sunburst</option>
            </SelectField>
            <SelectField label="Качество" value={quality} onChange={e => update({ quality: e.currentTarget.value as ImageQuality })}>
              <option value="low">Низкое — быстрый черновик</option>
              <option value="medium">Среднее</option>
              <option value="high">Высокое</option>
            </SelectField>
            <p className={styles.muted}>Один запрос расходует одну генерацию.</p>
            <Button fullWidth variant="primary" iconBefore={<Sparkles size={17} />} disabled={!canGenerate} onClick={() => void generate()}>{busy ? 'Генерация…' : 'Сгенерировать'}</Button>
          </div>}
          {busy && <Button fullWidth variant="ghost" onClick={() => pending.current?.abort()}>Отменить запрос</Button>}
          {!standalone && <>
            <div className={styles.importZone} data-dragging={dragging} tabIndex={0} role="group" aria-label="Вставить готовое изображение" onPaste={pasteResult}
              onDragOver={e => { if (Array.from(e.dataTransfer?.types ?? []).includes('Files')) { e.preventDefault(); setDragging(true); } }}
              onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
              onDrop={e => { setDragging(false); const files = Array.from(e.dataTransfer?.files ?? []); if (files.length) { e.preventDefault(); void importResults(files); } }}>
              <Button variant="ghost" fullWidth disabled={locked} iconBefore={<ImageUp size={18} />}
                onClick={() => importInput.current?.click()}>{importing ? 'Открываем…' : viewingResult ? 'Загрузить ещё' : 'Загрузить результат'}</Button>
              <small>Перетащите или вставьте картинку ({pasteShortcut}), чтобы сохранить её в файлах мира.</small>
            </div>
            <input ref={importInput} hidden type="file" multiple accept="image/png,image/jpeg,image/webp" onChange={e => { const files = Array.from(e.currentTarget.files ?? []); e.currentTarget.value = ''; void importResults(files); }} />
          </>}
          {error && <Notice tone="error" role="alert">{error}</Notice>}
        </Surface>
        <div className={styles.stage}>
          <div className={styles.canvasPanel} hidden={viewingResult}>
            <SketchCanvas referenceInput={referenceInput} key={resetCount} active={!viewingResult && !draftBusy && !pickingImage} onChange={update} onSettings={tools => update({ tools })}
              initial={resetCount ? emptyDraft : initial} frames={resetCount ? [] : frames} reference={reference} size={size}>
              <div className={styles.sketchOutput} role="group" aria-label="Сохранение скетча">
                {!standalone && (sketchAsset
                  ? <span role="status" className={styles.saved} title={sketchAsset.name + ' в файлах мира'}><Check size={14} /> {sketchAsset.name} в мире</span>
                  : <Button size="sm" iconBefore={<Save size={15} />} disabled={!sketch || locked}
                      title="Сохранить скетч в файлы мира" aria-label="Сохранить скетч в файлы мира"
                      onClick={() => void saveSketch()}>Сохранить в файлы мира</Button>)}
                <Button variant={standalone ? "secondary" : "ghost"} size="sm" disabled={!sketch} title="Скачать скетч на устройство" aria-label="Скачать скетч на устройство (PNG)"
                  iconBefore={<Download size={14} />} onClick={downloadSketch}>{standalone ? 'Скачать скетч (PNG)' : 'Скачать PNG'}</Button>
              </div>
            </SketchCanvas>
          </div>
          {viewingResult && <section className={styles.resultPanel} aria-label="Галерея">
            <Toolbar className={styles.resultActions}>
              <Button variant="secondary" iconBefore={<Layers2 size={16} />} onClick={() => { setReference({ source: current.blob }); showGallery(false); }}>Рисовать поверх</Button>
              <Button variant="secondary" iconBefore={<Download size={16} />} onClick={download}>Скачать</Button>
              <IconButton variant="ghost" aria-label="Развернуть изображение" title="Развернуть изображение" onClick={() => setPreviewOpen(true)}><Maximize2 size={18} /></IconButton>
            </Toolbar>
            <div className={styles.resultPreview}><img src={current.url} alt="Изображение в галерее" /></div>
            <div ref={gallery} className={styles.gallery} role="group" aria-label="Варианты">
              {results.map(item => <ChoiceCard key={item.id} className={styles.thumbnail} aria-label={'Вариант ' + item.id}
                selected={item.id === selected} aria-pressed={item.id === selected} title={item.name} disabled={saving || importing}
                onClick={() => { setSelected(item.id); setStatus(''); setError(''); }}>
                <img src={item.url} alt="" />
                <span>{item.id}</span>
              </ChoiceCard>)}
            </div>
          </section>}
        </div>
      </div>
      {!standalone && pickingImage && <WorldAssetPickerDialog kind="image" onClose={() => setPickingImage(false)}
        onSelect={async asset => {
          const source = asset.storage === 'remote' ? publicAssetUrl(asset.url ?? '') : await assetService.getBlob(asset.id);
          if (!source) throw new Error('Изображение недоступно на этом устройстве.');
          setReference({ source });
        }} />}
      {previewOpen && current && <Dialog aria-label="Просмотр изображения" className={styles.fullPreview} onClose={() => setPreviewOpen(false)}>
        <header className={styles.header}>
          <div><h2>{current.name}</h2></div>
          <Button size="sm" iconBefore={<Download size={15} />} onClick={download}>Скачать</Button>
          <IconButton aria-label="Закрыть просмотр" variant="ghost" onClick={() => setPreviewOpen(false)}><X size={20} /></IconButton>
        </header>
        <div className={styles.fullPreviewImage}><img src={current.url} alt="Полноразмерное изображение" /></div>
      </Dialog>}
      {confirmReplace && <ConfirmDialog title="Заменить фон сцены?" body="Текущая картинка останется в файлах мира. Новый фон будет назначен выбранной сцене." destructive={false} confirmLabel="Заменить" onCancel={() => setConfirmReplace(false)} onConfirm={() => { setConfirmReplace(false); void save(targetScene); }} />}
      {confirmReset && <ConfirmDialog title="Сбросить черновик?" body={standalone ? "Описание, эскиз и настройки будут сброшены." : "Описание, эскиз и настройки этого мира будут сброшены. Галерея и файлы мира останутся."}
        confirmLabel="Сбросить" onCancel={() => setConfirmReset(false)} onConfirm={() => void resetDraft()} />}
      {(confirmClose || discard) && <ConfirmDialog title={discard ? 'Закрыть без сохранения?' : 'Закрыть генератор?'}
        body={[
          discard && 'Не удалось сохранить черновик. Последние изменения будут потеряны.',
          busy && 'Запрос будет отменён локально, но уже начатая генерация может быть оплачена.',
          unsavedResults && 'В галерее есть несохранённые изображения. При закрытии они будут потеряны.'
        ].filter(Boolean).join(' ')}
        confirmLabel={discard ? 'Закрыть без сохранения' : 'Закрыть'}
        onCancel={() => { setConfirmClose(false); setDiscard(false); }}
        onConfirm={() => { acceptedClose.current = true; pending.current?.abort(); onClose(); }} />}
    </Dialog>
  );
}
