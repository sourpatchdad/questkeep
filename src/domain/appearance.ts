import type { Appearance } from '../art/character/compose.ts';
import { EYES, FACE_DETAILS, MOUTHS } from '../art/character/face.ts';
import { HAIR_STYLES } from '../art/character/hair.ts';
import { DYES, EYE_COLORS, HAIR_COLORS, SKIN_TONES } from '../art/character/palettes.ts';
import { ACCESSORIES, BOTTOMS, SHOES, TOPS } from '../art/character/wear.ts';

type Named = readonly { id: string; name: string }[];
export const BUILDS = [{ id: 'slim', name: 'Narrow' }, { id: 'broad', name: 'Broad' }, { id: 'round', name: 'Round' }] as const;
/** Every part of a character, in the order the form shows them. */
export const PARTS: readonly [part: keyof Appearance, name: string, options: Named][] = [
  ['build', 'Build', BUILDS], ['skin', 'Skin', SKIN_TONES], ['eyes', 'Eyes', EYES], ['eyeColor', 'Eye color', EYE_COLORS], ['mouth', 'Mouth', MOUTHS], ['detail', 'Details', FACE_DETAILS],
  ['hair', 'Hair', HAIR_STYLES], ['hairColor', 'Hair color', HAIR_COLORS], ['top', 'Top', TOPS], ['topDye', 'Top color', DYES], ['bottom', 'Bottoms', BOTTOMS], ['bottomDye', 'Bottoms color', DYES],
  ['shoes', 'Footwear', SHOES], ['shoeDye', 'Footwear color', DYES], ['accessory', 'Accessory', ACCESSORIES], ['accessoryDye', 'Accessory color', DYES],
];

/** Every choice a character can be made of. */
export const OPTIONS = Object.fromEntries(PARTS.map(([part, , list]) => [part, new Set(list.map((x) => x.id))])) as unknown as Record<keyof Appearance, ReadonlySet<string>>;

/** True when every choice is one this version can draw. */
export const knownAppearance = (a: unknown): a is Appearance =>
  !!a && typeof a === 'object' && Object.entries(OPTIONS).every(([k, allowed]) => allowed.has((a as Record<string, string>)[k]!));
