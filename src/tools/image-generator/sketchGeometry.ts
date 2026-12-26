import type { ImageSize } from './prompt';

export const sketchFrames = {
  '1536x1024': { width: 960, height: 640 },
  '1024x1024': { width: 800, height: 800 },
  '1024x1536': { width: 640, height: 960 }
} satisfies Record<ImageSize, { width: number; height: number }>;

type Dimensions = { width: number; height: number };

export function fitSketch(source: Dimensions, frame: Dimensions) {
  const scale = Math.min(frame.width / source.width, frame.height / source.height);
  const width = source.width * scale;
  const height = source.height * scale;
  return { x: (frame.width - width) / 2, y: (frame.height - height) / 2, width, height };
}

export type Point = { x: number; y: number };
export type Shape = 'rect' | 'ellipse' | 'line';
export const gridStep = 40;

export function snapPoint(p: Point, snap: boolean): Point {
  if (!snap) return p;
  return { x: Math.round(p.x / gridStep) * gridStep, y: Math.round(p.y / gridStep) * gridStep };
}

export function shapeEnds(tool: Shape, origin: Point, pointer: Point, constrain: boolean, center: boolean) {
  let dx = pointer.x - origin.x;
  let dy = pointer.y - origin.y;
  if (constrain && tool === 'line') {
    // Choose the closest 45° axis. Integer diagonals preserve grid snapping.
    if (Math.abs(dy) <= Math.abs(dx) * Math.tan(Math.PI / 8)) dy = 0;
    else if (Math.abs(dx) <= Math.abs(dy) * Math.tan(Math.PI / 8)) dx = 0;
    else {
      const extent = Math.max(Math.abs(dx), Math.abs(dy));
      dx = Math.sign(dx) * extent;
      dy = Math.sign(dy) * extent;
    }
  } else if (constrain) {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    dx = dx < 0 ? -side : side;
    dy = dy < 0 ? -side : side;
  }
  return {
    a: center && tool !== 'line' ? { x: origin.x - dx, y: origin.y - dy } : origin,
    b: { x: origin.x + dx, y: origin.y + dy }
  };
}

// Offsets are fractions of the fitted frame, so a resize preserves the view.
export type SketchView = Point & { zoom: number };
export const fitView: SketchView = { zoom: 1, x: 0, y: 0 };
export const maxZoom = 8;

export function changeView(view: SketchView, from: Point, to: Point, scale: number): SketchView {
  const zoom = Math.min(maxZoom, Math.max(1, view.zoom * scale));
  const limit = (v: number) => Math.min(0, Math.max(1 - zoom, v));
  return {
    zoom,
    x: limit(to.x - (from.x - view.x) * zoom / view.zoom),
    y: limit(to.y - (from.y - view.y) * zoom / view.zoom)
  };
}
