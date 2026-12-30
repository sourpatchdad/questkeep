import type { Appearance } from '../art/character/compose.ts';
import { EYES, FACE_DETAILS, MOUTHS } from '../art/character/face.ts';
import { HAIR_STYLES } from '../art/character/hair.ts';
import { DYES, EYE_COLORS, HAIR_COLORS, SKIN_TONES } from '../art/character/palettes.ts';
import { ACCESSORIES, BOTTOMS, SHOES, TOPS } from '../art/character/wear.ts';

const ids = (list: readonly { id: string }[]) => new Set(list.map((x) => x.id));
const dyes = ids(DYES);
/** Every choice a character can be made of. */
export const OPTIONS: Record<keyof Appearance, ReadonlySet<string>> = {
  build: new Set(['slim', 'broad', 'round']), skin: ids(SKIN_TONES), eyes: ids(EYES), eyeColor: ids(EYE_COLORS), mouth: ids(MOUTHS), detail: ids(FACE_DETAILS),
  hair: ids(HAIR_STYLES), hairColor: ids(HAIR_COLORS), top: ids(TOPS), topDye: dyes, bottom: ids(BOTTOMS), bottomDye: dyes, shoes: ids(SHOES), shoeDye: dyes, accessory: ids(ACCESSORIES), accessoryDye: dyes,
};

/** True when every choice is one this version can draw. */
export const knownAppearance = (a: unknown): a is Appearance =>
  !!a && typeof a === 'object' && Object.entries(OPTIONS).every(([k, allowed]) => allowed.has((a as Record<string, string>)[k]!));
