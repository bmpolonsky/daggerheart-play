/** @jsxImportSource preact */
import { Circle, Eraser, Grid3X3, ImagePlus, Minus, PaintBucket, Pencil, Pipette, Redo2, Square, Trash2, Undo2 } from 'lucide-react';
import { useLayoutEffect, useEffect, useRef, useState } from 'preact/hooks';
import { Button, ConfirmDialog, IconButton, Notice, RangeField, Toolbar } from '../../ui/components/common';
import type { ImageSize } from './prompt';
import { fitSketch, sketchFrames } from './sketchGeometry';
import styles from './ImageGenerator.module.css';

type Tool = 'pen' | 'eraser' | 'rect' | 'circle' | 'line';
type Point = { x: number; y: number };
const palette = [
  ['Белый', '#ffffff'], ['Песок', '#e2b474'], ['Лес', '#83b991'], ['Вода', '#69a9db'], ['Красный', '#e47b73']
] as const;
const MAX_HISTORY = 30;
const tools = [
  { id: 'pen', label: 'Карандаш (B)', Icon: Pencil },
  { id: 'eraser', label: 'Ластик (E)', Icon: Eraser },
  { id: 'rect', label: 'Прямоугольник', Icon: Square },
  { id: 'circle', label: 'Окружность', Icon: Circle },
  { id: 'line', label: 'Отрезок', Icon: Minus }
] as const;

const colored = (image: ImageData) => {
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) if (data[i] || data[i + 1] || data[i + 2]) return true;
  return false;
};

export function SketchCanvas({ onChange, reference, size }: { size: ImageSize; onChange: (data: string | null) => void; reference?: { url: string; serial: number } }) {
  const { width: frameWidth, height: frameHeight } = sketchFrames[size];
  const aspectRatio = frameWidth + ' / ' + frameHeight;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const history = useRef<ImageData[]>([]);
  const index = useRef(0);
  const stroke = useRef<{ id: number; start: Point; last: Point; snapshot: ImageData; tool: Tool; color: string; width: number; fill: boolean } | null>(null);
  const [position, setPosition] = useState({ index: 0, count: 1 });
  const [blank, setBlank] = useState(true);
  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState('#ffffff');
  const [width, setWidth] = useState(8);
  const [fill, setFill] = useState(false);
  const [grid, setGrid] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [error, setError] = useState('');
  const changeRef = useRef(onChange);
  changeRef.current = onChange;

  const context = () => canvasRef.current?.getContext('2d', { willReadFrequently: true });
  const emit = (image: ImageData) => {
    setPosition({ index: index.current, count: history.current.length });
    const hasInk = colored(image);
    setBlank(!hasInk);
    changeRef.current(hasInk ? canvasRef.current?.toDataURL('image/png') ?? null : null);
  };
  const commit = () => {
    const ctx = context();
    if (!ctx) return;
    const image = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
    history.current = [...history.current.slice(0, index.current + 1), image].slice(-MAX_HISTORY);
    index.current = history.current.length - 1;
    emit(image);
  };
  const paintReference = (ctx: CanvasRenderingContext2D, source: HTMLCanvasElement | HTMLImageElement) => {
    const { x, y, width, height } = fitSketch(source, ctx.canvas);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.drawImage(source, x, y, width, height);
  };
  // Always reframe from the original history entry. Changing the format alone
  // must neither resample the source repeatedly nor consume an undo step.
  const restore = (image: ImageData) => {
    const ctx = context();
    if (!ctx) return;
    if (image.width === frameWidth && image.height === frameHeight) {
      ctx.putImageData(image, 0, 0);
    } else {
      const source = document.createElement('canvas');
      source.width = image.width;
      source.height = image.height;
      source.getContext('2d')!.putImageData(image, 0, 0);
      paintReference(ctx, source);
    }
    emit(image);
  };
  useLayoutEffect(() => {
    stroke.current = null;
    const image = history.current[index.current];
    if (image) restore(image);
    else reset();
  }, [size]);
  const travel = (delta: number) => {
    if (stroke.current) return;
    const next = index.current + delta;
    const image = history.current[next];
    if (!image) return;
    index.current = next;
    restore(image);
  };
  const reset = () => {
    if (stroke.current) return;
    const ctx = context();
    if (!ctx) return;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, frameWidth, frameHeight);
    commit();
  };
  const importImage = async (url: string) => {
    const img = new Image();
    img.src = url;
    try { await img.decode(); }
    catch { setError('Не удалось открыть изображение.'); return; }
    const ctx = context();
    if (!ctx || stroke.current) return;
    paintReference(ctx, img);
    commit();
    setError('');
  };
  useEffect(() => {
    if (reference) void importImage(reference.url);
  }, [reference?.serial]);
  const upload = async (file?: File) => {
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 20 * 1024 * 1024) {
      setError('Выберите PNG, JPEG или WebP до 20 МБ.');
      return;
    }
    const url = URL.createObjectURL(file);
    try { await importImage(url); } finally { URL.revokeObjectURL(url); }
  };

  const coordinates = (event: PointerEvent): Point => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * frameWidth / rect.width, y: (event.clientY - rect.top) * frameHeight / rect.height };
  };
  const drawTo = (point: Point) => {
    const ctx = context(), current = stroke.current;
    if (!ctx || !current) return;
    const { start, last, snapshot, tool: selected, color: ink, width: lineWidth } = current;
    ctx.lineWidth = lineWidth; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = ink; ctx.fillStyle = ink;
    if (selected === 'pen' || selected === 'eraser') {
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(point.x, point.y);
      ctx.stroke();
      ctx.beginPath(); ctx.arc(point.x, point.y, lineWidth / 2, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.putImageData(snapshot, 0, 0);
      ctx.beginPath();
      if (selected === 'rect') ctx.rect(start.x, start.y, point.x - start.x, point.y - start.y);
      else if (selected === 'circle') ctx.arc(start.x, start.y, Math.hypot(point.x - start.x, point.y - start.y), 0, Math.PI * 2);
      else { ctx.moveTo(start.x, start.y); ctx.lineTo(point.x, point.y); }
      if (current.fill && selected !== 'line') ctx.fill();
      ctx.stroke();
    }
    current.last = point;
  };
  const start = (event: PointerEvent) => {
    const ctx = context();
    if (!ctx || stroke.current || event.button !== 0) return;
    event.preventDefault();
    setBlank(false);
    canvasRef.current?.focus({ preventScroll: true });
    canvasRef.current?.setPointerCapture(event.pointerId);
    const point = coordinates(event);
    stroke.current = { id: event.pointerId, start: point, last: point, snapshot: ctx.getImageData(0, 0, frameWidth, frameHeight), tool, color: tool === 'eraser' ? '#000000' : color, width, fill };
    if (tool === 'pen' || tool === 'eraser') drawTo(point);
  };
  const end = (event: PointerEvent, cancel = false) => {
    const current = stroke.current;
    if (!current || current.id !== event.pointerId) return;
    if (cancel) context()?.putImageData(current.snapshot, 0, 0);
    else drawTo(coordinates(event));
    stroke.current = null;
    if (canvasRef.current?.hasPointerCapture(event.pointerId)) canvasRef.current.releasePointerCapture(event.pointerId);
    if (!cancel) commit();
    else setBlank(!colored(current.snapshot));
  };
  const keyboard = (event: KeyboardEvent) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement) return;
    const key = event.key.toLowerCase();
    if (event.ctrlKey || event.metaKey) {
      if (key === 'z' || key === 'y') { event.preventDefault(); travel(key === 'y' || event.shiftKey ? 1 : -1); }
      return;
    }
    if (key === 'b') setTool('pen');
    if (key === 'e') setTool('eraser');
    if (key === 'g') setGrid(v => !v);
    if (key === '[') setWidth(v => Math.max(1, v - 2));
    if (key === ']') setWidth(v => Math.min(50, v + 2));
  };
  const chooseColor = (ink: string) => {
    setColor(ink);
    if (tool === 'eraser') setTool('pen');
  };
  const shape = tool === 'circle' || tool === 'rect';
  return (
    <section className={styles.sketch} aria-label="Эскиз" onKeyDown={keyboard}>
      <Toolbar className={styles.sketchTools} aria-label="Инструменты эскиза">
        <div className={styles.toolGroup}>
          {tools.map(({ id, label, Icon }) => <IconButton key={id} variant={tool === id ? 'primary' : 'ghost'} aria-pressed={tool === id} aria-label={label} title={label} onClick={() => setTool(id)}><Icon size={18} /></IconButton>)}
          <IconButton variant={shape && fill ? 'primary' : 'ghost'} aria-label="Заливка" title="Заливка фигур" aria-pressed={shape && fill} disabled={!shape} onClick={() => setFill(v => !v)}><PaintBucket size={17} /></IconButton>
        </div>
        <div className={styles.toolGroup} role="group" aria-label="Палитра">
          {palette.map(([label, value]) => <IconButton key={value} size="sm" variant="ghost" aria-label={label} title={label} aria-pressed={color === value && tool !== 'eraser'} onClick={() => chooseColor(value)}>
            <span className={styles.swatch} style={{ backgroundColor: value }} />
          </IconButton>)}
          <label className={styles.color} title="Выбрать другой цвет">
            <Pipette size={16} />
            <input aria-label="Цвет кисти" type="color" value={color} onInput={e => chooseColor(e.currentTarget.value)} />
          </label>
        </div>
        <div className={styles.range}><RangeField label="Толщина" size="compact" min={1} max={50} value={width} valueLabel={width + ' px'} onInput={e => setWidth(Number(e.currentTarget.value))} /></div>
      </Toolbar>
      <input ref={fileRef} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={e => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; void upload(file); }} />
      <div className={styles.canvasStage} style={{ aspectRatio }}>
        <div className={styles.canvasFrame} style={{ aspectRatio, width: 'min(100%, ' + (100 * frameWidth / frameHeight) + 'cqh)' }}>
          <canvas ref={canvasRef} tabIndex={0} aria-label="Полотно эскиза" width={frameWidth} height={frameHeight}
            onPointerDown={start} onPointerMove={e => { if (stroke.current?.id === e.pointerId) drawTo(coordinates(e)); }} onPointerUp={e => end(e)} onPointerCancel={e => end(e, true)} />
          {grid && <div aria-hidden="true" className={styles.grid} style={{ backgroundSize: (4000 / frameWidth) + '% ' + (4000 / frameHeight) + '%' }} />}
          {blank && <div className={styles.blank} aria-hidden="true"><Pencil size={24} />Нарисуйте эскиз<small>или оставьте холст пустым</small></div>}
        </div>
      </div>
      {error && <Notice tone="error" role="alert">{error}</Notice>}
      <Toolbar className={styles.utilities} aria-label="Холст">
        <Button variant="secondary" aria-label="Загрузить референс" iconBefore={<ImagePlus size={16} />} onClick={() => fileRef.current?.click()}>Референс</Button>
        <small className={styles.muted}>{frameWidth} × {frameHeight} px</small>
        <div className={styles.toolGroup}>
          <IconButton variant={grid ? 'primary' : 'ghost'} aria-pressed={grid} aria-label="Сетка эскиза (G)" title="Сетка только в редакторе (G)" onClick={() => setGrid(v => !v)}><Grid3X3 size={17} /></IconButton>
          <IconButton variant="ghost" disabled={position.index === 0} aria-label="Отменить" title="Отменить (Ctrl/⌘+Z)" onClick={() => travel(-1)}><Undo2 size={18} /></IconButton>
          <IconButton variant="ghost" disabled={position.index >= position.count - 1} aria-label="Повторить" title="Повторить (Ctrl/⌘+Shift+Z)" onClick={() => travel(1)}><Redo2 size={18} /></IconButton>
          <IconButton variant="ghost" disabled={blank} aria-label="Очистить эскиз" title="Очистить эскиз" onClick={() => setConfirmClear(true)}><Trash2 size={17} /></IconButton>
        </div>
      </Toolbar>
      {confirmClear && <ConfirmDialog title="Очистить эскиз?" body="Очистку можно отменить кнопкой «Отменить»." confirmLabel="Очистить" onCancel={() => setConfirmClear(false)} onConfirm={() => { reset(); setConfirmClear(false); }} />}
    </section>
  );
}
