/**
 * A tiny RGBA pixel buffer. All game art is painted into one of these, so the
 * same code draws in the browser (via putImageData) and in Node (to PNG).
 */
export type Rgb = readonly [number, number, number];

const cache = new Map<string, Rgb>();
export function hex(color: string): Rgb {
  let rgb = cache.get(color);
  if (!rgb) {
    const n = parseInt(color.slice(1), 16);
    rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    cache.set(color, rgb);
  }
  return rgb;
}

export function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

export const toHex = (c: Rgb) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');

const INK: Rgb = hex('#2a1b1e');

export class PixelBuffer {
  readonly w: number;
  readonly h: number;
  readonly data: Uint8ClampedArray<ArrayBuffer>;

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.data = new Uint8ClampedArray(w * h * 4);
  }

  set(x: number, y: number, c: Rgb, a = 255): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 4;
    this.data[i] = c[0];
    this.data[i + 1] = c[1];
    this.data[i + 2] = c[2];
    this.data[i + 3] = a;
  }

  /** Blend a color over whatever is already there. Skips empty pixels. */
  tint(x: number, y: number, c: Rgb, t: number): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 4;
    if (this.data[i + 3] === 0) return;
    for (let k = 0; k < 3; k++) this.data[i + k] = this.data[i + k]! + (c[k]! - this.data[i + k]!) * t;
  }

  alpha(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return 0;
    return this.data[(y * this.w + x) * 4 + 3]!;
  }

  get(x: number, y: number): Rgb {
    const i = (y * this.w + x) * 4;
    return [this.data[i]!, this.data[i + 1]!, this.data[i + 2]!];
  }

  rect(x: number, y: number, w: number, h: number, c: Rgb): void {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.set(i, j, c);
  }

  blit(src: PixelBuffer, dx: number, dy: number, flip = false): void {
    for (let y = 0; y < src.h; y++) {
      for (let x = 0; x < src.w; x++) {
        const sx = flip ? src.w - 1 - x : x;
        const a = src.alpha(sx, y);
        if (a === 0) continue;
        if (a === 255) this.set(dx + x, dy + y, src.get(sx, y));
        else this.tint(dx + x, dy + y, src.get(sx, y), a / 255);
      }
    }
  }

  /**
   * Add a one-pixel outline around everything drawn so far. Each outline pixel
   * takes a darkened version of the color it borders, which keeps shapes soft
   * and lets any two layers sit together without a hard black seam.
   */
  outline(strength = 0.72): this {
    const add: [number, number, Rgb][] = [];
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (this.alpha(x, y)) continue;
        let r = 0, g = 0, b = 0, n = 0;
        for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          if (this.alpha(x + ox, y + oy) === 255) {
            const c = this.get(x + ox, y + oy);
            r += c[0]; g += c[1]; b += c[2]; n++;
          }
        }
        if (n) add.push([x, y, mix([r / n, g / n, b / n], INK, strength)]);
      }
    }
    for (const [x, y, c] of add) this.set(x, y, c);
    return this;
  }

  /** Smallest box holding every painted pixel, or null when empty. */
  bounds(): { x: number; y: number; w: number; h: number } | null {
    let x0 = this.w, y0 = this.h, x1 = -1, y1 = -1;
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (!this.alpha(x, y)) continue;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }

  crop(x: number, y: number, w: number, h: number): PixelBuffer {
    const out = new PixelBuffer(w, h);
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const a = this.alpha(x + i, y + j);
        if (a) out.set(i, j, this.get(x + i, y + j), a);
      }
    }
    return out;
  }
}

/** Letter-to-color map used by hand-drawn grids. '.' and ' ' are always empty. */
export type Inks = Record<string, string>;

export interface Grid {
  x: number;
  y: number;
  rows: readonly string[];
}

export function drawGrid(buf: PixelBuffer, grid: Grid, inks: Inks, dx = 0, dy = 0): void {
  grid.rows.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) {
      const ch = row[i]!;
      if (ch === '.' || ch === ' ') continue;
      const color = inks[ch];
      if (!color) throw new Error(`No ink "${ch}" for grid row "${row}"`);
      buf.set(grid.x + i + dx, grid.y + j + dy, hex(color));
    }
  });
}

/** Deterministic pseudo-random numbers so painted scenery never shifts between loads. */
export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
