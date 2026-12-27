import { describe, expect, it } from 'vitest';
import { fillRegion } from '../../src/tools/image-generator/sketchStroke';

function picture(width: number, levels: number[]) {
  const data = new Uint8ClampedArray(levels.flatMap(n => [n, n, n, 255]));
  const image = { data, width, height: levels.length / width } as ImageData;
  return {
    fill: (x = 0, y = 0) => fillRegion(image, { x, y }, '#ffffff'),
    levels: () => levels.map((_, i) => data[4 * i])
  };
}

describe('sketch bucket', () => {
  it('stays inside the connected region without diagonal or row wrapping', () => {
    const p = picture(3, [100, 100, 0, 0, 0, 100]);
    expect(p.fill(2)).toBe(true);
    expect(p.levels()).toEqual([100, 100, 255, 0, 0, 100]);
    expect(p.fill(2)).toBe(false);
    expect(p.fill(3)).toBe(false);
  });

  it('covers the inner antialiased edge of a matching contour without crossing it', () => {
    const p = picture(7, [0, 0, 45, 127, 255, 127, 0]);
    p.fill();
    expect(p.levels()).toEqual([255, 255, 255, 255, 255, 127, 0]);
  });

  it('keeps an isolated thin mark when the surrounding area changes colour', () => {
    const p = picture(3, [0, 0, 0, 0, 100, 0, 0, 0, 0]);
    p.fill();
    expect(p.levels()[4]).toBe(100);
  });

  it('fills an entire canvas without recursion', () => {
    const data = new Uint8ClampedArray(960 * 640 * 4);
    expect(fillRegion({width: 960, height: 640, data} as ImageData, {x: 500, y: 100}, '#ffffff')).toBe(true);
    expect(data.every(byte => byte === 255)).toBe(true);
  });
});
