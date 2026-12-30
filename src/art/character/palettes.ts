import { hex, mix, toHex, type Inks, type Rgb } from '../buffer.ts';

/**
 * Shade a single swatch into a three-step cloth ramp. Shadows lean toward plum
 * and lights toward straw, so every dye sits in the same warm afternoon light.
 */
export function ramp(base: string): { dark: string; mid: string; light: string } {
  const c = hex(base);
  const plum: Rgb = [48, 28, 58];
  const straw: Rgb = [255, 236, 176];
  return { dark: toHex(mix(c, plum, 0.36)), mid: base, light: toHex(mix(c, straw, 0.34)) };
}

/** Grid letters for a dyed garment: u = shadow, t = body, T = light. */
export function clothInks(base: string, prefix: [string, string, string] = ['u', 't', 'T']): Inks {
  const r = ramp(base);
  return { [prefix[0]]: r.dark, [prefix[1]]: r.mid, [prefix[2]]: r.light };
}

export interface Swatch {
  id: string;
  name: string;
  color: string;
}

export const SKIN_TONES: readonly (Swatch & { shade: string; light: string; flush: string })[] = [
  { id: 'porcelain', name: 'Porcelain', color: '#f8d9c0', shade: '#e2ae93', light: '#ffeddd', flush: '#ec9a8a' },
  { id: 'peach', name: 'Peach', color: '#f0c09a', shade: '#d3936f', light: '#fbd9ba', flush: '#e08470' },
  { id: 'honey', name: 'Honey', color: '#dda673', shade: '#b97c50', light: '#efc294', flush: '#cc6f55' },
  { id: 'olive', name: 'Olive', color: '#c2935f', shade: '#987043', light: '#d9b07d', flush: '#b06648' },
  { id: 'amber', name: 'Amber', color: '#ab7347', shade: '#845232', light: '#c68f60', flush: '#a5523d' },
  { id: 'umber', name: 'Umber', color: '#895636', shade: '#653b27', light: '#a4704b', flush: '#8c3f33' },
  { id: 'chestnut', name: 'Chestnut', color: '#68402b', shade: '#4a2b20', light: '#83563c', flush: '#74322c' },
  { id: 'espresso', name: 'Espresso', color: '#4c3027', shade: '#34201d', light: '#654538', flush: '#5e2a29' },
];

export const HAIR_COLORS: readonly Swatch[] = [
  { id: 'ink', name: 'Ink', color: '#2f2a35' },
  { id: 'walnut', name: 'Walnut', color: '#553627' },
  { id: 'chestnut', name: 'Chestnut', color: '#85492a' },
  { id: 'copper', name: 'Copper', color: '#bd5f2c' },
  { id: 'wheat', name: 'Wheat', color: '#dcab58' },
  { id: 'ash', name: 'Ash', color: '#8d8984' },
  { id: 'snow', name: 'Snow', color: '#dcd8d2' },
  { id: 'moss', name: 'Moss', color: '#5b8050' },
  { id: 'plum', name: 'Plum', color: '#7d4673' },
  { id: 'lake', name: 'Lake', color: '#3f7289' },
];

export const EYE_COLORS: readonly Swatch[] = [
  { id: 'dark', name: 'Dark brown', color: '#3a2423' },
  { id: 'brown', name: 'Brown', color: '#70432a' },
  { id: 'hazel', name: 'Hazel', color: '#7a6a2c' },
  { id: 'green', name: 'Green', color: '#37683f' },
  { id: 'blue', name: 'Blue', color: '#34618a' },
  { id: 'gray', name: 'Gray', color: '#5b6470' },
];

export const DYES: readonly Swatch[] = [
  { id: 'forest', name: 'Forest', color: '#3f7350' },
  { id: 'amber', name: 'Amber', color: '#d1902f' },
  { id: 'brick', name: 'Brick', color: '#ae4b3a' },
  { id: 'lake', name: 'Lake', color: '#40748f' },
  { id: 'plum', name: 'Plum', color: '#7b4b78' },
  { id: 'oat', name: 'Oat', color: '#dcc69a' },
  { id: 'bark', name: 'Bark', color: '#79543a' },
  { id: 'charcoal', name: 'Charcoal', color: '#4c4d57' },
  { id: 'rose', name: 'Rose', color: '#cf7f7f' },
  { id: 'cloud', name: 'Cloud', color: '#ebe5d6' },
];

export function swatch<T extends Swatch>(list: readonly T[], id: string): T {
  return list.find((s) => s.id === id) ?? list[0]!;
}
