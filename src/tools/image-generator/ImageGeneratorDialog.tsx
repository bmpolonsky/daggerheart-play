/** @jsxImportSource preact */
import { ClipboardPaste, Copy, Download, ExternalLink, Image as ImageIcon, ImagePlus, Layers2, Map, Maximize2, Sparkles, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useStream } from '../../core/hooks/useStream';
import { gameStore, sceneTableStore } from '../../stores/gameStores';
import { DEFAULT_SCENE_BACKGROUND_FRAMING } from '../../domain/tabletop/sceneBackground';
import { assetService, sceneTableService } from '../../services/serviceRegistry';
import { Badge, Button, ConfirmDialog, Dialog, EmptyState, IconButton, Notice, SectionHeader, SelectField, Surface, TextAreaField, TextField, Toolbar } from '../../ui/components/common';
import { generateRpgImage, imageGatewayConfigured, type ImageGateway } from './imageGateway';
import { imageStyles, type ImageMode, type ImageModel, type ImageQuality, type ImageSize, type ImageStyle } from './prompt';
import { compileManualPrompt, copySketchPng, pastedImageFiles, validateImportedImage } from './manualHandoff';
import { SketchCanvas } from './SketchCanvas';
import styles from './ImageGenerator.module.css';

interface Result {
  id: number;
  blob: Blob;
  url: string;
  name: string;
  savedAssetId?: string;
}
export interface ImageGeneratorDialogProps {
  onClose: () => void;
  initialSceneId?: string;
  /** Authorized server gateway, explicitly available for this session. */
  gateway?: ImageGateway;
  /** Common asset picker can use this callback to select the new file. */
  onAssetSaved?: (assetId: string) => void;
}

export function ImageGeneratorDialog({ onClose, initialSceneId, onAssetSaved, gateway }: ImageGeneratorDialogProps) {
  const sceneTable = useStream(sceneTableService.sceneTable$);
  const initialGameId = useRef(gameStore.get().id);
  const [mode, setMode] = useState<ImageMode>('battlemap');
  const [style, setStyle] = useState<ImageStyle>('realistic');
  const [description, setDescription] = useState('');
  const [model, setModel] = useState<ImageModel>('gpt-image-2.5-flare');
  const [quality, setQuality] = useState<ImageQuality>('medium');
  const [size, setSize] = useState<ImageSize>('1536x1024');
  const [sketch, setSketch] = useState<string | null>(null);
  const [reference, setReference] = useState<{ url: string; serial: number }>();
  const [results, setResults] = useState<Result[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [targetScene, setTargetScene] = useState(initialSceneId ?? '');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [sketchFallback, setSketchFallback] = useState(false);
  const [promptFallback, setPromptFallback] = useState(false);
  const [importing, setImporting] = useState(false);
  const importInput = useRef<HTMLInputElement>(null);
  const nextId = useRef(1);
  const pending = useRef<AbortController | null>(null);
  const urls = useRef<string[]>([]);
  const mounted = useRef(true);
  const current = results.find(item => item.id === selected);
  const configured = !!gateway || imageGatewayConfigured();
  const scenes = Object.values(sceneTable.scenes);

  useEffect(() => () => {
    mounted.current = false;
    pending.current?.abort();
    urls.current.forEach(url => URL.revokeObjectURL(url));
  }, []);
  const changeMode = (next: ImageMode) => {
    setMode(next);
    setSize(next === 'character' ? '1024x1536' : '1536x1024');
  };
  const pushResult = (blob: Blob, url: string, name: string) => {
    const id = nextId.current++;
    urls.current.push(url);
    setResults(v => [...v, { id, blob, url, name }]);
    setSelected(id);
  };
  const importResults = async (files: File[]) => {
    if (!files.length || importing || saving || busy) return;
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
  const close = () => {
    if (saving || importing) return;
    if (busy || sketch || description.trim() || results.some(item => !item.savedAssetId)) setConfirmClose(true);
    else onClose();
  };
  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(compileManualPrompt({ mode, style, description, hasSketch: !!sketch }, size));
      setCopyStatus('Промпт скопирован.');
      setPromptFallback(false);
    } catch {
      setPromptFallback(true);
      setCopyStatus('Копирование недоступно. Выделите промпт вручную.');
    }
  };
  const copySketch = async () => {
    if (!sketch) return;
    try {
      await copySketchPng(sketch);
      setSketchFallback(false);
      setCopyStatus('Эскиз скопирован как PNG.');
    } catch {
      setSketchFallback(true);
      setCopyStatus('Не удалось скопировать PNG. Скачайте эскиз файлом.');
    }
  };
  const openChatGPT = () => { window.open('https://chatgpt.com/', '_blank', 'noopener,noreferrer'); };
  const downloadSketch = () => {
    if (!sketch) return;
    const anchor = document.createElement('a');
    anchor.href = sketch;
    anchor.download = 'sketch.png';
    anchor.click();
  };
  const canGenerate = configured && !busy && !importing && (!!description.trim() || !!sketch);
  return (
    <Dialog aria-label="Генератор изображений" className={styles.dialog} onClose={close}>
      <header className={styles.header}>
        <div>
          <span className={styles.eyebrow}>МАСТЕРСКАЯ · ФАЙЛЫ МИРА</span>
          <h2>Генератор изображений</h2>
        </div>
        <Badge tone={configured ? 'success' : 'neutral'}>{configured ? 'OpenAI подключён' : 'Через ChatGPT'}</Badge>
        <IconButton variant="ghost" title="Закрыть" aria-label="Закрыть генератор" onClick={close} disabled={saving || importing}><X size={21} /></IconButton>
      </header>
      <div className={styles.workspace}>
        <Surface className={styles.settings} padding="md" tone="subtle">
          <SectionHeader eyebrow="01 / Задача" title="Что создать" />
          <SelectField label="Тип изображения" value={mode} onChange={e => changeMode(e.currentTarget.value as ImageMode)}>
            <option value="battlemap">Боевая карта</option>
            <option value="location">Локация</option>
            <option value="character">Персонаж</option>
          </SelectField>
          <TextAreaField label="Описание" rows={6} maxLength={6000} placeholder="Например: лесная река, деревянный мост и мелководный брод. Тропинки ведут к обоим переходам." value={description} onInput={e => setDescription(e.currentTarget.value)} />
          <SelectField label="Стиль" value={style} onChange={e => setStyle(e.currentTarget.value as ImageStyle)}>
            {Object.entries(imageStyles).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
          </SelectField>
          <SelectField label="Ориентация" value={size} onChange={e => setSize(e.currentTarget.value as ImageSize)}>
            <option value="1536x1024">Горизонтальное · 3:2</option>
            <option value="1024x1024">Квадрат · 1:1</option>
            <option value="1024x1536">Вертикальное · 2:3</option>
          </SelectField>
          <div className={styles.divider} />
          <SectionHeader title="Через ChatGPT" />
          <p className={styles.muted}>Откройте ChatGPT, вставьте скетч и промпт отдельно, затем верните готовое изображение в галерею.</p>
          <div className={styles.handoffActions}>
            <Button fullWidth variant="primary" iconBefore={<ExternalLink size={16} />} onClick={openChatGPT}>Открыть ChatGPT</Button>
            <Button fullWidth variant="secondary" iconBefore={<Copy size={16} />} disabled={!sketch} onClick={() => void copySketch()}>Копировать скетч</Button>
            <Button fullWidth variant="secondary" iconBefore={<Copy size={16} />} disabled={!description.trim() && !sketch} onClick={() => void copyPrompt()}>Копировать промпт</Button>
          </div>
          {sketchFallback && <Button fullWidth size="sm" variant="ghost" iconBefore={<Download size={14} />} onClick={downloadSketch}>Скачать эскиз (PNG)</Button>}
          {promptFallback && <TextAreaField label="Готовый промпт" readOnly rows={5} value={compileManualPrompt({ mode, style, description, hasSketch: !!sketch }, size)} />}
          {copyStatus && <small role="status" className={styles.muted}>{copyStatus}</small>}
          {configured && <>
            <div className={styles.divider} />
            <SectionHeader title="Прямая генерация" />
            <SelectField label="Модель OpenAI" value={model} onChange={e => setModel(e.currentTarget.value as ImageModel)}>
              <option value="gpt-image-2.5-flare">GPT Image 2.5 Flare</option>
              <option value="gpt-image-2.5-sunburst">GPT Image 2.5 Sunburst</option>
              <option value="gpt-image-2.6-flare">GPT Image 2.6 Flare</option>
              <option value="gpt-image-2.6-sunburst">GPT Image 2.6 Sunburst</option>
            </SelectField>
            <SelectField label="Качество" value={quality} onChange={e => setQuality(e.currentTarget.value as ImageQuality)}>
              <option value="low">Низкое · быстрый черновик</option>
              <option value="medium">Среднее</option>
              <option value="high">Высокое</option>
            </SelectField>
            <p className={styles.muted}>Один запрос создаёт одно изображение и расходует лимит генераций. Текст не отправляется на отдельную LLM.</p>
            <Button fullWidth variant="primary" iconBefore={<Sparkles size={17} />} disabled={!canGenerate} onClick={() => void generate()}>{busy ? 'Генерация…' : 'Сгенерировать'}</Button>
            {busy && <Button fullWidth variant="ghost" onClick={() => pending.current?.abort()}>Отменить запрос</Button>}
          </>}
        </Surface>
        <Surface className={styles.canvasPanel} padding="md" tone="subtle">
          <SectionHeader eyebrow="02 / Композиция" title="Эскиз" subtitle={mode === 'battlemap' ? 'Геометрия и проходы · взгляд строго сверху' : 'Задайте композицию свободным наброском'} />
          <SketchCanvas onChange={setSketch} reference={reference} />
        </Surface>
        <Surface className={styles.resultPanel} padding="md" tone="subtle">
          <SectionHeader eyebrow="03 / Результат" title="Изображения" actions={results.length > 0 && <><Badge>{results.length}</Badge><IconButton variant="ghost" size="md" aria-label="Развернуть изображение" onClick={() => setPreviewOpen(true)}><Maximize2 size={17} /></IconButton></>} />
          <div className={styles.resultPreview}>
            {current ? <img src={current.url} alt="Изображение в галерее" /> : <EmptyState icon={<ImageIcon size={36} />} title={busy ? 'Создаём изображение' : 'Пока пусто'} body={busy ? 'Генерация может занять несколько минут.' : 'Верните результат из ChatGPT.'} />}
          </div>
          <div className={styles.importZone} tabIndex={0} role="group" aria-label="Вставить готовое изображение" onPaste={pasteResult}
            onDragOver={e => { if (Array.from(e.dataTransfer?.types ?? []).includes('Files')) e.preventDefault(); }}
            onDrop={e => { const files = Array.from(e.dataTransfer?.files ?? []); if (files.length) { e.preventDefault(); void importResults(files); } }}>
            <ClipboardPaste size={20} aria-hidden="true" />
            <div><strong>Вставьте изображение</strong><small>Нажмите сюда, затем Ctrl/⌘+V или перетащите файл</small></div>
            <Button size="sm" fullWidth variant="secondary" iconBefore={<ImagePlus size={14} />} disabled={importing || busy || saving} onClick={() => importInput.current?.click()}>{importing ? 'Открываем…' : 'Загрузить файл'}</Button>
          </div>
          <input ref={importInput} hidden type="file" multiple accept="image/png,image/jpeg,image/webp" onChange={e => { const files = Array.from(e.currentTarget.files ?? []); e.currentTarget.value = ''; void importResults(files); }} />
          {status && <Notice tone="success" role="status">{status}</Notice>}
          {error && <Notice tone="error" role="alert">{error}</Notice>}
          {results.length > 1 && <div className={styles.gallery} role="group" aria-label="Варианты">
            {results.map(item => <button key={item.id} className={styles.thumbnail} aria-label={'Вариант ' + item.id} aria-pressed={item.id === selected} onClick={() => { setSelected(item.id); setStatus(''); }}>
              <img src={item.url} alt="" />
              <span>{item.id}</span>
            </button>)}
          </div>}
          {current && <>
            <TextField label="Название файла" value={current.name} disabled={!!current.savedAssetId} onInput={e => { const name = e.currentTarget.value; setResults(items => items.map(item => item.id === current.id ? { ...item, name } : item)); }} />
            <Toolbar className={styles.resultActions}>
              <Button grow variant="secondary" size="sm" iconBefore={<Download size={14} />} onClick={download}>Скачать</Button>
              <Button grow variant="secondary" size="sm" iconBefore={<Layers2 size={14} />} onClick={() => setReference({ url: current.url, serial: Date.now() })}>В эскиз</Button>
            </Toolbar>
            {current.savedAssetId ? <p role="status" className={styles.muted}>Сохранено в файлах мира</p> : <Button fullWidth variant="primary" size="sm" disabled={saving || busy || importing} onClick={() => void save()}>Сохранить в файлы мира</Button>}
            <div className={styles.divider} />
            <SelectField label="Поместить на сцену" value={targetScene} onChange={e => setTargetScene(e.currentTarget.value)}>
              <option value="">Выберите сцену</option>
              {scenes.map(scene => <option key={scene.id} value={scene.id}>{scene.name}</option>)}
            </SelectField>
            <Button fullWidth size="sm" variant="secondary" iconBefore={<Map size={14} />} disabled={!targetScene || saving || busy || importing} onClick={requestScene}>Назначить фоном</Button>
          </>}
        </Surface>
      </div>
      {previewOpen && current && <Dialog aria-label="Просмотр изображения" className={styles.fullPreview} onClose={() => setPreviewOpen(false)}>
        <header className={styles.header}>
          <div><h2>{current.name}</h2></div>
          <Button size="sm" iconBefore={<Download size={15} />} onClick={download}>Скачать</Button>
          <IconButton aria-label="Закрыть просмотр" variant="ghost" onClick={() => setPreviewOpen(false)}><X size={20} /></IconButton>
        </header>
        <div className={styles.fullPreviewImage}><img src={current.url} alt="Полноразмерное изображение" /></div>
      </Dialog>}
      {confirmReplace && <ConfirmDialog title="Заменить фон сцены?" body="Текущая картинка останется в файлах мира. Новый фон будет назначен выбранной сцене." destructive={false} confirmLabel="Заменить" onCancel={() => setConfirmReplace(false)} onConfirm={() => { setConfirmReplace(false); void save(targetScene); }} />}
      {confirmClose && <ConfirmDialog title="Закрыть генератор?" body={busy ? 'Запрос будет отменён локально, но уже начатая генерация может быть оплачена. Несохранённые результаты и эскиз будут потеряны.' : 'Несохранённые результаты и эскиз будут потеряны. Файлы мира останутся.'} confirmLabel="Закрыть" onCancel={() => setConfirmClose(false)} onConfirm={() => { pending.current?.abort(); onClose(); }} />}
    </Dialog>
  );
}
