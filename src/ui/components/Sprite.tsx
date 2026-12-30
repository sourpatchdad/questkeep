import { useEffect, useRef, useState } from 'react';
import type { PixelBuffer } from '../../art/buffer.ts';
import { ANIMATIONS, composeItemIcon, FEET, FRAME, type AnimationName, type Appearance, type Frame, type Loadout } from '../../art/character/compose.ts';
import { composePet, PET_H, PET_W } from '../../art/pets.ts';
import { DECOR_ART } from '../../art/world/decor.ts';
import { coin, keep } from '../../art/interface.ts';
import { cached, characterFrame } from '../sprites.ts';
import { onCelebrate } from '../events.ts';

/** Draw one cached sprite at a whole-number scale. */
export function Pixels({ id, paint, scale = 1, className }: { id: string; paint: () => PixelBuffer; scale?: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const src = cached(id, paint);
    const c = ref.current!;
    c.width = src.width;
    c.height = src.height;
    c.style.width = `${src.width * scale}px`;
    c.getContext('2d')!.drawImage(src, 0, 0);
  }, [id, scale]);
  return <canvas ref={ref} className={`pixels ${className ?? ''}`} aria-hidden="true" />;
}

export const Coin = ({ scale = 2 }: { scale?: number }) => <Pixels id="coin" paint={coin} scale={scale} className="coin" />;
export const Mark = ({ scale = 2 }: { scale?: number }) => <Pixels id="keep" paint={keep} scale={scale} />;

/** A shop picture for any catalog item, fitted to a box of `max` CSS pixels at a whole-number scale. */
export function ItemPicture({ id, max = 96 }: { id: string; max?: number }) {
  const paint = () => {
    if (id.startsWith('pet-')) { const p = composePet(id); const b = p.bounds()!; return p.crop(b.x, b.y, b.w, b.h); }
    if (id.startsWith('decor-')) return DECOR_ART[id]!();
    return composeItemIcon(id);
  };
  const src = cached(`icon:${id}`, paint);
  const scale = Math.max(1, Math.min(4, Math.floor(max / Math.max(src.width, src.height))));
  return <Pixels id={`icon:${id}`} paint={paint} scale={scale} />;
}

interface CharacterProps {
  look: Appearance;
  loadout?: Loadout;
  pet?: string | null;
  scale?: number;
  animation?: AnimationName;
  still?: boolean;
  /** Cheer along when a task is finished anywhere in the app. */
  reacts?: boolean;
  /** Show just the head, for small tiles. */
  portrait?: boolean;
}

/** The character on their own, outside the world scene. */
export function CharacterSprite({ look, loadout = {}, pet = null, scale = 3, animation = 'idle', still = false, reacts = false, portrait = false }: CharacterProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [cheer, setCheer] = useState(0);
  useEffect(() => (reacts ? onCelebrate(() => setCheer((n) => n + 1)) : undefined), [reacts]);
  const key = JSON.stringify([look, loadout, pet]);
  // Room for the tallest hat, a raised tool, and a jump.
  const w = portrait ? 24 : FRAME + (pet ? PET_W : 0), h = portrait ? 24 : FEET + 6;

  useEffect(() => {
    const ctx = ref.current!.getContext('2d')!;
    let timer = 0, alive = true;
    const draw = (f: Frame, alt: boolean) => {
      ctx.clearRect(0, 0, w, h);
      const img = characterFrame(look, loadout, f);
      if (portrait) { ctx.drawImage(img, -12, -16); return; }
      ctx.drawImage(img, 0, h - FEET - 1 - f.lift);
      if (pet) ctx.drawImage(cached(`${pet}${alt}`, () => composePet(pet, alt)), FRAME - 6, h - PET_H);
    };
    const play = (frames: readonly Frame[], i: number, once: boolean) => {
      if (!alive) return;
      const f = frames[i]!;
      draw(f, i % 5 === 1);
      if (frames.length === 1 && !once) return;
      timer = window.setTimeout(() => {
        if (i + 1 < frames.length) play(frames, i + 1, once);
        else play(once ? base : frames, 0, false);
      }, f.ms);
    };
    const base: readonly Frame[] = still || portrait ? ANIMATIONS.still : ANIMATIONS[animation];
    if (cheer) play(still ? ANIMATIONS.cheer : ANIMATIONS.celebrate, 0, true);
    else play(base, 0, false);
    return () => { alive = false; clearTimeout(timer); };
  }, [key, animation, still, cheer, portrait, w, h]);

  return <canvas ref={ref} className="pixels" width={w} height={h} style={{ width: w * scale, height: h * scale }} aria-hidden="true" />;
}
