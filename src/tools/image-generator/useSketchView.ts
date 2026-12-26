import { useEffect, useRef, useState } from 'preact/hooks';
import { changeView, fitView, type Point } from './sketchGeometry';

const middle = { x: .5, y: .5 };
const pair = (points: Map<number, Point>) => {
  const [a, b] = points.values();
  return {
    center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
  };
};

export function useSketchView(drawing: () => boolean) {
  const frame = useRef<HTMLDivElement>(null);
  const [view, setView] = useState(fitView);
  const [panning, setPanning] = useState(false);
  const touches = useRef(new Map<number, Point>()).current;
  const pan = useRef<{ id: number; last: Point } | null>(null);
  const local = (point: Point) => {
    const rect = frame.current!.getBoundingClientRect();
    return { x: (point.x - rect.left) / rect.width, y: (point.y - rect.top) / rect.height };
  };
  const transform = (a: Point, b: Point, scale = 1) => {
    const from = local(a), to = a === b ? from : local(b);
    setView(previous => changeView(previous, from, to, scale));
  };
  const zoom = (scale: number) => setView(previous => changeView(previous, middle, middle, scale));
  const stop = () => {
    touches.clear();
    pan.current = null;
    setPanning(false);
  };
  const reset = () => { stop(); setView(fitView); };

  const down = (event: PointerEvent, hand: boolean) => {
    const point = { x: event.clientX, y: event.clientY };
    if (event.pointerType === 'touch') {
      touches.set(event.pointerId, point);
      if (touches.size > 1) {
        pan.current = null;
        setPanning(true);
        return true;
      }
    }
    if (hand || event.button === 1) {
      pan.current = { id: event.pointerId, last: point };
      setPanning(true);
      return true;
    }
    return false;
  };
  const move = (event: PointerEvent) => {
    const point = { x: event.clientX, y: event.clientY };
    if (touches.has(event.pointerId)) {
      const before = touches.size >= 2 ? pair(touches) : null;
      touches.set(event.pointerId, point);
      if (before) {
        const after = pair(touches);
        transform(before.center, after.center, after.distance / before.distance);
        return true;
      }
    }
    if (pan.current?.id !== event.pointerId) return false;
    transform(pan.current.last, point);
    pan.current.last = point;
    return true;
  };
  const up = (id: number) => {
    if (pan.current?.id === id) pan.current = null;
    if (touches.delete(id) && touches.size === 1) {
      // The remaining finger keeps panning until lifted. Never start a stray stroke.
      const [remaining, last] = touches.entries().next().value!;
      pan.current = { id: remaining, last };
    }
    if (!touches.size && !pan.current) setPanning(false);
  };

  useEffect(() => {
    const element = frame.current!;
    let gestureScale = 0;
    let lastWheel = 0;
    let scroll = false;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (drawing() || gestureScale) return;
      const at = { x: e.clientX, y: e.clientY };
      // WheelEvent has no device field. Keep a smooth scroll sequence in pan
      // mode, including its vertical inertia. Ctrl-wheel is also a pinch.
      if (e.timeStamp - lastWheel > 160 || !lastWheel) {
        scroll = e.deltaMode === 0 && (e.deltaX !== 0 || Math.abs(e.deltaY) < 50);
      }
      lastWheel = e.timeStamp;
      if (!e.ctrlKey && !e.metaKey && (scroll || e.deltaX)) {
        transform(at, { x: at.x - e.deltaX, y: at.y - e.deltaY });
      } else {
        const delta = e.deltaY * (e.deltaMode ? 16 : 1);
        transform(at, at, Math.exp(-delta * (e.ctrlKey ? .01 : .0025)));
      }
    };
    // WebKit on macOS sends GestureEvents instead of Ctrl-wheel for pinches.
    const gesture = (event: Event) => {
      event.preventDefault();
      const e = event as MouseEvent & { scale: number };
      const bounds = element.getBoundingClientRect();
      const at = { x: e.clientX ?? bounds.left + bounds.width / 2, y: e.clientY ?? bounds.top + bounds.height / 2 };
      if (e.type === 'gestureend') { gestureScale = 0; return; }
      if (gestureScale && !drawing() && !touches.size) transform(at, at, e.scale / gestureScale);
      gestureScale = e.scale;
    };
    const gestures = ['gesturestart', 'gesturechange', 'gestureend'];
    element.addEventListener('wheel', wheel, { passive: false });
    gestures.forEach(name => element.addEventListener(name, gesture, { passive: false }));
    return () => {
      element.removeEventListener('wheel', wheel);
      gestures.forEach(name => element.removeEventListener(name, gesture));
    };
  }, []);
  return { view, frame, down, move, up, stop, reset, zoom, panning };
}
