import { gridStep, shapeEnds, snapPoint, type Point, type Shape } from './sketchGeometry';

export type Tool = 'pen' | 'eraser' | 'bucket' | Shape;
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
  painted?: boolean;
};
export type Modifiers = { shift: boolean; alt: boolean; space: boolean };
export const isBrush = (tool: Tool) => tool === 'pen' || tool === 'eraser';

export function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke, pointer: Point, keys: Modifiers) {
  const { tool, last, width } = stroke;
  if (tool === 'bucket') return false; // Applied once on release, after pinch detection.
  const next = snapPoint(pointer, stroke.snap);
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = ctx.fillStyle = stroke.color;
  ctx.beginPath();
  if (tool === 'pen' || tool === 'eraser') {
    if (stroke.snap && stroke.painted && last.x === next.x && last.y === next.y) return true;
    ctx.moveTo(last.x, last.y);
    if (stroke.snap) {
      // Fast pointer events may skip several cells. Interpolate between the
      // same nodes in either direction so the eraser can retrace a wall.
      const steps = Math.max(Math.abs(next.x - last.x), Math.abs(next.y - last.y)) / gridStep;
      for (let i = 1; i < steps; i++) {
        const node = snapPoint({
          x: (last.x * (steps - i) + next.x * i) / steps,
          y: (last.y * (steps - i) + next.y * i) / steps
        }, true);
        ctx.lineTo(node.x, node.y);
      }
    }
    ctx.lineTo(next.x, next.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(next.x, next.y, width / 2, 0, Math.PI * 2);
    ctx.fill();
    stroke.painted = true;
    stroke.last = next;
    return true;
  }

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

// Four-connected, exact-colour flood fill. Mark each pixel as soon as it is
// queued, so even a full canvas needs at most one stack entry per pixel.
export function fillRegion(image: ImageData, point: Point, color: string) {
  const { width, height, data } = image;
  const x = Math.floor(point.x), y = Math.floor(point.y);
  if (x < 0 || y < 0 || x >= width || y >= height) return false;
  const pixels = new Uint32Array(data.buffer, data.byteOffset, width * height);
  const ink = new Uint8Array([parseInt(color.slice(1, 3), 16), parseInt(color.slice(3, 5), 16), parseInt(color.slice(5), 16), 255]);
  const replacement = new Uint32Array(ink.buffer)[0];
  const start = y * width + x;
  const source = pixels[start];
  if (source === replacement) return false;
  // A stroke of the same colour can leave an antialiased seam.
  // Cover only blends between the old and new colours backed by solid ink.
  // Never queue an edge pixel, so the fill cannot travel through the outline.
  const original = pixels.slice();
  const base = data.slice(start * 4, start * 4 + 4);
  const delta = ink.map((value, channel) => Math.abs(value - base[channel]));
  const strongest = delta.indexOf(Math.max(...delta));
  const isBlend = (offset: number) => {
    const t = (data[offset + strongest] - base[strongest]) / (ink[strongest] - base[strongest]);
    if (t <= 0 || t >= 1) return false;
    return base.every((v, channel) => Math.abs(data[offset + channel] - v - t * (ink[channel] - v)) <= 2);
  };
  const stack = new Uint32Array(pixels.length);
  let count = 0;
  const visit = (index: number, direction: number) => {
    if (pixels[index] === replacement) return;
    if (pixels[index] !== source) {
      if (!direction || !isBlend(index * 4)) return;
      const next = index + direction;
      if (original[next] === replacement) {
        pixels[index] = replacement;
      } else if (original[next + direction] === replacement &&
        (Math.abs(direction) === width || Math.floor((next + direction) / width) === Math.floor(index / width)) &&
        (pixels[next] === replacement || isBlend(next * 4))) {
        // A diagonal edge can cover two adjacent pixels in a row.
        pixels[index] = pixels[next] = replacement;
      }
      return;
    }
    pixels[index] = replacement;
    stack[count++] = index;
  };
  visit(start, 0);
  while (count) {
    const index = stack[--count];
    const column = index % width;
    if (column) visit(index - 1, column > 1 ? -1 : 0);
    if (column < width - 1) visit(index + 1, column < width - 2 ? 1 : 0);
    if (index >= width) visit(index - width, -width);
    if (index < pixels.length - width) visit(index + width, width);
  }
  return true;
}
