import { PixelBuffer, drawGrid, hex } from '../buffer.ts';
import { FOLIAGE, foliage, paintTree } from './paint.ts';

const WOOD = { d: '#4d3226', m: '#7a523a', l: '#a5784f', L: '#c99d6d' };
const LEAF = { g: '#2f5c38', G: '#5f944b', H: '#93bb59' };

const grid = (w: number, h: number, inks: Record<string, string>, rows: string[]) => {
  const b = new PixelBuffer(w, h);
  drawGrid(b, { x: 1, y: h - 1 - rows.length, rows }, inks);
  return b.outline(0.64);
};

/** Garden pieces a person can buy and place. Each paints a sprite whose base sits on the ground. */
export const DECOR_ART: Record<string, () => PixelBuffer> = {
  'decor-planter': () => grid(26, 20, { ...WOOD, ...LEAF, p: '#e08d92', P: '#f7c3bd', y: '#e6b041', w: '#f5efe0', o: '#d1722f' }, [
    '....pP......wyw.........', '...pyyP..o..www..pP.....', '.G..pP..oyo..w..pyyP.G..', '.GG..g...o...g...pP..GG.', '..Gg.g.GHg.G.g.GG.g.Gg..', '.GHGggGHGgGHGggGHGgGHGg.', '..gGHGgGgHGgGHGgGHGgGg..',
    'LLLLLLLLLLLLLLLLLLLLLLLL', 'lllmlllllllmllllllmlllld', 'mllllllmlllllllmlllllmmd', 'dddddddddddddddddddddddd', 'lmllllllmlllllllmlllllld', 'mllllmllllllmlllllllmmmd', '.dd..................dd.',
  ]),
  'decor-lantern-post': () => grid(17, 44, { k: '#37313a', K: '#5f5863', o: '#f4b13d', O: '#fff0b0', y: '#e3973a', d: '#4d3226' }, [
    '......kkk......', '.....KKKkk.....', '....KKKKkkk....', '...KKKKKkkkk...', '....yOOOoyk....', '....KOOOook....', '....KOOOook....', '....KOOOook....', '....KOOoook....', '....yOooyyk....', '...KKKKKkkkk...', '.....KKkk......', '......Kk.......',
    ...Array.from({ length: 11 }, () => '......Kk.......'), '.....KKkk......', ...Array.from({ length: 12 }, () => '......Kk.......'), '.....KKkk......', '....KKKkkk.....', '...KKKKkkkk....',
  ]),
  'decor-bench': () => grid(38, 22, WOOD, [
    '.ll................................m', '.lLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLm.', '.llllmlllllllllmllllllllllmllllllmm.', '.ldddddddddddddddddddddddddddddddmm.', '.lm..............................md.', '.lLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLm.', '.lllllllmllllllllllllmlllllllllllmm.', '.ldddddddddddddddddddddddddddddddmd.', '.lm..............................md.',
    'LLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLL', 'LlllllllmlllllllllllllllmllllllllllL', 'mmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmm', 'dddddddddddddddddddddddddddddddddddd', '.lmd............................lmd.', '.lmd............................lmd.', '.lmd............................lmd.', '.lmd............................lmd.',
  ]),
  'decor-book-stall': () => grid(26, 30, { ...WOOD, r: '#ae4b3a', R: '#d06a50', b: '#40748f', B: '#6aa8bd', a: '#d1902f', A: '#f0bd58', v: '#7b4b78', c: '#ebe5d6', k: '#36231f' }, [
    '......RRrrcc............', '.....bBBBBBBbbc.........', '.LLLLLLLLLLLLLLLLLLLLLL.', 'Llllllllllllllllllllllld', 'mddddddddddddddddddddddd', 'lkrRkbkkvvkaAkrRkbBkkkmd', 'lkrRbBkkvvkaAkrRkbBkaamd', 'lkrRbBvkvvkaAkrRkbBkaAmd', 'lkrRbBvkvvcaAkrRcbBkaAmd', 'lkrRbBvkvvcaAkrRcbBkaAmd', 'LLLLLLLLLLLLLLLLLLLLLLLd', 'mddddddddddddddddddddddd',
    'lkaAkkkvvkrRbBkkkcckvvmd', 'lkaAkrkvvkrRbBkaacckvvmd', 'lkaAkrRvvkrRbBkaacckvvmd', 'lkaAkrRvvkrRbBkaacckvvmd', 'LLLLLLLLLLLLLLLLLLLLLLLd', 'mddddddddddddddddddddddd', 'lkbBbBkkkkkkkkaAAAAakkmd', 'lkbBbBkrrRRRkkbBBBBbkkmd', 'lkbBbBkccccckrRRRRRrkkmd', 'LLLLLLLLLLLLLLLLLLLLLLLd', 'dddddddddddddddddddddddd', 'lm....................md', 'lm....................md',
  ]),
  'decor-apple-tree': () => paintTree({ w: 58, h: 66, seed: 12, ramp: FOLIAGE.apple, fruit: '#c1442e', trunk: { x: 29, top: 36, half: 3 }, blobs: [[17, 28, 13], [41, 28, 13], [29, 17, 15], [29, 31, 14]] }),
  'decor-beehive': () => grid(22, 26, { ...WOOD, y: '#c98f36', Y: '#e8b959', h: '#f8dc93', k: '#3a261f', n: '#97642a' }, [
    '.......hYyn.........', '.....hhYYYyyn.......', '....nnnnnnnnnn......', '...hhhYYYYYYyyn.....', '..hhhYYYYYYYYyyn....', '..nnnnnnnnnnnnnn....', '.hhhYYYYYYYYYYyyn...', '.hhYYYYYYYYYYYyyn...', '.nnnnnnnnnnnnnnnn...', 'hhhYYYYkkkYYYYYyyn..', 'hhYYYYkkkkkYYYYyyn..', 'nnnnnnkkkkknnnnnnn..', 'LLLLLLLLLLLLLLLLLLL.', 'lllllllllllllllllmd.', 'ddddddddddddddddddd.', '.lm.............md..', '.lm.............md..', '.lm.............md..', '.lm.............md..',
  ]),
  'decor-birdbath': () => grid(26, 25, { d: '#5d5d66', m: '#8a8a88', l: '#b5b2a5', L: '#d9d4c2', w: '#4f97ab', W: '#a5dadb', b: '#40748f', B: '#6aa8bd', o: '#e3973a', c: '#f5e3bb' }, [
    '..............BBb.......', '............oBBBBb......', '..............cBBbb.....', '..............ccBbbb....', '.LLLLLLLLLLLLLLLLLLLLLl.', 'LlWWwwwwwwwWWwwwwwwwwwlm', 'LLwwwwWWwwwwwwwwwWWwwwmm', '.LLLLLllllllllllllllmmm.', '..lllllllllllllllmmmmm..', '....dddllllllmmmdddd....', '........LLlmmd..........', '.........Llmd...........', '.........Llmd...........', '.........Llmd...........', '.........Llmd...........', '........LLlmmd..........', '......LLLllmmmdd........', '.....LLLllllmmmddd......',
  ]),
  'decor-flower-arch': () => {
    const b = new PixelBuffer(50, 56);
    for (const x of [6, 41]) { b.rect(x, 18, 3, 36, hex(WOOD.l)); b.rect(x + 2, 18, 1, 36, hex(WOOD.d)); }
    b.outline(0.6);
    const v = new PixelBuffer(50, 56);
    foliage(v, [[8, 42, 5], [7, 32, 6], [8, 21, 6], [14, 12, 6], [22, 8, 6], [29, 8, 6], [36, 12, 6], [42, 21, 6], [42, 32, 6], [43, 44, 4]], FOLIAGE.bush, 91);
    [[7, 24], [11, 13], [19, 6], [27, 9], [34, 7], [39, 15], [43, 26], [6, 35], [42, 37], [23, 11], [8, 44]].forEach(([x, y], i) => {
      const [p, q] = i % 3 === 0 ? ['#f5efe0', '#e6b041'] : i % 3 === 1 ? ['#e08d92', '#f7c3bd'] : ['#cf6f7c', '#f0a7a5'];
      b.set(0, 0, hex('#000000'), 0);
      v.rect(x! - 1, y!, 3, 1, hex(p!)); v.rect(x!, y! - 1, 1, 3, hex(p!)); v.set(x!, y!, hex(q!));
    });
    b.blit(v.outline(0.6), 0, 0);
    return b;
  },
};
