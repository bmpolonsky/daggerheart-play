/** @jsxImportSource preact */
import { Circle, Eraser, Grid3X3, ImagePlus, Minus, Pencil, Redo2, Square, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button, ConfirmDialog, IconButton, Notice, RangeField, Toolbar } from '../../ui/components/common';
import styles from './ImageGenerator.module.css';

type Tool = 'pen' | 'eraser' | 'rect' | 'circle' | 'line';
type Point = { x: number; y: number };
const WIDTH = 960;
const HEIGHT = 640;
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

export function SketchCanvas({ onChange, reference }: { onChange: (data: string | null) => void; reference?: { url: string; serial: number } }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const history = useRef<ImageData[]>([]);
  const index = useRef(0);
  const stroke = useRef<{ id: number; start: Point; last: Point; snapshot: ImageData; tool: Tool; color: string; width: number; fill: boolean } | null>(null);
  const [position, setPosition] = useState({ index: 0, count: 1 });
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
    changeRef.current(colored(image) ? canvasRef.current?.toDataURL('image/png') ?? null : null);
  };
  const commit = () => {
    const ctx = context();
    if (!ctx) return;
    const image = ctx.getImageData(0, 0, WIDTH, HEIGHT);
    history.current = [...history.current.slice(0, index.current + 1), image].slice(-MAX_HISTORY);
    index.current = history.current.length - 1;
    emit(image);
  };
  useEffect(() => {
    const ctx = context();
    if (!ctx) return;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    history.current = [ctx.getImageData(0, 0, WIDTH, HEIGHT)];
    index.current = 0;
    emit(history.current[0]);
  }, []);
  const travel = (delta: number) => {
    if (stroke.current) return;
    const next = index.current + delta;
    const image = history.current[next];
    if (!image) return;
    index.current = next;
    context()?.putImageData(image, 0, 0);
    emit(image);
  };
  const reset = () => {
    if (stroke.current) return;
    const ctx = context();
    if (!ctx) return;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    commit();
  };
  const importImage = async (url: string) => {
    const img = new Image();
    img.src = url;
    try { await img.decode(); }
    catch { setError('Не удалось открыть изображение.'); return; }
    const ctx = context();
    if (!ctx || stroke.current) return;
    const scale = Math.min(WIDTH / img.width, HEIGHT / img.height);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.drawImage(img, (WIDTH - img.width * scale) / 2, (HEIGHT - img.height * scale) / 2, img.width * scale, img.height * scale);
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
    return { x: (event.clientX - rect.left) * WIDTH / rect.width, y: (event.clientY - rect.top) * HEIGHT / rect.height };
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
    canvasRef.current?.focus();
    canvasRef.current?.setPointerCapture(event.pointerId);
    const point = coordinates(event);
    stroke.current = { id: event.pointerId, start: point, last: point, snapshot: ctx.getImageData(0, 0, WIDTH, HEIGHT), tool, color: tool === 'eraser' ? '#000000' : color, width, fill };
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
  return (
    <section className={styles.sketch} aria-label="Эскиз" onKeyDown={keyboard}>
      <Toolbar className={styles.sketchTools} aria-label="Инструменты эскиза">
        {tools.map(({ id, label, Icon }) => <IconButton key={id} size="md" variant={tool === id ? 'primary' : 'ghost'} aria-pressed={tool === id} aria-label={label} title={label} onClick={() => setTool(id)}><Icon size={17} /></IconButton>)}
        <span className={styles.separator} />
        <IconButton size="md" variant={grid ? 'secondary' : 'ghost'} aria-pressed={grid} aria-label="Сетка эскиза (G)" title="Сетка только в редакторе" onClick={() => setGrid(v => !v)}><Grid3X3 size={17} /></IconButton>
        <label className={styles.color}> <span>Цвет</span><input aria-label="Цвет кисти" type="color" value={color} onInput={e => { setColor(e.currentTarget.value); if (tool === 'eraser') setTool('pen'); }} /></label>
        <div className={styles.range}><RangeField label="Толщина" size="compact" min={1} max={50} value={width} valueLabel={String(width)} onInput={e => setWidth(Number(e.currentTarget.value))} /></div>
        <Button size="xs" variant={fill ? 'secondary' : 'ghost'} aria-pressed={fill} disabled={tool !== 'rect' && tool !== 'circle'} onClick={() => setFill(v => !v)}>Заливка</Button>
        <span className={styles.separator} />
        <IconButton size="md" variant="ghost" disabled={position.index === 0} aria-label="Отменить" title="Отменить (Ctrl/⌘+Z)" onClick={() => travel(-1)}><Undo2 size={17} /></IconButton>
        <IconButton size="md" variant="ghost" disabled={position.index >= position.count - 1} aria-label="Повторить" title="Повторить (Ctrl/⌘+Shift+Z)" onClick={() => travel(1)}><Redo2 size={17} /></IconButton>
        <IconButton size="md" variant="ghost" aria-label="Загрузить референс" title="Загрузить референс" onClick={() => fileRef.current?.click()}><ImagePlus size={17} /></IconButton>
        <IconButton size="md" variant="ghost" aria-label="Очистить эскиз" title="Очистить эскиз" onClick={() => setConfirmClear(true)}><Trash2 size={17} /></IconButton>
      </Toolbar>
      <input ref={fileRef} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={e => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; void upload(file); }} />
      <div className={styles.canvasStage}>
        <div className={styles.canvasFrame}>
          <canvas ref={canvasRef} tabIndex={0} aria-label="Полотно эскиза" width={WIDTH} height={HEIGHT}
            onPointerDown={start} onPointerMove={e => { if (stroke.current?.id === e.pointerId) drawTo(coordinates(e)); }} onPointerUp={e => end(e)} onPointerCancel={e => end(e, true)} />
          {grid && <div aria-hidden="true" className={styles.grid} />}
        </div>
      </div>
      {error && <Notice tone="error" role="alert">{error}</Notice>}
      <small className={styles.muted}>960 × 640 · сетка не попадает в изображение · эскиз необязателен</small>
      {confirmClear && <ConfirmDialog title="Очистить эскиз?" body="Очистку можно отменить кнопкой «Отменить»." confirmLabel="Очистить" onCancel={() => setConfirmClear(false)} onConfirm={() => { reset(); setConfirmClear(false); }} />}
    </section>
  );
}
