import { PixelBuffer, hex, type Rgb } from '../buffer.ts';
import { FOLIAGE, foliage, hash } from './paint.ts';

export const COTTAGE_W = 104;
export const COTTAGE_H = 104;
/** Chimney mouth and lit windows, relative to the cottage sprite. */
export const CHIMNEY = { x: 80, y: 6 };
export const LIGHTS = [{ x: 27, y: 76, r: 17 }, { x: 78, y: 76, r: 17 }, { x: 52, y: 40, r: 11 }];

const c = (s: string): Rgb => hex(s);
const PLASTER = ['#c7ab7d', '#dcc498', '#ead8b2', '#f4e8ca'].map(hex);
const BEAM = ['#3e2822', '#5a3b2b', '#7a5239', '#99704c'].map(hex);
const TILE = ['#5f2f2b', '#833f31', '#a65539', '#c47146', '#dc9159'].map(hex);
const STONE = ['#54545e', '#74747a', '#94938d', '#b4b0a1', '#cfc9b4'].map(hex);

function beam(b: PixelBuffer, x: number, y: number, w: number, h: number): void {
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const edge = w > h ? j / h : i / w;
    const grain = hash(w > h ? (x + i) >> 2 : x + i, w > h ? y + j : (y + j) >> 2, 21);
    const k = edge < 0.3 ? 3 : edge > 0.7 ? 1 : 2;
    b.set(x + i, y + j, BEAM[grain > 0.82 ? Math.max(0, k - 1) : k]!);
  }
}

function stoneRow(b: PixelBuffer, x: number, y: number, w: number, h: number, seed: number): void {
  for (let row = 0, j = y; j < y + h; row++, j += 5) {
    let i = x - Math.floor(hash(row, seed) * 5);
    while (i < x + w) {
      const bw = 5 + Math.floor(hash(i, row, seed) * 5);
      const tone = 1 + Math.floor(hash(i, row, seed + 3) * 3);
      for (let v = 0; v < 5; v++) for (let u = 0; u < bw; u++) {
        const px = i + u, py = j + v;
        if (px < x || px >= x + w || py >= y + h) continue;
        const t = u === bw - 1 || v === 4 ? 0 : v === 0 ? Math.min(4, tone + 1) : tone;
        b.set(px, py, STONE[t]!);
      }
      i += bw;
    }
  }
}

function window_(b: PixelBuffer, x: number, y: number, w: number, h: number): void {
  b.rect(x - 2, y - 2, w + 4, h + 4, BEAM[1]!);
  b.rect(x - 2, y - 2, w + 4, 1, BEAM[3]!);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const glow = 1 - (Math.abs(i - w / 2) / w + Math.abs(j - h * 0.6) / h);
    b.set(x + i, y + j, c(glow > 0.62 ? '#ffe9a3' : glow > 0.32 ? '#f9ca66' : '#e39f43'));
  }
  b.rect(x + Math.floor(w / 2), y, 1, h, BEAM[1]!);
  b.rect(x, y + Math.floor(h / 2), w, 1, BEAM[1]!);
}

/** A timber-framed cottage with clay shingles, an ivy corner, and a round-topped green door. */
export function paintCottage(): PixelBuffer {
  const b = new PixelBuffer(COTTAGE_W, COTTAGE_H);
  const L = 11, R = 92, base = 99, wall = 56;

  // Chimney behind the roof.
  stoneRow(b, 74, 8, 13, 26, 4);
  b.rect(72, 7, 17, 3, STONE[2]!);
  b.rect(72, 7, 17, 1, STONE[4]!);
  b.rect(72, 9, 17, 1, STONE[0]!);
  b.rect(77, 6, 7, 1, c('#33262a'));

  // Plaster walls, warmer toward the ground.
  for (let y = wall; y < base; y++) for (let x = L; x <= R; x++) {
    const n = hash(x >> 1, y >> 1, 8);
    const k = y < wall + 7 ? 0 : n > 0.9 ? 1 : n > 0.25 ? 2 : 3;
    b.set(x, y, PLASTER[x > R - 4 ? Math.max(0, k - 1) : k]!);
  }
  stoneRow(b, L, 90, R - L + 1, 10, 9);
  // Timber frame.
  beam(b, L, 60, R - L + 1, 4);
  beam(b, L, 86, R - L + 1, 4);
  for (const x of [L, 39, 61, R - 3]) beam(b, x, 60, 4, 30);
  for (let i = 0; i < 9; i++) { // corner braces
    b.rect(L + 4 + i, 64 + i, 2, 2, BEAM[2]!);
    b.rect(R - 5 - i, 64 + i, 2, 2, BEAM[1]!);
  }

  // Door: rounded top, planks, brass ring, stone step.
  for (let y = 66; y < 97; y++) {
    const cut = y < 70 ? 5 - Math.floor((y - 66) * 1.3) : 0;
    for (let x = 43 + cut; x < 61 - cut; x++) {
      const frame = x < 45 + cut || x > 58 - cut || y < 68;
      const plank = (x - 45) % 4;
      b.set(x, y, frame ? BEAM[x < 47 ? 2 : 1]! : c(plank === 3 ? '#22432f' : plank === 0 ? '#5b8b5c' : hash(x, y >> 2, 2) > 0.8 ? '#356046' : '#417050'));
    }
  }
  b.rect(47, 74, 10, 1, c('#2b3a34'));
  b.rect(47, 88, 10, 1, c('#2b3a34'));
  b.rect(55, 81, 2, 3, c('#dba437'));
  b.set(55, 81, c('#f7d978'));
  b.rect(50, 71, 4, 3, c('#f9ca66'));
  b.rect(51, 71, 1, 3, c('#22432f'));
  b.rect(40, 97, 24, 3, STONE[3]!);
  b.rect(40, 97, 24, 1, STONE[4]!);
  b.rect(40, 100, 24, 1, STONE[0]!);

  window_(b, 21, 70, 13, 13);
  window_(b, 71, 70, 13, 13);
  // Window boxes.
  for (const x of [18, 68]) {
    b.rect(x, 85, 19, 4, c('#8a5a38'));
    b.rect(x, 85, 19, 1, c('#b27d50'));
    b.rect(x, 88, 19, 1, c('#573726'));
    for (let i = 0; i < 19; i++) {
      const h = 2 + Math.floor(hash(i, x, 3) * 3);
      b.rect(x + i, 85 - h, 1, h, FOLIAGE.bush[2 + (i % 3)]!);
      if (i % 3 === 1) { b.rect(x + i, 84 - h, 2, 2, c(['#e08d92', '#f5efe0', '#e6b041'][(i + x) % 3]!)); }
    }
  }

  // Roof: rows of clay shingles with a gentle sag and an overhang.
  const roofTop = 17, roofBottom = 60;
  for (let y = roofTop; y < roofBottom; y++) {
    const k = (y - roofTop) / (roofBottom - roofTop);
    const inset = Math.round((1 - k) * 17 + Math.sin(k * Math.PI) * 2);
    const x0 = 3 + inset, x1 = COTTAGE_W - 4 - inset;
    const row = Math.floor((y - roofTop) / 5), v = (y - roofTop) % 5;
    for (let x = x0; x <= x1; x++) {
      const u = (x + (row % 2) * 4 + 200) % 8;
      const id = Math.floor((x + (row % 2) * 4 + 200) / 8);
      let t = 2 + (hash(id, row, 31) > 0.74 ? 1 : 0) - (hash(id, row, 32) > 0.82 ? 1 : 0);
      if (v === 0) t = 0;
      else if (v === 1) t -= 1;
      else if (v === 4 && u > 0 && u < 7) t += 1;
      if (u === 7) t = Math.min(t, 1);
      if (v === 4 && (u === 0 || u === 7)) t = 0;
      if (x > x1 - 8) t -= 1;
      if (y < roofTop + 2) t = 4;
      b.set(x, y, TILE[Math.max(0, Math.min(4, t))]!);
    }
  }
  b.rect(3, roofBottom, COTTAGE_W - 7, 1, TILE[0]!);
  // Moss on the shaded shingles.
  for (let y = roofTop + 6; y < roofBottom; y++) for (let x = 6; x < 34; x++) {
    if (hash(x >> 1, y >> 1, 55) > 0.9 - (34 - x) * 0.004 && b.alpha(x, y)) b.set(x, y, c(hash(x, y, 1) > 0.5 ? '#7f9a4c' : '#5d7d42'));
  }

  // Dormer with a small lit window.
  for (let y = 27; y < 50; y++) for (let x = 43; x < 62; x++) b.set(x, y, PLASTER[x > 58 ? 1 : 2]!);
  beam(b, 43, 34, 2, 16);
  beam(b, 60, 34, 2, 16);
  beam(b, 43, 47, 19, 3);
  window_(b, 48, 36, 9, 9);
  for (let i = 0; i < 14; i++) {
    const y = 21 + i;
    for (const [x, t] of [[52 - i, 3], [51 - i, 2], [53 + i, 2], [54 + i, 1]] as const) { b.set(x, y, TILE[t]!); b.set(x, y + 1, TILE[t]!); b.set(x, y + 2, TILE[Math.max(0, t - 1)]!); b.set(x, y + 3, TILE[0]!); }
  }

  const ivy = new PixelBuffer(COTTAGE_W, COTTAGE_H);
  foliage(ivy, [[91, 93, 7], [94, 84, 6], [91, 75, 5], [95, 67, 4], [84, 97, 5], [10, 96, 6], [15, 98, 5]], FOLIAGE.bush, 77);
  b.outline(0.66);
  b.blit(ivy.outline(0.6), 0, 0);
  return b;
}
