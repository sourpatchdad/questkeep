import type { PixelBuffer } from '../art/buffer.ts';
import { composeCharacter, type Appearance, type Frame, type Loadout } from '../art/character/compose.ts';
import type { Equipped } from '../services/shop.ts';

export function toCanvas(buf: PixelBuffer): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = buf.w;
  c.height = buf.h;
  c.getContext('2d')!.putImageData(new ImageData(buf.data, buf.w, buf.h), 0, 0);
  return c;
}

const made = new Map<string, HTMLCanvasElement>();
/** Paint once, then reuse. Oldest entries leave first when the cache is full. */
export function cached(key: string, paint: () => PixelBuffer): HTMLCanvasElement {
  let c = made.get(key);
  if (!c) {
    c = toCanvas(paint());
    made.set(key, c);
    if (made.size > 600) made.delete(made.keys().next().value!);
  }
  return c;
}

export const wornOnly = ({ pet: _pet, petWear: _petWear, ...rest }: Equipped): Loadout => rest;

export function characterFrame(look: Appearance, loadout: Loadout, frame: Omit<Frame, 'ms'>): HTMLCanvasElement {
  const { legs, body, left, right, face } = frame;
  return cached(`c${JSON.stringify([look, loadout, legs, body, left, right, face])}`, () => composeCharacter(look, loadout, { ...frame, lift: 0 }));
}
