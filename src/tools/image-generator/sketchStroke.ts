import { shapeEnds, snapPoint, type Point, type Shape } from './sketchGeometry';

export type Tool = 'pen' | 'eraser' | Shape;
export type Stroke = {
  id: number;
  touch: boolean;
  start: Point;
  last: Point;
  snapshot: ImageData;
  tool: Tool;
  color: string;
  width: number;
  fill: boolean;
  snap: boolean;
};
export type Modifiers = { shift: boolean; alt: boolean; space: boolean };
export const isBrush = (tool: Tool) => tool === 'pen' || tool === 'eraser';

export function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke, pointer: Point, keys: Modifiers) {
  const { tool, last, width } = stroke;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = ctx.fillStyle = stroke.color;
  ctx.beginPath();
  if (tool === 'pen' || tool === 'eraser') {
    ctx.moveTo(last.x, last.y);
    ctx.lineTo(pointer.x, pointer.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(pointer.x, pointer.y, width / 2, 0, Math.PI * 2);
    ctx.fill();
    stroke.last = pointer;
    return true;
  }

  const next = snapPoint(pointer, stroke.snap);
  if (keys.space) {
    stroke.start.x += next.x - last.x;
    stroke.start.y += next.y - last.y;
  }
  stroke.last = next;
  const { a, b } = shapeEnds(tool, stroke.start, next, keys.shift, keys.alt);
  const dx = b.x - a.x, dy = b.y - a.y;
  ctx.putImageData(stroke.snapshot, 0, 0);
  if (tool === 'line') {
    if (!dx && !dy) return false;
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  } else {
    if (!dx || !dy) return false;
    if (tool === 'rect') ctx.rect(a.x, a.y, dx, dy);
    else ctx.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(dx / 2), Math.abs(dy / 2), 0, 0, Math.PI * 2);
    if (stroke.fill) ctx.fill();
  }
  ctx.stroke();
  return true;
}
