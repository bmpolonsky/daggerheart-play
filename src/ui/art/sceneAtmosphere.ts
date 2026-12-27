// Horizontal wrap lets each bank drift forever without crossfading at the seam.
function noiseGrid(columns: number, rows: number) {
  const values = Float32Array.from({ length: columns * (rows + 1) }, () => Math.random() - .5);
  const smooth = (t: number) => t * t * (3 - 2 * t);
  return (u: number, v: number) => {
    const x = u * columns;
    const y = v * rows;
    const left = Math.floor(x);
    const right = (left + 1) % columns;
    const top = Math.floor(y) * columns;
    const dx = smooth(x - left);
    const dy = smooth(y - Math.floor(y));
    const a = values[top + left] * (1 - dx) + values[top + right] * dx;
    const b = values[top + columns + left] * (1 - dx) + values[top + columns + right] * dx;
    return a * (1 - dy) + b * dy;
  };
}

// Bake soft, irregular wisps once. The extra half-tile allows a single cropped
// drawImage per bank, even while the viewport straddles the wrap point.
function fogTexture() {
  const tile = document.createElement('canvas');
  const width = 384;
  tile.width = width * 1.5;
  tile.height = 112;
  const ctx = tile.getContext('2d')!;
  const pixels = ctx.createImageData(width, tile.height);
  const swell = noiseGrid(6, 3);
  const curl = noiseGrid(14, 7);
  const detail = noiseGrid(34, 18);
  const grain = noiseGrid(84, 46);
  for (let y = 0; y < tile.height; y++) {
    const v = y / tile.height;
    const ridge = Math.sin(Math.PI * v) ** 2;
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const wave = swell(u, v);
      const lifted = v + .18 * wave * ridge;
      const mist = curl(u, lifted) + .48 * detail(u, lifted) + .24 * grain(u, lifted);
      const i = (y * width + x) * 4;
      pixels.data[i] = 200;
      pixels.data[i + 1] = 222;
      pixels.data[i + 2] = 227;
      pixels.data[i + 3] = ridge * Math.min(68, 20 + 56 * wave + 48 * mist);
    }
  }
  ctx.putImageData(pixels, 0, 0);
  ctx.putImageData(pixels, width, 0);
  return tile;
}

let fog: HTMLCanvasElement | undefined;

export function drawFog(ctx: CanvasRenderingContext2D, seconds: number) {
  const tile = fog ??= fogTexture();
  const { width, height } = ctx.canvas;
  const span = tile.width / 3;
  ctx.globalAlpha = .72;
  ctx.drawImage(tile, (seconds * 1.6) % (2 * span), 0, span, tile.height,
    0, height * .16, width, height * .67);
  ctx.globalAlpha = 1;
  ctx.drawImage(tile, (span + seconds * 3.5) % (2 * span), 0, span, tile.height,
    0, height * (.43 + .025 * Math.sin(seconds * .32)), width, height * .58);
}

function emberGlow() {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 32;
  const ctx = sprite.getContext('2d')!;
  const halo = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  halo.addColorStop(0, '#ffbf55');
  halo.addColorStop(.22, '#ff671e85');
  halo.addColorStop(1, '#ff400000');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, 32, 32);
  return sprite;
}

let glow: HTMLCanvasElement | undefined;

export function createAsh() {
  const motes = Array.from({ length: 108 }, (_, i) => ({
    ember: i % 3 === 0,
    x: Math.random(), y: Math.random(),
    depth: .35 + Math.random() * .65,
    phase: Math.random() * Math.PI * 2
  }));
  return (ctx: CanvasRenderingContext2D, time: number, dt: number, scale: number, density: number) => {
    const { width, height } = ctx.canvas;
    const count = Math.round(motes.length * density);
    const sprite = glow ??= emberGlow();
    for (let i = 0; i < count; i++) {
      const p = motes[i];
      const size = scale * p.depth;
      const drift = Math.sin(time * 1.3 + p.phase);
      const flicker = Math.sin(time * 4 + p.phase);
      const vx = 13 + 21 * drift;
      const vy = p.ember ? -62 + 11 * drift : 19 + 12 * flicker;
      p.x = (1 + p.x + dt * vx * size / width) % 1;
      p.y = (1 + p.y + dt * vy * size / height) % 1;
      const x = p.x * width;
      const y = p.y * height;
      // Fade before wrapping. Embers cool as they climb, ash tumbles down.
      const fade = Math.min(1, 15 * p.x, 15 * (1 - p.x), 8 * p.y, 8 * (1 - p.y));
      ctx.beginPath();
      if (p.ember) {
        ctx.globalAlpha = fade * (.6 + .4 * p.depth) * (.75 + .25 * flicker) * Math.min(1, p.y * 1.8);
        const radius = 11 * size;
        ctx.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2);
        ctx.fillStyle = '#ffe29a';
        ctx.ellipse(x, y, 1.1 * size, 2.7 * size, Math.atan2(vx, -vy), 0, Math.PI * 2);
      } else {
        ctx.globalAlpha = fade * p.depth * (.49 + .17 * flicker);
        ctx.fillStyle = '#d3c6b9';
        ctx.ellipse(x, y, size, 2.5 * size, time * p.depth * 3 + p.phase, 0, Math.PI * 2);
      }
      ctx.fill();
    }
  };
}
