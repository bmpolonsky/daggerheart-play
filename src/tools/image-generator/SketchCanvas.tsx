/** @jsxImportSource preact */
import { Circle, Crosshair, Eraser, Hand, Keyboard, Magnet, Plus, Grid3X3, Minus, PaintBucket, Pencil, Pipette, Redo2, Square, Trash2, Undo2 } from 'lucide-react';
import type { ComponentChildren, RefObject } from 'preact';
import { useLayoutEffect, useEffect, useRef, useState } from 'preact/hooks';
import { Button, ConfirmDialog, IconButton, Notice, RangeField, Toolbar } from '../../ui/components/common';
import type { ImageSize } from './prompt';
import { fitSketch, gridStep, maxZoom, sketchFrames, snapPoint, type Point } from './sketchGeometry';
import { drawStroke, fillRegion, isBrush, type Stroke, type Tool } from './sketchStroke';
import { useSketchView } from './useSketchView';
import { recentUndo, type ImageDraft, type SketchSettings } from './imageDraft';
import { SketchHelp } from './SketchHelp';
import styles from './ImageGenerator.module.css';

const palette = [
  ['Белый', '#ffffff'], ['Песок', '#e2b474'], ['Лес', '#83b991'], ['Вода', '#69a9db'], ['Красный', '#e47b73']
] as const;
const MAX_HISTORY = 30;
const tools = [
  { id: 'pen', label: 'Карандаш (B)', key: '', Icon: Pencil },
  { id: 'eraser', label: 'Ластик (E)', key: '', Icon: Eraser },
  { id: 'rect', label: 'Прямоугольник', key: 'R', Icon: Square },
  { id: 'ellipse', label: 'Эллипс', key: 'O', Icon: Circle },
  { id: 'line', label: 'Отрезок', key: 'L', Icon: Minus },
  { id: 'bucket', label: 'Залить область', key: 'F', Icon: PaintBucket }
] as const;

const colored = (image: ImageData) => {
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) if (data[i] || data[i + 1] || data[i + 2]) return true;
  return false;
};

interface SketchCanvasProps {
  children: ComponentChildren;
  active: boolean;
  size: ImageSize;
  initial: ImageDraft;
  frames: ImageData[];
  onChange: (data: Pick<ImageDraft, 'sketch' | 'undo'>) => void;
  onSettings: (settings: SketchSettings) => void;
  referenceInput: RefObject<HTMLInputElement>;
  reference?: { source: Blob | string };
}

export function SketchCanvas({ children, onChange, onSettings, initial, frames, reference, referenceInput, size, active }: SketchCanvasProps) {
  const { width: frameWidth, height: frameHeight } = sketchFrames[size];
  const aspectRatio = frameWidth + ' / ' + frameHeight;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [dragging, setDragging] = useState(false);
  const history = useRef<ImageData[]>(frames);
  const index = useRef(Math.max(0, frames.length - 1));
  const encoded = useRef(new WeakMap<ImageData, string | null>());
  const first = useRef(true);
  const stroke = useRef<Stroke | null>(null);
  const navigation = useSketchView(() => !!stroke.current);
  const { view } = navigation;
  const cursor = useRef<HTMLSpanElement>(null);
  const keys = useRef({ space: false, shift: false, alt: false }).current;
  const hold = useRef<{ time: number; previous: Tool; used: boolean } | null>(null);
  const [help, setHelp] = useState(false);
  const [hand, setHand] = useState(false);
  const [space, setSpace] = useState(false);
  const [picking, setPicking] = useState(false);
  const [snap, setSnap] = useState(initial.tools.snap);
  const [center, setCenter] = useState(initial.tools.center);
  const [constrain, setConstrain] = useState(initial.tools.constrain);
  const [position, setPosition] = useState({ index: 0, count: 1 });
  const [blank, setBlank] = useState(true);
  const [tool, setTool] = useState(initial.tools.tool);
  const [color, setColor] = useState(initial.tools.color);
  const [penWidth, setPenWidth] = useState(initial.tools.penWidth);
  const [eraserWidth, setEraserWidth] = useState(initial.tools.eraserWidth);
  const width = tool === 'eraser' ? eraserWidth : penWidth;
  const setWidth = tool === 'eraser' ? setEraserWidth : setPenWidth;
  const [fill, setFill] = useState(initial.tools.fill);
  const [grid, setGrid] = useState(initial.tools.grid);
  const [confirmClear, setConfirmClear] = useState(false);
  const [error, setError] = useState('');
  const changeRef = useRef(onChange);
  changeRef.current = onChange;

  const previousSettings = useRef(initial.tools);
  const syncSettings = () => {
    const settings = { tool: hold.current?.previous ?? tool, color, penWidth, eraserWidth, grid, snap, fill, center, constrain };
    if ((Object.keys(settings) as (keyof SketchSettings)[]).every(key => settings[key] === previousSettings.current[key])) return;
    previousSettings.current = settings;
    onSettings(settings);
  };
  useLayoutEffect(syncSettings, [tool, color, penWidth, eraserWidth, grid, snap, fill, center, constrain]);

  const context = () => canvasRef.current?.getContext('2d', { willReadFrequently: true });
  const emit = (image: ImageData) => {
    setPosition({ index: index.current, count: history.current.length });
    const hasInk = colored(image);
    setBlank(!hasInk);
    const sketch = hasInk ? canvasRef.current!.toDataURL('image/png') : null;
    if (image.width === frameWidth && image.height === frameHeight && (sketch?.length ?? 0) <= 256 * 1024) {
      encoded.current.set(image, sketch);
    }
    if (first.current) return;
    const undo: ImageDraft['undo'] = [];
    for (let i = index.current - 1; i >= 0 && undo.length < 3; i--) {
      const frame = history.current[i];
      const png = encoded.current.get(frame);
      if (frame.width !== frameWidth || frame.height !== frameHeight || png === undefined) break;
      undo.unshift(png);
    }
    changeRef.current({ sketch, undo: recentUndo(undo) });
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
    navigation.reset();
    if (first.current) initial.undo.forEach((png, i) => encoded.current.set(frames[i], png));
    const image = history.current[index.current];
    if (image) restore(image);
    else reset();
    first.current = false;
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
  const imageRequest = useRef(0);
  const importImage = async (source: Blob | string) => {
    const startFrame = history.current[index.current];
    const img = new Image();
    const request = ++imageRequest.current;
    // A cross-origin image without CORS would disable undo, export and draft saving.
    img.crossOrigin = 'anonymous';
    img.src = typeof source === 'string' ? source : URL.createObjectURL(source);
    try { await img.decode(); }
    catch {
      if (request === imageRequest.current) setError('Не удалось открыть изображение. Попробуйте загрузить файл с устройства.');
      return;
    }
    finally { if (typeof source !== 'string') URL.revokeObjectURL(img.src); }
    // A slow remote image must not displace a newer import or drawing.
    if (request !== imageRequest.current) return;
    const ctx = context();
    if (!ctx || stroke.current || history.current[index.current] !== startFrame) return;
    navigation.reset();
    paintReference(ctx, img);
    commit();
    setError('');
  };
  useEffect(() => {
    if (reference) void importImage(reference.source);
  }, [reference]);
  const upload = async (file?: File) => {
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 20 * 1024 * 1024) {
      setError('Выберите PNG, JPEG или WebP до 20 МБ.');
      return;
    }
    await importImage(file);
  };

  const selectTool = (next: Tool) => {
    setPicking(false);
    setHand(false);
    setTool(next);
  };
  const chooseColor = (ink: string) => {
    setColor(ink);
    selectTool(tool === 'eraser' ? 'pen' : tool);
  };
  const coordinates = (event: PointerEvent): Point => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * frameWidth / rect.width, y: (event.clientY - rect.top) * frameHeight / rect.height };
  };
  const sample = (point: Point) => {
    const p = context()?.getImageData(Math.floor(point.x), Math.floor(point.y), 1, 1).data;
    if (p) chooseColor('#' + Array.from(p.slice(0, 3), v => v.toString(16).padStart(2, '0')).join(''));
  };
  const draw = (point: Point) => {
    const ctx = context(), current = stroke.current;
    return ctx && current && drawStroke(ctx, current, point, {
      shift: keys.shift || constrain, alt: keys.alt || center, space: keys.space
    });
  };
  const cancel = () => {
    const current = stroke.current;
    if (!current) return;
    stroke.current = null;
    context()?.putImageData(current.snapshot, 0, 0);
    setBlank(!colored(current.snapshot));
  };
  // Capture can be lost before pointerup. A brush already painted its path,
  // but a shape is still a preview. Never draw at lostpointercapture's (0, 0).
  const finishInterruptedStroke = () => {
    const current = stroke.current;
    if (!current) return;
    if (!isBrush(current.tool)) { cancel(); return; }
    stroke.current = null;
    commit();
  };
  const lostCapture = (event: PointerEvent) => {
    if (canvasRef.current?.hasPointerCapture(event.pointerId)) return;
    navigation.up(event.pointerId);
    if (stroke.current?.id === event.pointerId) finishInterruptedStroke();
  };
  const start = (event: PointerEvent) => {
    const ctx = context();
    if (!ctx || event.button > 1) return;
    // A second finger may switch a touch stroke to a pinch. Ignore palms
    // while a stylus or mouse is drawing.
    if (stroke.current && !(stroke.current.touch && event.pointerType === 'touch')) return;
    event.preventDefault();
    ctx.canvas.focus({ preventScroll: true });
    ctx.canvas.setPointerCapture(event.pointerId);
    if (navigation.down(event, hand || keys.space)) {
      cancel();
      return;
    }
    if (stroke.current || navigation.panning) return;
    const point = coordinates(event);
    keys.alt = event.altKey;
    keys.shift = event.shiftKey;
    if (picking || (event.altKey && (isBrush(tool) || tool === 'bucket'))) {
      sample(point);
      return;
    }
    if (hold.current) hold.current.used = true;
    const start = snapPoint(point, snap && tool !== 'bucket');
    setBlank(false);
    stroke.current = {
      id: event.pointerId, touch: event.pointerType === 'touch', start: { ...start }, last: start,
      snapshot: ctx.getImageData(0, 0, frameWidth, frameHeight),
      tool, color: tool === 'eraser' ? '#000000' : color, width, fill, snap
    };
    if (isBrush(tool)) draw(point);
  };
  const move = (event: PointerEvent) => {
    const current = stroke.current;
    if (cursor.current && event.pointerType !== 'touch') {
      const rect = navigation.frame.current!.getBoundingClientRect();
      let x = event.clientX - rect.left, y = event.clientY - rect.top;
      if (snapCursor) {
        const point = snapPoint(coordinates(event), true);
        const paper = canvasRef.current!.getBoundingClientRect();
        x = paper.left - rect.left + point.x * paper.width / frameWidth;
        y = paper.top - rect.top + point.y * paper.height / frameHeight;
      }
      cursor.current.style.left = x + 'px';
      cursor.current.style.top = y + 'px';
      cursor.current.hidden = false;
    }
    if (navigation.move(event) || !current || current.id !== event.pointerId) return;
    keys.alt = event.altKey;
    keys.shift = event.shiftKey;
    draw(coordinates(event));
  };
  const end = (event: PointerEvent, aborted = false) => {
    navigation.up(event.pointerId);
    const current = stroke.current;
    if (!current || current.id !== event.pointerId) return;
    if (aborted) { cancel(); return; }
    if (current.tool === 'bucket') {
      if (!fillRegion(current.snapshot, current.start, current.color)) { cancel(); return; }
      stroke.current = null;
      context()?.putImageData(current.snapshot, 0, 0);
      commit();
      return;
    }
    const point = coordinates(event);
    if (!draw(point)) {
      cancel();
      if (event.altKey) sample(point);
      return;
    }
    stroke.current = null;
    commit();
  };

  const releaseKeys = () => {
    keys.alt = keys.shift = keys.space = false;
    setSpace(false);
    if (hold.current) setTool(hold.current.previous);
    hold.current = null;
  };
  const keyboard = (e: KeyboardEvent) => {
    const down = e.type === 'keydown';
    const code = e.code;
    const target = e.target;
    if (down && (e.isComposing || (target instanceof HTMLInputElement && target.type !== 'range') || target instanceof HTMLTextAreaElement
      || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable))) return;
    const current = stroke.current;
    if (code === 'Escape' && down && e.repeat) {
      e.stopPropagation();
      return;
    }
    if (code === 'Escape' && down && (current || picking || hand || navigation.panning)) {
      e.preventDefault();
      e.stopPropagation();
      cancel();
      navigation.stop();
      setHand(false);
      setPicking(false);
      releaseKeys();
      return;
    }
    if (code === 'KeyE' && !down && hold.current) {
      const temporary = hold.current.used || e.timeStamp - hold.current.time > 250;
      if (temporary) setTool(hold.current.previous);
      hold.current = null;
      if (!temporary) syncSettings();
    }
    if (code.startsWith('Shift') || code.startsWith('Alt') || code === 'Space') {
      if (code === 'Space') {
        if (down && !current && target instanceof HTMLButtonElement && !canvasRef.current?.matches(':hover')) return;
        if (down) e.preventDefault();
        keys.space = down;
        setSpace(down && !current);
      }
      keys.alt = e.altKey;
      keys.shift = e.shiftKey;
      if (current && !isBrush(current.tool)) draw(current.last);
      return;
    }
    if (!down) return;
    if (e.ctrlKey || e.metaKey) {
      if (code === 'KeyZ' || code === 'KeyY') {
        e.preventDefault();
        travel(code === 'KeyY' || e.shiftKey ? 1 : -1);
      }
      return;
    }
    if (current || e.altKey || (e.repeat && !code.startsWith('Bracket'))) return;
    switch (code) {
      case 'KeyB': selectTool('pen'); break;
      case 'KeyE':
        hold.current = { previous: tool, time: e.timeStamp, used: false };
        selectTool('eraser');
        break;
      case 'KeyR': selectTool('rect'); break;
      case 'KeyO': selectTool('ellipse'); break;
      case 'KeyL': selectTool('line'); break;
      case 'KeyF': selectTool('bucket'); break;
      case 'KeyI': setPicking(v => !v); setHand(false); break;
      case 'KeyG': setGrid(v => !v); break;
      case 'KeyS': setSnap(v => !v); break;
      case 'Digit0': navigation.reset(); break;
      case 'BracketLeft': setWidth(v => Math.max(1, v - 2)); break;
      case 'BracketRight': setWidth(v => Math.min(50, v + 2)); break;
      default: return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  // Scope shortcuts to the editor dialog, including when a toolbar button has
  // focus. Nested dialogs live in their own portals. A window keyup still ends
  // a temporary tool if focus moved outside the editor.
  const handleKey = useRef(keyboard);
  handleKey.current = keyboard;
  useLayoutEffect(() => {
    const dialog = canvasRef.current?.closest<HTMLElement>('[role="dialog"]');
    if (!dialog || !active) return;
    const key = (e: KeyboardEvent) => handleKey.current(e);
    const interrupt = () => { finishInterruptedStroke(); releaseKeys(); navigation.stop(); };
    dialog.addEventListener('keydown', key, true);
    window.addEventListener('keyup', key);
    window.addEventListener('blur', interrupt);
    return () => {
      dialog.removeEventListener('keydown', key, true);
      window.removeEventListener('keyup', key);
      window.removeEventListener('blur', interrupt);
      cancel(); releaseKeys(); navigation.stop();
    };
  }, [active]);

  const shape = tool === 'ellipse' || tool === 'rect';
  const moving = hand || space || navigation.panning;
  const ring = isBrush(tool) && !picking && !moving;
  const snapCursor = snap && tool !== 'bucket' && !picking && !moving;
  return (
    <section className={styles.sketch} aria-label="Эскиз">
      <Toolbar className={styles.sketchTools} aria-label="Инструменты эскиза">
        <div className={styles.toolGroup}>
          {tools.map(({ id, label, Icon, key: shortcut }) => {
            const selected = !picking && !hand && tool === id;
            const title = shortcut ? label + ' (' + shortcut + ')' : label;
            return <IconButton key={id} variant={selected ? 'primary' : 'ghost'} aria-pressed={selected}
              aria-label={label} title={title} onClick={() => selectTool(id)}><Icon size={18} /></IconButton>;
          })}
          {shape && <Button size="sm" variant={fill ? 'primary' : 'secondary'} aria-pressed={fill}
            aria-label="Заливка новых фигур" title="Заливка новых прямоугольников и эллипсов"
            onClick={() => setFill(v => !v)}>С заливкой</Button>}
        </div>
        <div className={styles.toolGroup} role="group" aria-label="Палитра">
          {palette.map(([label, value]) => <IconButton key={value} size="sm" variant="ghost" aria-label={label} title={label} aria-pressed={color === value && tool !== 'eraser'} onClick={() => chooseColor(value)}>
            <span className={styles.swatch} style={{ backgroundColor: value }} />
          </IconButton>)}
          <IconButton size="sm" variant={picking ? 'primary' : 'ghost'} aria-pressed={picking} aria-label="Пипетка" title="Взять цвет (I или Alt + клик)" onClick={() => { setHand(false); setPicking(v => !v); }}><Pipette size={16} /></IconButton>
          <label className={styles.color} title="Выбрать другой цвет">
            <input aria-label="Цвет кисти" type="color" value={color} onInput={e => chooseColor(e.currentTarget.value)} />
          </label>
        </div>
        {tool === 'bucket' ? <small className={styles.muted}>Нажмите внутри контура</small> :
          <div className={styles.range}><RangeField label={tool === 'eraser' ? 'Ластик' : 'Толщина'} size="compact" min={1} max={50} value={width} valueLabel={width + ' px'} onInput={e => setWidth(Number(e.currentTarget.value))} /></div>}
      </Toolbar>
      <input ref={referenceInput} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={e => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; void upload(file); }} />
      <div className={styles.canvasStage} style={{ aspectRatio }} data-dragging={dragging}
        onDragOver={event => {
          if (!Array.from(event.dataTransfer?.types ?? []).includes('Files')) return;
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
        onDrop={event => {
          setDragging(false);
          event.preventDefault();
          void upload(event.dataTransfer?.files[0]);
        }}>
        <div ref={navigation.frame} className={styles.canvasFrame} style={{ aspectRatio, width: 'min(100%, ' + (100 * frameWidth / frameHeight) + 'cqh)' }}>
          <div className={styles.paper} style={{ transform: 'translate(' + (100 * view.x) + '%, ' + (100 * view.y) + '%) scale(' + view.zoom + ')' }}>
            <canvas ref={canvasRef} tabIndex={0} aria-label="Полотно эскиза" width={frameWidth} height={frameHeight}
              style={{ cursor: navigation.panning ? 'grabbing' : moving ? 'grab' : ring && !snapCursor ? 'none' : 'crosshair' }}
              onPointerDown={start} onPointerMove={move} onPointerUp={e => end(e)} onPointerCancel={e => end(e, true)}
              onLostPointerCapture={lostCapture} onPointerLeave={() => { if (cursor.current) cursor.current.hidden = true; }} />
            {grid && <div aria-hidden="true" className={styles.grid} style={{ ['--grid-line']: 1 / view.zoom + 'px', backgroundSize: (100 * gridStep / frameWidth) + '% ' + (100 * gridStep / frameHeight) + '%' }} />}
          </div>
          <span key={snapCursor ? 'snap' : 'brush'} ref={cursor} className={styles.brushCursor} hidden aria-hidden="true"
            data-snap={snapCursor} data-ring={ring} style={{ width: ring ? (100 * width * view.zoom / frameWidth) + '%' : '10px',
              visibility: ring || snapCursor ? 'visible' : 'hidden' }} />
          {(blank || dragging) && <div className={styles.blank} aria-hidden="true"><Pencil size={24} />
            {dragging ? 'Открыть на холсте' : 'Нарисуйте скетч'}<small>{dragging ? 'Замену можно отменить' : 'или перетащите сюда изображение'}</small>
          </div>}
        </div>
      </div>
      {error && <Notice tone="error" role="alert">{error}</Notice>}
      <Toolbar className={styles.utilities} aria-label="Холст">
        <div className={styles.toolGroup}>
          <IconButton variant={hand ? 'primary' : 'ghost'} aria-label="Перемещать холст" aria-pressed={hand} title="Перемещать холст (Пробел)" onClick={() => { setHand(v => !v); setPicking(false); }}><Hand size={17} /></IconButton>
          <IconButton variant="ghost" aria-label="Уменьшить" disabled={view.zoom <= 1} onClick={() => navigation.zoom(1 / 1.25)}><Minus size={17} /></IconButton>
          <Button size="sm" variant="ghost" aria-label="Показать холст целиком" title={'Показать целиком (0) — ' + frameWidth + ' × ' + frameHeight + ' px'} onClick={navigation.reset}>{Math.round(view.zoom * 100)}%</Button>
          <IconButton variant="ghost" aria-label="Увеличить" disabled={view.zoom >= maxZoom} onClick={() => navigation.zoom(1.25)}><Plus size={17} /></IconButton>
        </div>
        <div className={styles.toolGroup}>
          <IconButton variant={grid ? 'primary' : 'ghost'} aria-pressed={grid} aria-label="Сетка эскиза (G)" title="Сетка только в редакторе (G)" onClick={() => setGrid(v => !v)}><Grid3X3 size={17} /></IconButton>
          <IconButton variant={snap ? 'primary' : 'ghost'} aria-label="Привязка к сетке" title="Привязка карандаша, ластика и фигур к узлам даже при скрытой сетке (S)" aria-pressed={snap} onClick={() => setSnap(v => !v)}><Magnet size={17} /></IconButton>
          <IconButton variant="ghost" disabled={position.index === 0} aria-label="Отменить" title="Отменить (Ctrl/⌘+Z)" onClick={() => travel(-1)}><Undo2 size={18} /></IconButton>
          <IconButton variant="ghost" disabled={position.index >= position.count - 1} aria-label="Повторить" title="Повторить (Ctrl/⌘+Shift+Z)" onClick={() => travel(1)}><Redo2 size={18} /></IconButton>
          <IconButton variant="ghost" disabled={blank} aria-label="Очистить эскиз" title="Очистить эскиз" onClick={() => setConfirmClear(true)}><Trash2 size={17} /></IconButton>
          <IconButton variant="ghost" aria-label="Управление эскизом" title="Управление и горячие клавиши" onClick={() => setHelp(true)}><Keyboard size={18} /></IconButton>
        </div>
        {children}
      </Toolbar>
      {(shape || tool === 'line') && <Toolbar className={styles.shapeOptions} aria-label="Параметры фигуры">
        {shape && <Button size="sm" variant={center ? 'primary' : 'secondary'} aria-pressed={center} iconBefore={<Crosshair size={14} />} onClick={() => setCenter(v => !v)}>Из центра</Button>}
        <Button size="sm" variant={constrain ? 'primary' : 'secondary'} aria-pressed={constrain} onClick={() => setConstrain(v => !v)}>{tool === 'line' ? 'Шаг 45°' : tool === 'ellipse' ? 'Круг' : 'Квадрат'}</Button>
      </Toolbar>}
      {help && <SketchHelp onClose={() => setHelp(false)} />}
      {confirmClear && <ConfirmDialog title="Очистить эскиз?" body="Очистку можно отменить кнопкой «Отменить»." confirmLabel="Очистить" onCancel={() => setConfirmClear(false)} onConfirm={() => { reset(); setConfirmClear(false); }} />}
    </section>
  );
}
