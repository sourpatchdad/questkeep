import { PixelBuffer, hex, seeded, type Rgb } from '../buffer.ts';

/** Repeatable per-pixel noise in the range 0 to 1. */
export function hash(x: number, y: number, seed = 0): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed + 1, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth noise with features about `size` pixels wide. */
export function smooth(x: number, y: number, size: number, seed = 0): number {
  const gx = Math.floor(x / size), gy = Math.floor(y / size);
  const fx = x / size - gx, fy = y / size - gy;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash(gx, gy, seed), b = hash(gx + 1, gy, seed), c = hash(gx, gy + 1, seed), d = hash(gx + 1, gy + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

export type Tones = readonly Rgb[];
const tones = (...c: string[]): Tones => c.map(hex);

export const FOLIAGE = {
  oak: tones('#1b3a30', '#255036', '#34693b', '#4c8442', '#71a44e', '#a2c765'),
  pine: tones('#17332f', '#1f473b', '#2c5e46', '#417a52', '#5f9762', '#86b277'),
  amber: tones('#6b3320', '#96491f', '#c26a24', '#dd9032', '#f0b84f', '#fadb85'),
  apple: tones('#23452f', '#336037', '#4a7d3f', '#6b9c48', '#93bb59', '#bcd679'),
  bush: tones('#20422f', '#2f5c38', '#437741', '#5f944b', '#86b45c', '#aecd77'),
} as const;

/** Rounded leafy masses, shaded as overlapping spheres and broken up with leaf noise. */
export function foliage(b: PixelBuffer, blobs: readonly [number, number, number][], ramp: Tones, seed: number): void {
  for (let y = 0; y < b.h; y++) {
    for (let x = 0; x < b.w; x++) {
      let top = -1, nx = 0, ny = 0, rim = 0;
      for (const [cx, cy, r] of blobs) {
        const wobble = r + (hash(x >> 1, y >> 1, seed) - 0.5) * 2.2;
        const dx = x - cx, dy = (y - cy) * 1.12;
        const d2 = dx * dx + dy * dy;
        if (d2 > wobble * wobble) continue;
        const z = Math.sqrt(wobble * wobble - d2) + (cy * 0.35);
        if (z > top) {
          top = z; nx = dx / r; ny = dy / r; rim = Math.sqrt(d2) / r;
        }
      }
      if (top < 0) continue;
      const leaf = hash(x >> 1, (y + (x >> 1)) >> 1, seed + 7) * 0.34 + hash(x, y, seed + 9) * 0.14;
      const light = -nx * 0.42 - ny * 0.62 + (1 - rim) * 0.35 + leaf - 0.12;
      const i = Math.max(0, Math.min(ramp.length - 1, Math.floor((light + 0.62) * 3.7)));
      b.set(x, y, ramp[i]!);
    }
  }
}

const BARK = tones('#3b2622', '#573a2c', '#74503a', '#94694a');

export function trunk(b: PixelBuffer, cx: number, top: number, bottom: number, half: number): void {
  for (let y = top; y <= bottom; y++) {
    const flare = Math.max(0, y - bottom + 4);
    for (let x = cx - half - flare; x <= cx + half + flare; x++) {
      const t = (x - cx) / (half + flare + 1);
      const i = t < -0.45 ? 2 : t < 0.1 ? (hash(x, y >> 2, 3) > 0.72 ? 3 : 2) : t < 0.55 ? 1 : 0;
      b.set(x, y, BARK[hash(x, y >> 1, 5) > 0.86 ? Math.max(0, i - 1) : i]!);
    }
  }
}

export interface TreeSpec {
  w: number;
  h: number;
  blobs: readonly [number, number, number][];
  trunk: { x: number; top: number; half: number };
  ramp: Tones;
  seed: number;
  fruit?: string;
}

export function paintTree(spec: TreeSpec): PixelBuffer {
  const b = new PixelBuffer(spec.w, spec.h);
  trunk(b, spec.trunk.x, spec.trunk.top, spec.h - 3, spec.trunk.half);
  // Shade the trunk where the canopy hangs over it.
  for (let y = spec.trunk.top; y < spec.trunk.top + 7; y++) for (let x = 0; x < spec.w; x++) b.tint(x, y, hex('#2a1b24'), 0.4);
  const leaves = new PixelBuffer(spec.w, spec.h);
  foliage(leaves, spec.blobs, spec.ramp, spec.seed);
  if (spec.fruit) {
    const rnd = seeded(spec.seed);
    for (let i = 0; i < 40; i++) {
      const x = Math.floor(rnd() * spec.w), y = Math.floor(rnd() * spec.h * 0.7);
      if (leaves.alpha(x - 2, y) && leaves.alpha(x + 3, y) && leaves.alpha(x, y + 3) && i % 3 === 0) {
        leaves.rect(x, y, 2, 2, hex(spec.fruit));
        leaves.set(x, y, hex('#f3a58c'));
        leaves.set(x + 1, y + 2, spec.ramp[0]!);
      }
    }
  }
  b.outline(0.6);
  b.blit(leaves.outline(0.62), 0, 0);
  return b;
}

export function paintPine(w: number, h: number, seed: number): PixelBuffer {
  const b = new PixelBuffer(w, h);
  const cx = Math.floor(w / 2);
  trunk(b, cx, h - 12, h - 3, 2);
  const ramp = FOLIAGE.pine;
  const tiers = 5;
  for (let t = tiers - 1; t >= 0; t--) {
    const y0 = 2 + Math.floor((t * (h - 20)) / tiers);
    const y1 = y0 + Math.floor((h - 12) / tiers) + 9;
    for (let y = y0; y < y1; y++) {
      const k = (y - y0) / (y1 - y0);
      const half = k * (4 + ((w / 2 - 5) * (t + 1)) / tiers) + (hash(y >> 1, t, seed) - 0.5) * 2;
      for (let x = Math.ceil(cx - half); x <= cx + half; x++) {
        const side = (x - cx) / (half + 1);
        const light = 0.62 - side * 0.42 - k * 0.5 + (hash(x >> 1, y, seed) - 0.5) * 0.5 + (k > 0.86 ? -0.2 : 0);
        b.set(x, y, ramp[Math.max(0, Math.min(5, Math.floor(light * 6)))]!);
      }
    }
  }
  return b.outline(0.6);
}

export function paintBush(w: number, h: number, seed: number, flower?: string): PixelBuffer {
  const b = new PixelBuffer(w, h);
  foliage(b, [[w * 0.3, h * 0.62, h * 0.4], [w * 0.68, h * 0.6, h * 0.42], [w * 0.5, h * 0.45, h * 0.42]], FOLIAGE.bush, seed);
  if (flower) {
    for (let y = 2; y < h - 3; y++) for (let x = 2; x < w - 2; x++) {
      if (hash(x, y, seed + 40) > 0.94 && b.alpha(x, y) && b.alpha(x + 1, y + 1)) { b.set(x, y, hex(flower)); b.set(x + 1, y, hex('#fbf0de')); }
    }
  }
  return b.outline(0.62);
}

const STONE = tones('#565761', '#74757c', '#93938f', '#b5b2a5', '#d1ccb9');

export function paintRock(w: number, h: number, seed: number): PixelBuffer {
  const b = new PixelBuffer(w, h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const dx = (x - w / 2 + 0.5) / (w / 2 - 1), dy = (y - h * 0.58) / (h * 0.5);
    if (dx * dx + dy * dy > 1) continue;
    const light = 0.55 - dx * 0.35 - dy * 0.5 + (smooth(x, y, 3, seed) - 0.5) * 0.5;
    b.set(x, y, STONE[Math.max(0, Math.min(4, Math.floor(light * 5)))]!);
    if (y > h * 0.7 && hash(x, y, seed) > 0.7) b.set(x, y, hex('#6b8a4c'));
  }
  return b.outline(0.6);
}

export function paintFence(panels: number): PixelBuffer {
  const step = 14;
  const b = new PixelBuffer(panels * step + 6, 19);
  const [d, m, l, h] = tones('#4d3226', '#75503a', '#9a6f4b', '#c0946a') as [Rgb, Rgb, Rgb, Rgb];
  for (const y of [6, 11]) {
    b.rect(2, y, panels * step + 1, 1, h);
    b.rect(2, y + 1, panels * step + 1, 1, l);
    b.rect(2, y + 2, panels * step + 1, 1, d);
  }
  for (let i = 0; i <= panels; i++) {
    const x = 1 + i * step;
    b.rect(x, 3, 4, 14, m);
    b.rect(x, 3, 1, 14, l);
    b.rect(x + 3, 3, 1, 14, d);
    b.rect(x + 1, 2, 2, 1, h);
  }
  return b.outline(0.6);
}
