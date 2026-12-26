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
