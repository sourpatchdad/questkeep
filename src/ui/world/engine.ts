import { ANIMATIONS, FEET, FRAME, type Appearance, type Frame, type Loadout } from '../../art/character/compose.ts';
import { scoreTag } from '../../art/interface.ts';
import { composePet, PET_H, PET_W, petHop } from '../../art/pets.ts';
import { CHIMNEY, LIGHTS } from '../../art/world/cottage.ts';
import { DECOR_ART } from '../../art/world/decor.ts';
import {
  BRIDGE, COTTAGE_AT, DECOR_SPOTS, fixedProps, HOME, paintBridge, paintScene, paintWater, STREAM_HALF, streamY, WATER_FRAMES, WORLD_H, WORLD_W, type Prop,
} from '../../art/world/scene.ts';
import { PixelBuffer } from '../../art/buffer.ts';
import { cached, characterFrame, toCanvas } from '../sprites.ts';

export interface Actor { id: string; look: Appearance; loadout: Loadout; pet: string | null }
export interface WorldState {
  /** The first actor is the person's own character. The rest stand and idle. */
  actors: Actor[];
  decor: string[];
  night: boolean;
  still: boolean;
  /** Where the character sits in the view, from 0 (top) to 1 (bottom). */
  anchor: number;
  /** Smallest scale to draw at. */
  zoom?: number;
  /** Look at this spot instead of the character. */
  focus?: { x: number; y: number } | null;
}

interface Drawable { img: HTMLCanvasElement; x: number; y: number; base: number }
interface Assets { ground: HTMLCanvasElement; water: HTMLCanvasElement[]; bridge: HTMLCanvasElement; props: Prop[]; images: Map<string, HTMLCanvasElement>; shadow: HTMLCanvasElement }

let assets: Assets | null = null;
function load(): Assets {
  if (assets) return assets;
  const props = fixedProps();
  const shadow = new PixelBuffer(26, 9);
  for (let y = 0; y < 9; y++) for (let x = 0; x < 26; x++) if (((x - 12.5) / 12.5) ** 2 + ((y - 4) / 4) ** 2 <= 1) shadow.set(x, y, [28, 58, 51], 92);
  assets = {
    ground: toCanvas(paintScene(props)), water: Array.from({ length: WATER_FRAMES }, (_, i) => toCanvas(paintWater(i))), bridge: toCanvas(paintBridge()),
    props, images: new Map(props.map((p) => [p.id, toCanvas(p.sprite)])), shadow: toCanvas(shadow),
  };
  return assets;
}

const CELL = 8;
const COLS = WORLD_W / CELL;
const ROWS = WORLD_H / CELL;
const PARTY_SPOTS = [{ x: 128, y: 206 }, { x: 196, y: 204 }, { x: 142, y: 228 }, { x: 178, y: 230 }];

function blockedCells(decor: string[]): Uint8Array<ArrayBuffer> {
  const grid = new Uint8Array(COLS * ROWS);
  const block = (cx: number, base: number, w: number, h: number) => {
    for (let r = Math.floor((base - h) / CELL); r <= Math.floor((base - 1) / CELL); r++) for (let c = Math.floor((cx - w / 2) / CELL); c <= Math.floor((cx + w / 2 - 1) / CELL); c++) if (r >= 0 && c >= 0 && r < ROWS && c < COLS) grid[r * COLS + c] = 1;
  };
  for (const p of load().props) if (p.block) block(p.x + p.sprite.w / 2, p.base, p.block.w, p.block.h);
  for (const id of decor) { const s = DECOR_SPOTS[id]; if (s?.block.w) block(s.x, s.base, s.block.w, s.block.h); }
  block(259, 192, 62, 40); // garden bed
  for (let c = 0; c < COLS; c++) {
    const x = c * CELL + 4;
    for (let r = 0; r < ROWS; r++) {
      const y = r * CELL + 4;
      if (Math.abs(y - streamY(x)) < STREAM_HALF + 4 && !(x > BRIDGE.x + 2 && x < BRIDGE.x + BRIDGE.w - 2)) grid[r * COLS + c] = 1;
      if (r < 6 || r > ROWS - 2 || c < 1 || c > COLS - 2) grid[r * COLS + c] = 1;
    }
  }
  return grid;
}

/** Runs the little scene. It knows nothing about tasks: it is told who is there and when to celebrate. */
export class WorldEngine {
  private ctx: CanvasRenderingContext2D;
  private canvas: HTMLCanvasElement;
  private state: WorldState = { actors: [], decor: [], night: false, still: false, anchor: 0.62 };
  private grid = new Uint8Array(COLS * ROWS);
  private scale = 3;
  private box = { w: 0, h: 0 };
  private raf = 0;
  private last = 0;
  private drawn = 0;
  private clock = 0;
  private pos = { ...HOME };
  private pet = { x: HOME.x + 26, y: HOME.y + 4, moving: false };
  private facingLeft = false;
  private petLeft = false;
  private path: { x: number; y: number }[] = [];
  private keys = new Set<string>();
  private cheer: { at: number; amount: number } | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
  }

  update(state: WorldState): void {
    const decorChanged = state.decor.join() !== this.state.decor.join();
    const zoomed = state.zoom !== this.state.zoom;
    this.state = state;
    if (zoomed) this.resize(this.box.w, this.box.h);
    if (decorChanged || !this.grid.includes(1)) this.grid = blockedCells(state.decor);
    this.draw();
    this.run();
  }

  resize(cssW: number, cssH: number): void {
    if (!cssW || !cssH) return;
    this.box = { w: cssW, h: cssH };
    this.scale = Math.max(2, Math.ceil(Math.max(cssW / WORLD_W, cssH / WORLD_H)), this.state.zoom ?? Math.min(4, Math.round(cssW / 150)));
    this.canvas.width = Math.min(WORLD_W, Math.ceil(cssW / this.scale));
    this.canvas.height = Math.min(WORLD_H, Math.ceil(cssH / this.scale));
    this.canvas.style.width = `${this.canvas.width * this.scale}px`;
    this.canvas.style.height = `${this.canvas.height * this.scale}px`;
    this.draw();
  }

  celebrate(amount: number): void {
    this.cheer = { at: this.clock, amount };
    this.path = [];
    this.run();
  }

  /** Walk to a point given in CSS pixels from the canvas corner. */
  walkTo(cssX: number, cssY: number): void {
    const cam = this.camera();
    this.path = this.route({ x: cam.x + cssX / this.scale, y: cam.y + cssY / this.scale });
    this.run();
  }

  key(name: string, down: boolean): void {
    if (down) { this.keys.add(name); this.path = []; this.run(); } else this.keys.delete(name);
  }

  releaseKeys(): void { this.keys.clear(); }

  stop(): void { cancelAnimationFrame(this.raf); this.raf = 0; }

  private free(x: number, y: number): boolean {
    const c = Math.floor(x / CELL), r = Math.floor(y / CELL);
    return c >= 0 && r >= 0 && c < COLS && r < ROWS && !this.grid[r * COLS + c];
  }

  /** Shortest walkable route on an 8-pixel grid. Heads for the nearest reachable cell when the target is blocked. */
  private route(to: { x: number; y: number }): { x: number; y: number }[] {
    const cell = (p: { x: number; y: number }) => Math.max(0, Math.min(ROWS - 1, Math.floor(p.y / CELL))) * COLS + Math.max(0, Math.min(COLS - 1, Math.floor(p.x / CELL)));
    const start = cell(this.pos), goal = cell(to);
    const from = new Int32Array(COLS * ROWS).fill(-1);
    const queue = [start];
    from[start] = start;
    let best = start, bestD = Infinity;
    for (let i = 0; i < queue.length; i++) {
      const at = queue[i]!, c = at % COLS, r = (at - c) / COLS;
      const d = Math.hypot(c - (goal % COLS), r - Math.floor(goal / COLS));
      if (d < bestD) { bestD = d; best = at; }
      if (at === goal) break;
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
        const nc = c + dc, nr = r + dr, n = nr * COLS + nc;
        if (nc < 0 || nr < 0 || nc >= COLS || nr >= ROWS || this.grid[n] || from[n] !== -1) continue;
        if (dc && dr && (this.grid[r * COLS + nc] || this.grid[nr * COLS + c])) continue;
        from[n] = at;
        queue.push(n);
      }
    }
    const out: { x: number; y: number }[] = [];
    for (let at = best; at !== start; at = from[at]!) out.unshift({ x: (at % COLS) * CELL + 4, y: Math.floor(at / COLS) * CELL + 5 });
    return out;
  }

  private run(): void {
    if (this.raf) return;
    this.last = performance.now();
    const step = (now: number) => {
      // The first frame can be stamped a moment before the loop was started.
      const dt = Math.max(0, Math.min(100, now - this.last));
      this.last = now;
      this.clock += dt;
      const moving = this.move(dt);
      if (this.cheer && this.clock - this.cheer.at > 1700) this.cheer = null;
      if (moving || this.cheer || now - this.drawn > 90) { this.draw(); this.drawn = now; }
      // With reduced motion the scene holds still unless the person is walking or just finished a task.
      this.raf = this.state.still && !moving && !this.cheer ? 0 : requestAnimationFrame(step);
      if (!this.raf) this.draw();
    };
    this.raf = requestAnimationFrame(step);
  }

  private walking = false;
  private move(dt: number): boolean {
    const speed = (62 * dt) / 1000;
    let vx = Number(this.keys.has('ArrowRight')) - Number(this.keys.has('ArrowLeft'));
    let vy = Number(this.keys.has('ArrowDown')) - Number(this.keys.has('ArrowUp'));
    if (vx || vy) {
      const len = Math.hypot(vx, vy);
      const nx = this.pos.x + (vx / len) * speed, ny = this.pos.y + (vy / len) * speed;
      if (this.free(nx, this.pos.y)) this.pos.x = nx;
      if (this.free(this.pos.x, ny)) this.pos.y = ny;
    } else if (this.path.length) {
      const next = this.path[0]!;
      vx = next.x - this.pos.x;
      vy = next.y - this.pos.y;
      const d = Math.hypot(vx, vy);
      if (d <= speed) { Object.assign(this.pos, next); this.path.shift(); } else { this.pos.x += (vx / d) * speed; this.pos.y += (vy / d) * speed; }
    }
    this.walking = !!(vx || vy);
    if (Math.abs(vx) > 0.4) this.facingLeft = vx < 0;

    const heel = { x: this.pos.x + (this.facingLeft ? 25 : -25) * (this.walking ? 1 : 0), y: this.pos.y + 3 };
    if (!this.walking) heel.x = this.pos.x + (this.pet.x >= this.pos.x ? 27 : -27);
    const dx = heel.x - this.pet.x, dy = heel.y - this.pet.y, d = Math.hypot(dx, dy);
    this.pet.moving = d > 3;
    if (this.pet.moving) {
      const go = Math.min(d, speed * (d > 40 ? 1.5 : 0.95));
      this.pet.x += (dx / d) * go;
      this.pet.y += (dy / d) * go;
      this.petLeft = dx > 0;
    }
    return this.walking || this.pet.moving;
  }

  private camera(): { x: number; y: number } {
    const { width: w, height: h } = this.canvas;
    const at = this.state.focus ?? this.pos;
    return {
      x: Math.round(Math.max(0, Math.min(WORLD_W - w, at.x - w / 2))),
      y: Math.round(Math.max(0, Math.min(WORLD_H - h, at.y - h * this.state.anchor))),
    };
  }

  private frame(list: readonly Frame[], elapsed: number, loop = true): Frame {
    const total = list.reduce((n, f) => n + f.ms, 0);
    let t = loop ? elapsed % total : Math.min(elapsed, total - 1);
    for (const f of list) { if (t < f.ms) return f; t -= f.ms; }
    return list.at(-1)!;
  }

  draw(): void {
    const a = load();
    const { ctx } = this;
    const { width: w, height: h } = this.canvas;
    const { still, night, actors, decor } = this.state;
    const cam = this.camera();
    ctx.imageSmoothingEnabled = false;
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.drawImage(a.ground, -cam.x, -cam.y);
    const wf = still ? 0 : Math.floor(this.clock / 260) % (WATER_FRAMES * 2 - 2);
    ctx.drawImage(a.water[wf < WATER_FRAMES ? wf : WATER_FRAMES * 2 - 2 - wf]!, -cam.x, -cam.y);
    ctx.drawImage(a.bridge, BRIDGE.x - 4 - cam.x, 240 - cam.y);

    const items: Drawable[] = a.props.map((p) => ({ img: a.images.get(p.id)!, x: p.x, y: p.base - p.sprite.h, base: p.base }));
    for (const id of decor) {
      const spot = DECOR_SPOTS[id];
      if (!spot) continue;
      const img = cached(id, DECOR_ART[id]!);
      items.push({ img, x: spot.x - Math.floor(img.width / 2), y: spot.base - img.height, base: spot.base });
    }

    actors.forEach((actor, i) => {
      const own = i === 0;
      const at = own ? this.pos : PARTY_SPOTS[(i - 1) % PARTY_SPOTS.length]!;
      const cheering = own && this.cheer;
      const f = cheering ? this.frame(still ? ANIMATIONS.cheer : ANIMATIONS.celebrate, this.clock - cheering.at, false)
        : own && this.walking ? this.frame(ANIMATIONS.walk, this.clock)
          : still ? ANIMATIONS.still[0]! : this.frame(ANIMATIONS.idle, this.clock + i * 830);
      const x = Math.round(at.x), y = Math.round(at.y);
      ctx.drawImage(a.shadow, x - 13 - cam.x, y - 5 - cam.y);
      items.push({ img: characterFrame(actor.look, actor.loadout, f), x: x - FRAME / 2, y: y - FEET - f.lift, base: y });
      if (actor.pet) {
        const px = Math.round(own ? this.pet.x : at.x + 25), py = Math.round(own ? this.pet.y : at.y + 3);
        const hopping = own && !still && (this.pet.moving || cheering);
        const t = (this.clock % 320) / 320;
        const hop = hopping ? Math.round(Math.sin(t * Math.PI) * petHop(actor.pet)) : 0;
        const alt = hopping ? t > 0.5 : !still && Math.floor((this.clock + i * 500) / 640) % 4 === 1;
        const img = cached(`${actor.pet}${alt}`, () => composePet(actor.pet!, alt));
        ctx.drawImage(a.shadow, 3, 0, 20, 9, px - 10 - cam.x, py - 5 - cam.y, 20, 7);
        items.push({ img: own && this.petLeft && this.pet.moving ? flipped(actor.pet, alt, img) : img, x: px - PET_W / 2, y: py - PET_H - hop + 1, base: py });
      }
    });

    items.sort((p, q) => p.base - q.base);
    for (const d of items) ctx.drawImage(d.img, d.x - cam.x, d.y - cam.y);
    if (!still) this.smoke(cam);
    if (night) this.nightfall(cam, w, h);
    if (this.cheer) this.score(cam);
  }

  private smoke(cam: { x: number; y: number }): void {
    const { ctx } = this;
    for (let i = 0; i < 5; i++) {
      const t = ((this.clock / 4200 + i / 5) % 1);
      const size = Math.round(3 + t * 6);
      ctx.globalAlpha = 0.5 * (1 - t);
      ctx.fillStyle = '#efe9dc';
      const x = Math.round(COTTAGE_AT.x + CHIMNEY.x + Math.sin(t * 5 + i) * 3 + t * 7 - size / 2 - cam.x), y = Math.round(COTTAGE_AT.y + CHIMNEY.y - t * 34 - size / 2 - cam.y);
      ctx.fillRect(x + 1, y, size - 2, size);
      ctx.fillRect(x, y + 1, size, size - 2);
    }
    ctx.globalAlpha = 1;
  }

  /** Evening light for the dark theme: a blue wash with lamplight cut back in. */
  private nightfall(cam: { x: number; y: number }, w: number, h: number): void {
    const { ctx } = this;
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = '#7683b4';
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'screen';
    const lamps = LIGHTS.map((l) => ({ x: COTTAGE_AT.x + l.x, y: COTTAGE_AT.y + l.y, r: l.r }));
    if (this.state.decor.includes('decor-lantern-post')) lamps.push({ x: DECOR_SPOTS['decor-lantern-post']!.x, y: 151, r: 26 });
    if (this.state.actors[0]?.loadout.offHand === 'storm-lantern') lamps.push({ x: Math.round(this.pos.x) + 9, y: Math.round(this.pos.y) - 6, r: 20 });
    for (const l of lamps) for (const [k, color] of [[1, '#1d1407'], [0.68, '#2f1f0a'], [0.36, '#4a300f']] as const) {
      const r = Math.round(l.r * k);
      ctx.fillStyle = color;
      for (let y = -r; y <= r; y++) { const half = Math.floor(Math.sqrt(r * r - y * y)); ctx.fillRect(l.x - half - cam.x, l.y + y - cam.y, half * 2, 1); }
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  private score(cam: { x: number; y: number }): void {
    const { ctx, cheer } = this;
    const t = Math.min(1, (this.clock - cheer!.at) / 1500);
    const rise = this.state.still ? 0 : Math.round(10 * (1 - (1 - t) ** 3));
    const x = Math.round(this.pos.x) - cam.x, y = Math.round(this.pos.y) - 50 - cam.y;
    ctx.globalAlpha = t > 0.8 && !this.state.still ? 1 - (t - 0.8) * 5 : 1;
    if (cheer!.amount > 0) {
      const tag = cached(`score${cheer!.amount}`, () => scoreTag(cheer!.amount));
      ctx.drawImage(tag, x - Math.floor(tag.width / 2), Math.max(0, y - rise));
    }
    if (!this.state.still) {
      for (let i = 0; i < 9; i++) {
        const angle = (i / 9) * Math.PI * 2 + 0.3, d = 14 + t * 20;
        ctx.fillStyle = ['#f7d978', '#fff6d8', '#e08d92'][i % 3]!;
        const px = Math.round(x + Math.cos(angle) * d), py = Math.round(y + 24 + Math.sin(angle) * d * 0.8);
        if (t < 0.7) { ctx.fillRect(px - 1, py, 3, 1); ctx.fillRect(px, py - 1, 1, 3); } else ctx.fillRect(px, py, 1, 1);
      }
    }
    ctx.globalAlpha = 1;
  }
}

const mirror = new Map<string, HTMLCanvasElement>();
function flipped(id: string, alt: boolean, img: HTMLCanvasElement): HTMLCanvasElement {
  const key = `${id}${alt}`;
  let c = mirror.get(key);
  if (!c) {
    c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d')!;
    g.translate(img.width, 0); g.scale(-1, 1); g.drawImage(img, 0, 0);
    mirror.set(key, c);
  }
  return c;
}
