import { PixelBuffer, drawGrid, hex, type Grid, type Inks } from '../buffer.ts';
import { ARMS, HEAD, LEG_LIFT, NECK, type ArmPose, type LegPose } from './base.ts';
import { EYES, EYES_CLOSED, EYES_HAPPY, FACE_DETAILS, MOUTHS, MOUTH_OPEN } from './face.ts';
import { HAIR_STYLES } from './hair.ts';
import { ITEM_ART } from './itemArt.ts';
import { DYES, EYE_COLORS, HAIR_COLORS, SKIN_TONES, clothInks, ramp, swatch } from './palettes.ts';
import { ACCESSORIES, BOTTOMS, SHOES, TOPS, type Sleeve, type StarterPiece, type WearArt } from './wear.ts';

export type Build = 'slim' | 'broad' | 'round';

export interface Appearance {
  build: Build;
  skin: string;
  eyes: string;
  eyeColor: string;
  mouth: string;
  detail: string;
  hair: string;
  hairColor: string;
  top: string;
  topDye: string;
  bottom: string;
  bottomDye: string;
  shoes: string;
  shoeDye: string;
  accessory: string;
  accessoryDye: string;
}

/** Item ids by slot. Missing or null means the starter piece shows instead. */
export type Loadout = Partial<Record<'head' | 'outfit' | 'cloak' | 'face' | 'neck' | 'waist' | 'back' | 'mainHand' | 'offHand', string | null>>;

/** The figure is drawn on a 32 by 32 grid inside a 48 by 48 frame, which leaves room for tall hats and raised tools. */
export const FRAME = 48;
export const ORIGIN = { x: 8, y: 15 };
/** Row of the frame the feet stand on. */
export const FEET = ORIGIN.y + 31;

/** The head sits one row above its drawn position so collars and scarves stay visible. */
const HEAD_LIFT = -1;

export type Expression = 'open' | 'blink' | 'happy';

export interface Pose {
  legs: LegPose;
  /** Downward shift of the torso, arms, and head. */
  body: number;
  left: ArmPose;
  right: ArmPose;
  face: Expression;
  /** Height above the ground. */
  lift: number;
}

const rest: Pose = { legs: 'stand', body: 0, left: 'down', right: 'down', face: 'open', lift: 0 };

export interface Frame extends Pose { ms: number }

export const ANIMATIONS = {
  still: [{ ...rest, ms: 1000 }],
  idle: [
    { ...rest, ms: 900 }, { ...rest, body: 1, ms: 700 }, { ...rest, ms: 900 }, { ...rest, body: 1, ms: 700 },
    { ...rest, ms: 500 }, { ...rest, face: 'blink', ms: 130 }, { ...rest, ms: 300 }, { ...rest, body: 1, ms: 700 },
  ],
  walk: [
    { ...rest, legs: 'stepLeft', left: 'fore', right: 'aft', ms: 130 }, { ...rest, body: 1, ms: 110 },
    { ...rest, legs: 'stepRight', left: 'aft', right: 'fore', ms: 130 }, { ...rest, body: 1, ms: 110 },
  ],
  celebrate: [
    { ...rest, body: 1, face: 'happy', ms: 90 },
    { ...rest, left: 'up', right: 'up', face: 'happy', lift: 4, ms: 80 },
    { ...rest, left: 'up', right: 'up', face: 'happy', lift: 7, ms: 130 },
    { ...rest, left: 'up', right: 'up', face: 'happy', lift: 4, ms: 80 },
    { ...rest, body: 1, left: 'up', right: 'up', face: 'happy', ms: 110 },
    { ...rest, left: 'up', right: 'up', face: 'happy', lift: 3, ms: 90 },
    { ...rest, left: 'up', right: 'up', face: 'happy', lift: 4, ms: 110 },
    { ...rest, body: 1, left: 'up', right: 'up', face: 'happy', ms: 110 },
    { ...rest, left: 'up', right: 'up', face: 'happy', ms: 520 },
  ],
  /** Reduced motion: one held cheer, no bouncing. */
  cheer: [{ ...rest, left: 'up', right: 'up', face: 'happy', ms: 1400 }],
} satisfies Record<string, readonly Frame[]>;

export type AnimationName = keyof typeof ANIMATIONS;

const byId = <T extends { id: string }>(list: readonly T[], id: string): T => list.find((x) => x.id === id) ?? list[0]!;
const dye = (id: string) => swatch(DYES, id).color;
const piece = (list: readonly StarterPiece[], id: string, dyeId: string): WearArt => byId(list, id).art(dye(dyeId));

/** Push the two halves of a layer apart so clothing fits wider builds. */
function widen(src: PixelBuffer, build: Build): PixelBuffer {
  if (build === 'slim') return src;
  const [from, to] = build === 'broad' ? [17, 25] : [20, 28];
  const out = new PixelBuffer(FRAME, FRAME);
  const mid = ORIGIN.x + 16;
  for (let y = 0; y < FRAME; y++) {
    const row = y - ORIGIN.y;
    const push = row >= from && row <= to ? 1 : 0;
    for (let x = 0; x < FRAME; x++) {
      const sx = push === 0 ? x : x < mid ? Math.min(x + push, mid - 1) : Math.max(x - push, mid);
      const a = src.alpha(sx, y);
      if (a) out.set(x, y, src.get(sx, y), a);
    }
  }
  return out;
}

export function composeCharacter(look: Appearance, loadout: Loadout = {}, pose: Pose = rest): PixelBuffer {
  const out = new PixelBuffer(FRAME, FRAME);
  const art = (slot: keyof Loadout): WearArt | undefined => (loadout[slot] ? ITEM_ART[loadout[slot]!] : undefined);

  const skin = swatch(SKIN_TONES, look.skin);
  const skinInks: Inks = { s: skin.color, d: skin.shade, l: skin.light, f: skin.flush };
  const hairInks = clothInks(swatch(HAIR_COLORS, look.hairColor).color, ['a', 'b', 'c']);
  const accent = clothInks(dye(look.accessoryDye), ['q', 'r', 'R']);
  const accessory = piece(ACCESSORIES, look.accessory, look.accessoryDye);
  const outfit = art('outfit');
  const top = outfit?.torso ?? piece(TOPS, look.top, look.topDye).torso!;
  const bottoms = outfit ?? piece(BOTTOMS, look.bottom, look.bottomDye);
  const shoes = (outfit?.shoes ?? piece(SHOES, look.shoes, look.shoeDye).shoes)!;
  const hat = art('head')?.hat;
  const cloak = art('cloak')?.cloak;
  const pack = art('back')?.pack;
  const hair = byId(HAIR_STYLES, look.hair);
  const dy = pose.body;
  const up = dy + HEAD_LIFT;

  /** Paint one layer on its own buffer, outline it, and stack it on the figure. */
  const layer = (paint: (b: PixelBuffer, put: (g: Grid, inks: Inks) => void) => void, opts: { shift?: number; fit?: boolean; line?: number } = {}) => {
    const b = new PixelBuffer(FRAME, FRAME);
    paint(b, (g, inks) => drawGrid(b, g, inks, ORIGIN.x, ORIGIN.y));
    const fitted = opts.fit ? widen(b, look.build) : b;
    if (opts.line !== 0) fitted.outline(opts.line);
    out.blit(fitted, 0, opts.shift ?? dy);
  };

  if (cloak) layer((_, put) => put(cloak.back, cloak.inks), { fit: true });
  if (pack?.behind.rows.length) layer((_, put) => put(pack.behind, pack.inks), { fit: true });
  if (hair.back) {
    layer((b, put) => {
      put(hair.back!, { ...hairInks, ...accent });
      if (hat?.hairCut) clearAbove(b, hat.hairCut);
    }, { shift: up });
  }

  // Legs and shoes stay planted while the body breathes.
  const legs = bottoms.legs ?? { color: dye(look.bottomDye), length: 'full' as const };
  const cloth = clothInks(legs.color);
  const shoe = clothInks(shoes.color);
  const lifts = LEG_LIFT[pose.legs];
  layer((_, put) => {
    put({ x: 11, y: 24, rows: ['tTtttttttu', 'tTtttttttu'] }, cloth);
    ([[12, 11, lifts[0]], [17, 17, lifts[1]]] as const).forEach(([lx, sx, lift]) => {
      const short = legs.length === 'short';
      put({ x: lx, y: 26 + lift, rows: ['Ttu', short ? 'lsd' : 'Ttu', short ? 'ssd' : 'Ttu'] }, { ...cloth, ...skinInks, ...clothInks(legs.color) });
      if (shoes.height === 'boot') put({ x: sx, y: 28 + lift, rows: ['.Ttu', 'TTtu', 'tttu'].map((r) => (sx === 17 ? flipRow(r) : r)) }, shoe);
      else put({ x: sx, y: 29 + lift, rows: ['TTtu', 'uuuu'].map((r) => (sx === 17 ? flipRow(r) : r)) }, shoe);
    });
  }, { shift: 0, fit: look.build === 'round' });

  layer((_, put) => put(NECK, skinInks), { line: 0 });
  if (bottoms.skirt) layer((_, put) => put(bottoms.skirt!.grid, bottoms.skirt!.inks), { fit: true });
  layer((_, put) => {
    if (top.sleeve.length !== 'long') put({ x: 12, y: 19, rows: ['dssssssd', '.ssssss.'] }, skinInks);
    put(top.grid, top.inks);
  }, { fit: true });
  const waist = art('waist')?.waist ?? (outfit ? undefined : accessory.waist);
  if (waist) layer((_, put) => put(waist.grid, waist.inks), { fit: true });
  if (pack) layer((_, put) => put(pack.front, pack.inks), { fit: true });
  if (cloak) layer((_, put) => put(cloak.front, cloak.inks), { fit: true });

  // Arms take their color from the sleeve, so every garment works in every pose.
  const main = art('mainHand')?.held;
  const off = art('offHand')?.held;
  const pose4 = (p: ArmPose, holding: boolean): ArmPose => (holding && p !== 'up' ? 'hold' : p);
  const reach = look.build === 'slim' ? 0 : 1;
  const leftArm = ARMS[pose4(pose.left, !!main)];
  const rightArm = ARMS[pose4(pose.right, !!off)];
  const behindHead = pose.left === 'up';
  const arms = () => {
    layer((b) => drawGrid(b, leftArm.grid, armInks(top.sleeve, skinInks, false), ORIGIN.x - reach, ORIGIN.y));
    layer((b) => {
      const g = rightArm.grid;
      const w = g.rows[0]!.length;
      drawGrid(b, { x: 32 - g.x - w, y: g.y, rows: g.rows.map(flipRow) }, armInks(top.sleeve, skinInks, true), ORIGIN.x + reach, ORIGIN.y);
    });
  };
  if (behindHead) arms();

  if (!behindHead) arms();
  const neck = art('neck')?.neck ?? accessory.neck;
  if (neck) layer((_, put) => put(neck.grid, neck.inks));

  // Head, face, hair.
  layer((_, put) => put(HEAD, skinInks), { shift: up });
  layer((_, put) => {
    const iris = swatch(EYE_COLORS, look.eyeColor).color;
    const faceInks: Inks = { i: iris, k: '#2b1c22', w: '#fdf6e9', f: skin.flush, d: skin.shade, m: ramp(skin.shade).dark, b: hairInks['b']! };
    byId(FACE_DETAILS, look.detail).grids.forEach((g) => put(g, faceInks));
    if (pose.face === 'happy') {
      EYES_HAPPY.forEach((g) => put(g, faceInks));
      put(MOUTH_OPEN, faceInks);
    } else {
      (pose.face === 'blink' ? EYES_CLOSED : byId(EYES, look.eyes).grids).forEach((g) => put(g, faceInks));
      byId(MOUTHS, look.mouth).grids.forEach((g) => put(g, faceInks));
    }
  }, { line: 0, shift: up });
  if (hair.front) {
    layer((b, put) => {
      put(hair.front!, { ...hairInks, ...accent });
      if (hat?.hairCut) clearAbove(b, hat.hairCut);
    }, { line: 0.55, shift: up });
  }
  const glasses = art('face')?.face ?? (hat && look.accessory === 'headband' ? undefined : accessory.face);
  if (glasses) layer((_, put) => put(glasses.grid, glasses.inks), { line: 0, shift: up });
  if (hat) layer((_, put) => put(hat.grid, hat.inks), { shift: up });

  // Held items sit in front, with the hand redrawn over the grip.
  const hold = (held: NonNullable<WearArt['held']>, arm: (typeof ARMS)[ArmPose], mirror: boolean) => {
    const hx = mirror ? 31 - arm.hand[0] + reach : arm.hand[0] - reach;
    layer((b) => drawGrid(b, held.grid, held.inks, ORIGIN.x + hx, ORIGIN.y + arm.hand[1]));
    layer((b) => {
      const c = hex(mirror ? skin.shade : skin.color);
      b.rect(ORIGIN.x + hx - (mirror ? 1 : 0), ORIGIN.y + arm.hand[1], 2, 2, c);
    }, { line: 0 });
  };
  if (off) hold(off, rightArm, true);
  if (main) hold(main, leftArm, false);
  return out;
}

const flipRow = (r: string) => [...r].reverse().join('');

function clearAbove(b: PixelBuffer, row: number): void {
  for (let y = 0; y < ORIGIN.y + row; y++) for (let x = 0; x < b.w; x++) b.data[(y * b.w + x) * 4 + 3] = 0;
}

function armInks(sleeve: Sleeve, skin: Inks, shaded: boolean): Inks {
  const c = ramp(sleeve.color);
  const upper = sleeve.length !== 'none';
  const fore = sleeve.length === 'long';
  const cuff = sleeve.cuff ? ramp(sleeve.cuff) : null;
  return {
    S: upper ? (shaded ? c.dark : c.light) : skin['l']!,
    s: upper ? c.mid : skin['s']!,
    A: fore ? (shaded ? c.dark : c.light) : skin[shaded ? 'd' : 's']!,
    a: fore ? c.mid : skin['s']!,
    C: fore ? (cuff ?? c).mid : skin['s']!,
    h: skin[shaded ? 'd' : 's']!,
  };
}

/** Render one item by itself, cropped tight, for shop cards and lists. */
export function composeItemIcon(id: string): PixelBuffer {
  const art = ITEM_ART[id];
  if (!art) throw new Error(`No art for item "${id}"`);
  const b = new PixelBuffer(64, 64);
  const at = (g: Grid, inks: Inks) => {
    const l = new PixelBuffer(64, 64);
    drawGrid(l, g, inks, 16, 20);
    b.blit(l.outline(), 0, 0);
  };
  if (art.cloak) { at(art.cloak.back, art.cloak.inks); at(art.cloak.front, art.cloak.inks); }
  if (art.pack) {
    if (art.pack.behind.rows.length) at(art.pack.behind, art.pack.inks);
    at(art.pack.front, art.pack.inks);
  }
  if (art.torso) {
    const c = ramp(art.torso.sleeve.color);
    const cuff = art.torso.sleeve.cuff ? ramp(art.torso.sleeve.cuff).mid : c.mid;
    const isLong = art.torso.sleeve.length === 'long';
    const sleeve = isLong ? ['..s', '.Ss', '.Ss', 'Ss.', 'Ss.', 'CC.'] : ['..s', '.Ss', 'SSs'];
    if (art.legs && !art.skirt) at({ x: 11, y: 25, rows: ['tTttuuttuu', 'Ttuu..ttuu', 'Ttu....tuu', 'Ttu....tuu'] }, clothInks(art.legs.color));
    if (art.skirt) at(art.skirt.grid, art.skirt.inks);
    at({ x: 8, y: 19, rows: sleeve }, { S: c.light, s: c.mid, C: cuff });
    at({ x: 21, y: 19, rows: sleeve.map(flipRow) }, { S: c.dark, s: c.mid, C: cuff });
    at(art.torso.grid, art.torso.inks);
  }
  for (const part of [art.hat, art.face, art.neck, art.waist, art.held]) if (part) at(part.grid, part.inks);
  const box = b.bounds()!;
  return b.crop(box.x, box.y, box.w, box.h);
}
