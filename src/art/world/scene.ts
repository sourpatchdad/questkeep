import { PixelBuffer, hex, mix, seeded, type Rgb } from '../buffer.ts';
import { COTTAGE_H, COTTAGE_W, paintCottage } from './cottage.ts';
import { FOLIAGE, hash, paintBush, paintFence, paintPine, paintRock, paintTree, smooth } from './paint.ts';

export const WORLD_W = 320;
export const WORLD_H = 320;

/** The green outside the front door, where the character stands. */
export const HOME = { x: 160, y: 196 };
export const COTTAGE_AT = { x: 108, y: 44 };
export const BRIDGE = { x: 196, w: 30 };

export interface Prop {
  id: string;
  sprite: PixelBuffer;
  x: number;
  /** Ground line used to sort props front to back. */
  base: number;
  /** Footprint that blocks walking, relative to the prop's ground center. */
  block?: { w: number; h: number };
}

/** Center line of the stream. It wanders, but never far. */
export const streamY = (x: number) => 268 + Math.sin(x / 41) * 9 + Math.sin(x / 17 + 2) * 3 - x * 0.03;
export const STREAM_HALF = 15;

const PATH: readonly [number, number][] = [[160, 140], [160, 165], [156, 190], [164, 215], [190, 236], [210, 250], [211, 290], [222, 325]];

function distToPath(x: number, y: number): number {
  let best = 1e9;
  for (let i = 0; i < PATH.length - 1; i++) {
    const [ax, ay] = PATH[i]!, [bx, by] = PATH[i + 1]!;
    const vx = bx - ax, vy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy)));
    best = Math.min(best, Math.hypot(x - ax - t * vx, y - ay - t * vy));
  }
  return best;
}

const GRASS = ['#5f8f45', '#6f9f4c', '#7fae55', '#90bc60'].map(hex);
const DIRT = ['#a78552', '#bf9c63', '#d2b27a', '#e2c792'].map(hex);
const BANK = ['#4a5a3a', '#6d6248', '#8f7f5c'].map(hex);
const WATER = ['#2e6f8c', '#3b86a0', '#4f9db1', '#7cc0c6', '#c6ecea'].map(hex);

export function paintGround(): PixelBuffer {
  const b = new PixelBuffer(WORLD_W, WORLD_H);
  for (let y = 0; y < WORLD_H; y++) {
    for (let x = 0; x < WORLD_W; x++) {
      const n = smooth(x, y, 34, 1) * 0.6 + smooth(x, y, 11, 2) * 0.4;
      let c: Rgb = GRASS[n < 0.34 ? 0 : n < 0.52 ? 1 : n < 0.72 ? 2 : 3]!;
      // Short blades break up the flat areas.
      const blade = hash(x, y >> 1, 4);
      if (blade > 0.955) c = GRASS[0]!;
      else if (blade < 0.035) c = GRASS[3]!;

      const d = distToPath(x, y) + (smooth(x, y, 5, 9) - 0.5) * 5;
      const forecourt = Math.hypot((x - 160) / 1.7, y - 152) + (smooth(x, y, 6, 12) - 0.5) * 6;
      const p = Math.min(d, forecourt - 8);
      if (p < 9) {
        const m = smooth(x, y, 7, 14) * 0.6 + hash(x >> 1, y >> 1, 15) * 0.4;
        c = DIRT[m < 0.28 ? 1 : m < 0.72 ? 2 : 3]!;
        if (p > 7.6) c = DIRT[0]!;
      } else if (p < 10.2) c = mix(GRASS[0]!, hex('#3d6236'), 0.5);
      b.set(x, y, c);
    }
  }
  // Flat stones set into the path.
  const rnd = seeded(5);
  const taken: [number, number][] = [];
  for (let i = 0; i < 420; i++) {
    const x = 120 + Math.floor(rnd() * 110), y = 142 + Math.floor(rnd() * 178);
    if (distToPath(x + 2, y + 1) > 6 || b.get(x - 1, y + 1)[0] < 160 || taken.some(([a, c]) => Math.abs(a - x) < 9 && Math.abs(c - y) < 6)) continue;
    taken.push([x, y]);
    const w = 4 + Math.floor(rnd() * 4), h = 3 + Math.floor(rnd() * 2);
    const tone = rnd() > 0.5 ? '#b9b29d' : '#a8a291';
    b.rect(x + 1, y, w - 2, h, hex(tone));
    b.rect(x, y + 1, w, h - 2, hex(tone));
    b.rect(x + 1, y, w - 2, 1, hex('#d5cfb8'));
    b.rect(x + 1, y + h, w - 2, 1, hex('#7f7354'));
  }
  // Flowers and tufts, in loose drifts.
  for (let i = 0; i < 1100; i++) {
    const x = Math.floor(rnd() * WORLD_W), y = Math.floor(rnd() * WORLD_H);
    if (distToPath(x, y) < 13 || Math.hypot((x - 160) / 1.7, y - 152) < 24) continue;
    const drift = smooth(x, y, 26, 22);
    if (drift > 0.56 && i % 2 === 0) {
      const col = hex(['#f5efe0', '#e6b041', '#e08d92', '#b9a3d6'][Math.floor(smooth(x, y, 40, 23) * 4)]!);
      b.set(x, y + 1, GRASS[0]!); b.set(x - 1, y, col); b.set(x + 1, y, col); b.set(x, y - 1, col); b.set(x, y, hex('#f7d978'));
    } else if (drift < 0.52) {
      b.set(x, y, hex('#47743a')); b.set(x - 1, y - 1, hex('#47743a')); b.set(x + 1, y - 2, hex('#a6cb6f')); b.set(x + 1, y - 1, hex('#5f8f45'));
    }
  }
  // Garden bed to the right of the green.
  const gx = 228, gy = 152, gw = 62, gh = 42;
  b.rect(gx - 1, gy - 1, gw + 2, gh + 2, hex('#4a3227'));
  for (let y = gy; y < gy + gh; y++) for (let x = gx; x < gx + gw; x++) {
    const row = (y - gy) % 14;
    b.set(x, y, hex(row < 2 ? '#5b3d2e' : row > 11 ? '#513527' : hash(x >> 1, y, 61) > 0.8 ? '#8b6147' : '#73503a'));
  }
  for (let r = 0; r < 3; r++) for (let i = 0; i < 6; i++) crop(b, gx + 6 + i * 10, gy + 8 + r * 14, r);

  // Banks and still water.
  for (let x = 0; x < WORLD_W; x++) {
    const mid = streamY(x);
    for (let y = Math.floor(mid - 24); y < mid + 24; y++) {
      const e = Math.abs(y - mid) + (smooth(x, y, 6, 30) - 0.5) * 4;
      if (e < STREAM_HALF - 2) b.set(x, y, waterAt(x, y, mid, 0));
      else if (e < STREAM_HALF) b.set(x, y, y < mid ? hex('#274f5f') : WATER[3]!);
      else if (e < STREAM_HALF + 2.5) b.set(x, y, BANK[y < mid ? 1 : 2]!);
      else if (e < STREAM_HALF + 4) b.set(x, y, BANK[0]!);
    }
  }
  // Stones along the banks.
  for (let x = 4; x < WORLD_W; x += 9 + Math.floor(rnd() * 12)) {
    for (const side of [-1, 1]) {
      if (Math.abs(x - BRIDGE.x - 15) < 24 || rnd() > 0.62) continue;
      const w = 6 + Math.floor(rnd() * 7);
      b.blit(paintRock(w, Math.floor(w * 0.8), x + side), x, Math.round(streamY(x) + side * (STREAM_HALF + 1) - 4));
    }
  }
  return b;
}

function crop(b: PixelBuffer, x: number, y: number, kind: number): void {
  const leaf = FOLIAGE.bush;
  if (kind === 0) { // cabbages
    for (let j = -4; j <= 3; j++) for (let i = -4; i <= 4; i++) if (i * i + j * j * 1.4 < 17) b.set(x + i, y + j, hash(x + i, y + j, 3) > 0.6 ? leaf[5]! : i + j < 0 ? leaf[4]! : leaf[2]!);
    b.rect(x - 1, y - 1, 2, 2, hex('#dcebb0'));
  } else if (kind === 1) { // tomatoes on canes
    b.rect(x, y - 8, 1, 12, hex('#8a5a38'));
    for (let j = -7; j < 3; j++) for (let i = -3; i <= 3; i++) if (hash(x + i, y + j, 8) > 0.42) b.set(x + i, y + j, leaf[1 + ((i + j) & 1) + (i < 0 ? 1 : 0)]!);
    for (const [i, j] of [[-2, -4], [2, -1], [-1, 1]] as const) { b.rect(x + i, y + j, 2, 2, hex('#c1442e')); b.set(x + i, y + j, hex('#ee8a63')); }
  } else { // pumpkins
    for (let i = -5; i <= 5; i++) b.set(x + i, y + 3, leaf[(i & 1) + 1]!);
    for (let j = -3; j <= 3; j++) for (let i = -4; i <= 4; i++) if (i * i + j * j * 1.7 < 18) b.set(x + i, y + j, hex(Math.abs(i) === 2 ? '#b65f20' : i < 0 ? '#f0a344' : '#d9822f'));
    b.rect(x, y - 5, 1, 2, hex('#4d7f49'));
  }
}

function waterAt(x: number, y: number, mid: number, frame: number): Rgb {
  const depth = 1 - Math.abs(y - mid) / STREAM_HALF;
  const flow = x - frame * 3 + Math.sin(y * 0.9) * 2;
  const ripple = smooth(flow, y * 3.2, 9, 70);
  if (ripple > 0.8 && hash(Math.floor(flow / 5), y, 71) > 0.35) return WATER[ripple > 0.88 ? 4 : 3]!;
  return WATER[depth > 0.62 ? 0 : depth > 0.3 ? 1 : 2]!;
}

/** Soft contact shadow, stretched down and to the right of the light. */
export function castShadow(ground: PixelBuffer, cx: number, base: number, half: number, depth = half * 0.36): void {
  const ink = hex('#1c3a33');
  for (let y = Math.floor(base - depth); y <= base + depth; y++) for (let x = Math.floor(cx - half); x <= cx + half * 1.25; x++) {
    const dx = (x - cx - half * 0.12) / (half * 1.12), dy = (y - base) / depth;
    if (dx * dx + dy * dy <= 1) ground.tint(x, y, ink, 0.34);
  }
}

export const WATER_FRAMES = 6;

/** One frame of moving water, transparent everywhere else. */
export function paintWater(frame: number): PixelBuffer {
  const b = new PixelBuffer(WORLD_W, WORLD_H);
  for (let x = 0; x < WORLD_W; x++) {
    const mid = streamY(x);
    for (let y = Math.floor(mid - STREAM_HALF); y < mid + STREAM_HALF; y++) {
      const e = Math.abs(y - mid) + (smooth(x, y, 6, 30) - 0.5) * 4;
      if (e < STREAM_HALF - 2) b.set(x, y, waterAt(x, y, mid, frame));
    }
  }
  return b;
}

export function paintBridge(): PixelBuffer {
  const w = BRIDGE.w + 8, h = 52;
  const b = new PixelBuffer(w, h);
  for (let y = 4; y < h - 4; y++) {
    const plank = Math.floor((y - 4) / 5), v = (y - 4) % 5;
    for (let x = 4; x < w - 4; x++) {
      const g = hash(x >> 2, plank, 14);
      b.set(x, y, hex(v === 4 ? '#4d3226' : v === 0 ? '#c9a06f' : g > 0.75 ? '#8f6442' : '#a97b52'));
    }
  }
  for (const x of [2, w - 6]) {
    b.rect(x, 2, 4, h - 5, hex('#7a523a'));
    b.rect(x, 2, 1, h - 5, hex('#b58858'));
    b.rect(x + 3, 2, 1, h - 5, hex('#4d3226'));
    for (const y of [1, 16, 31, 45]) { b.rect(x - 1, y, 6, 5, hex('#8f6442')); b.rect(x - 1, y, 6, 1, hex('#d9b27e')); b.rect(x - 1, y + 4, 6, 1, hex('#4d3226')); }
  }
  return b.outline(0.62);
}

const oak = (seed: number, big = true) => big
  ? paintTree({ w: 80, h: 92, seed, ramp: FOLIAGE.oak, trunk: { x: 40, top: 54, half: 5 }, blobs: [[22, 40, 18], [58, 40, 18], [40, 22, 20], [28, 28, 16], [54, 27, 16], [40, 44, 20]] })
  : paintTree({ w: 58, h: 68, seed, ramp: FOLIAGE.oak, trunk: { x: 29, top: 40, half: 3 }, blobs: [[17, 29, 13], [41, 30, 13], [29, 17, 15], [29, 33, 14]] });

const amberTree = () => paintTree({ w: 76, h: 88, seed: 44, ramp: FOLIAGE.amber, trunk: { x: 38, top: 50, half: 4 }, blobs: [[21, 38, 17], [55, 37, 17], [38, 20, 19], [27, 26, 15], [51, 26, 15], [38, 42, 18]] });

/** Everything that stands up from the ground and never moves. */
export function fixedProps(): Prop[] {
  const at = (id: string, sprite: PixelBuffer, cx: number, base: number, block?: Prop['block']): Prop => ({ id, sprite, x: Math.round(cx - sprite.w / 2), base, block });
  const small = oak(9, false);
  return [
    at('pine-1', paintPine(40, 74, 3), 104, 52, { w: 14, h: 8 }),
    at('pine-2', paintPine(46, 84, 8), 214, 58, { w: 14, h: 8 }),
    at('pine-3', paintPine(38, 66, 5), 142, 40, { w: 14, h: 8 }),
    at('pine-4', paintPine(42, 72, 6), 178, 38, { w: 14, h: 8 }),
    at('oak-1', oak(2), 38, 92, { w: 22, h: 10 }),
    at('oak-2', small, 80, 88, { w: 14, h: 8 }),
    at('amber-1', amberTree(), 244, 118, { w: 18, h: 10 }),
    at('oak-3', oak(5), 292, 86, { w: 22, h: 10 }),
    at('oak-4', oak(7), 18, 196, { w: 22, h: 10 }),
    at('oak-5', oak(9, false), 306, 246, { w: 14, h: 8 }),
    at('oak-6', oak(11), 62, 330, { w: 22, h: 10 }),
    at('pine-5', paintPine(44, 80, 12), 128, 330, { w: 14, h: 8 }),
    at('oak-7', oak(13), 286, 334, { w: 22, h: 10 }),
    { id: 'cottage', sprite: paintCottage(), x: COTTAGE_AT.x, base: COTTAGE_AT.y + COTTAGE_H - 3, block: { w: COTTAGE_W - 14, h: 46 } },
    at('bush-1', paintBush(30, 22, 3, '#e08d92'), 98, 150, { w: 24, h: 8 }),
    at('bush-2', paintBush(24, 18, 5), 218, 140, { w: 18, h: 8 }),
    at('bush-3', paintBush(28, 20, 8, '#e6b041'), 44, 242, { w: 22, h: 8 }),
    at('bush-4', paintBush(26, 20, 15), 252, 238, { w: 20, h: 8 }),
    at('rock-1', paintRock(18, 14, 2), 76, 160, { w: 14, h: 6 }),
    at('rock-2', paintRock(13, 10, 6), 92, 236, { w: 10, h: 6 }),
    at('fence-1', paintFence(5), 258, 206, { w: 72, h: 4 }),
    at('fence-2', paintFence(3), 62, 132, { w: 44, h: 4 }),
  ];
}

/** Ground with shadows already settled under the fixed scenery. */
export function paintScene(props: readonly Prop[]): PixelBuffer {
  const ground = paintGround();
  for (const p of props) {
    const cx = p.x + p.sprite.w / 2;
    if (p.id === 'cottage') castShadow(ground, cx + 3, p.base - 2, 50, 9);
    else if (p.id.startsWith('fence')) castShadow(ground, cx + 2, p.base - 1, p.sprite.w / 2, 3);
    else castShadow(ground, cx + 1, p.base - 2, p.sprite.w * (/^(oak|amber)/.test(p.id) ? 0.4 : 0.44));
  }
  return ground;
}

/** Where each garden piece stands once it is placed. */
export const DECOR_SPOTS: Record<string, { x: number; base: number; block: { w: number; h: number } }> = {
  'decor-planter': { x: 126, base: 156, block: { w: 24, h: 6 } },
  'decor-lantern-post': { x: 184, base: 186, block: { w: 8, h: 5 } },
  'decor-bench': { x: 112, base: 192, block: { w: 34, h: 8 } },
  'decor-book-stall': { x: 200, base: 164, block: { w: 24, h: 7 } },
  'decor-apple-tree': { x: 78, base: 222, block: { w: 14, h: 7 } },
  'decor-beehive': { x: 224, base: 228, block: { w: 18, h: 7 } },
  'decor-birdbath': { x: 128, base: 226, block: { w: 18, h: 7 } },
  'decor-flower-arch': { x: 160, base: 160, block: { w: 0, h: 0 } },
};
