import { PixelBuffer, drawGrid, type Grid, type Inks } from './buffer.ts';

/** Pets are drawn on a 20 by 18 grid, feet on the bottom row. Two poses each. */
export const PET_W = 24;
export const PET_H = 24;

interface PetArt {
  inks: Inks;
  rest: Grid;
  /** Same animal a moment later: tail, wing, or ear moved. */
  alt: Grid;
  /** Height of the hop while following, in pixels. */
  hop: number;
}

const dogRest = [
  '....................',
  '..bb........bb......',
  '.bBBbwwwwwwbbBb.....',
  '.bBBbWWWwwwbBBb.....',
  '.bBBbWWwwwwbBBb.....',
  '.bBbkWWwwwwkbBb.....',
  '..bbkwwkkwwkbb......',
  '...wwwwkkwwww.......',
  '...vwwwppwwwv.......',
  '....rrrrrrrr......bb',
  '...bWwwYYwwBb....bBw',
  '..bBWWwwwwwBBb...bBw',
  '..bBWWwwwwwBBBb.bBb.',
  '..bBWWwwwwwBBBBbBb..',
  '..bBwWwwwwvBBBBBb...',
  '..wwwwbbbwwwbBBb....',
  '..WwwwbbbWwwwbb.....',
];
const catRest = [
  '....................',
  '...t........t.......',
  '..tTt......tTt......',
  '..tpTttttttTpt......',
  '..tTTuTTuTTuTtu.....',
  '..tTTTTTTTTTTtu.....',
  '..tTgkTTTTgkTtu.....',
  '..tTgkTppTgkTtu.....',
  '..uTTWWWWWWTTuu.....',
  '...uuWWWWWWuu.......',
  '...tTTWWWWTTt.....tt',
  '..tTTTWWWWTTTu...tTt',
  '..tTuTTWWTTuTtu..tTu',
  '..tTTTTTTTTTTtu.tTu.',
  '..tTuTTTTTTuTttuTtu.',
  '..tWWTTuuTWWttttuu..',
  '..WWWuuuuWWWuuuu....',
];
const rabbitRest = [
  '....WW....WW........',
  '...WpWw..WpWw.......',
  '...WpWw..WpWw.......',
  '...WpWw..WpWw.......',
  '...WpWw..WpWw.......',
  '...WWWwwwWWWw.......',
  '..WWWWWWWWWWww......',
  '..WWWWWWWWWWwwv.....',
  '..WkkWWWWkkWwwv.....',
  '..WkkWppWkkWwwv.....',
  '..WWpWWWWpWWwv......',
  '...wWWWWWWWwvv......',
  '..wWWWWWWWWWwwv.....',
  '..WWWWWWWWWWwwwvWW..',
  '..WWWWWWWWWWwwwWWWw.',
  '..wWWwWWwWWwwwvwWw..',
  '..WWWwvvWWWwvvv.....',
];
const birdRest = [
  '....................',
  '....................',
  '....................',
  '....................',
  '.....tTTTt..........',
  '....tTTTTTt.........',
  '...tTTTTTTtu........',
  '...tTkTTTTtu........',
  '.yyYtTTTTttu........',
  '..yywWTTtttuu.......',
  '...WWWWtBBBttu......',
  '...WWWWBBbBBBtu.....',
  '...WWWWBbBBbBBtuu...',
  '...wWWWWBBbBBbttuuu.',
  '....wWWWWBBBBu..uuu.',
  '......wwwww.........',
  '......o..o..........',
];
const foxRest = [
  '....................',
  '..k..........k......',
  '..tk........kt......',
  '..tTk......kTt......',
  '..tTTttttttTTt......',
  '..tTTTTTTTTTTu......',
  '..TTkTTTTTTkTu......',
  '..WWkTTTTTTkWw......',
  '...WWWTTTTWWw.......',
  '....WWWkkWWw......tt',
  '.....wWWWWw......tTT',
  '....tTWWWWTt....tTTT',
  '...tTTWWWWTTu...tTTt',
  '...tTTWWWWTTu..tTTTt',
  '...tTTTWWTTTuuutTTWW',
  '...kkTTuuTkkuttTWWW.',
  '...kkkuuukkkuuuWWw..',
];

const patch = (rows: string[], edits: Record<number, string>) => rows.map((r, i) => edits[i] ?? r);
const g = (rows: string[]): Grid => ({ x: 2, y: PET_H - 1 - rows.length, rows });

export const PET_ART: Record<string, PetArt> = {
  'pet-dog': {
    hop: 2,
    inks: { b: '#7a4a2c', B: '#a9683a', w: '#e9dcc3', W: '#fbf3e2', v: '#cdb795', k: '#2f1f22', p: '#d77f7b', r: '#3f7350', Y: '#e6b041' },
    rest: g(dogRest),
    alt: g(patch(dogRest, {
      8: '...vwwwppwwwv....bw.', 9: '....rrrrrrrr....bBww', 10: '...bWwwYYwwBb...bBb.', 11: '..bBWWwwwwwBBb.bBb..', 12: '..bBWWwwwwwBBBbbBb..', 13: '..bBWWwwwwwBBBBBBb..',
    })),
  },
  'pet-cat': {
    hop: 2,
    inks: { t: '#77716f', T: '#a19a95', u: '#544d50', W: '#f1ebe0', p: '#d98c8a', g: '#d7b13d', k: '#2b2126' },
    rest: g(catRest),
    alt: g(patch(catRest, {
      9: '...uuWWWWWWuu...tt..', 10: '...tTTWWWWTTt...tTt.', 11: '..tTTTWWWWTTTu...tTt', 12: '..tTuTTWWTTuTtu..tTt',
    })),
  },
  'pet-rabbit': {
    hop: 4,
    inks: { W: '#f3e8d6', w: '#d9c5a7', v: '#b39a7d', p: '#e0a09a', k: '#33222a' },
    rest: g(rabbitRest),
    alt: g(patch(rabbitRest, {
      0: '....WW..............', 1: '...WpWw.............', 2: '...WpWw...WWWWw.....', 3: '...WpWw..WWppWWw....', 4: '...WpWw..WpWwwww....',
    })),
  },
  'pet-bird': {
    hop: 5,
    inks: { t: '#3b7590', T: '#6aa8bd', u: '#285469', B: '#2f6079', b: '#4d8ea8', W: '#f5e3bb', w: '#e0b06a', y: '#d1822c', Y: '#f0b045', k: '#1f1a24', o: '#c5722c' },
    rest: g(birdRest),
    alt: g(patch(birdRest, {
      7: '...tTkTTTTtu...BB...', 8: '.yyYtTTTTttu.BBBbB..', 9: '..yywWTTttBBBBbBBb..', 10: '...WWWWtBBBbBBbBB...', 11: '...WWWWBBbBBBBtu....', 12: '...WWWWWBBBBtttuu...', 13: '...wWWWWWWWtttttuuu.', 14: '....wWWWWWwtu...uuu.',
    })),
  },
  'pet-fox': {
    hop: 3,
    inks: { t: '#b9582a', T: '#e0843d', u: '#8a3c22', W: '#fbf0de', w: '#dcc4a3', k: '#33211f' },
    rest: g(foxRest),
    alt: g(patch(foxRest, {
      7: '..WWkTTTTTTkWw....tt', 8: '...WWWTTTTWWw....tTT', 9: '....WWWkkWWw.....tTT', 10: '.....wWWWWw.....tTTT', 11: '....tTWWWWTt....tTTt', 12: '...tTTWWWWTTu..tTTTt',
    })),
  },
};

export function composePet(id: string, alt = false): PixelBuffer {
  const art = PET_ART[id];
  if (!art) throw new Error(`No art for pet "${id}"`);
  const b = new PixelBuffer(PET_W, PET_H);
  drawGrid(b, alt ? art.alt : art.rest, art.inks);
  return b.outline();
}

export const petHop = (id: string): number => PET_ART[id]?.hop ?? 2;
