import type { Grid, Inks } from '../buffer.ts';
import { clothInks, ramp } from './palettes.ts';

export interface Sleeve {
  color: string;
  length: 'none' | 'short' | 'long';
  cuff?: string;
}

/** Art for anything worn or held. Each field paints one layer of the figure. */
export interface WearArt {
  /** Hats. Front hair above row `hairCut` is hidden so nothing pokes through. */
  hat?: { grid: Grid; inks: Inks; hairCut: number };
  torso?: { grid: Grid; inks: Inks; sleeve: Sleeve };
  legs?: { color: string; length: 'full' | 'short' };
  /** Skirts and long hems. Painted over the legs and under the torso. */
  skirt?: { grid: Grid; inks: Inks };
  shoes?: { color: string; height: 'boot' | 'shoe' };
  cloak?: { back: Grid; front: Grid; inks: Inks };
  pack?: { behind: Grid; front: Grid; inks: Inks };
  face?: { grid: Grid; inks: Inks };
  neck?: { grid: Grid; inks: Inks };
  waist?: { grid: Grid; inks: Inks };
  /** Held items. Grid coordinates are relative to the gripping hand. */
  held?: { grid: Grid; inks: Inks };
}

const LINEN = clothInks('#ebe5d6', ['v', 'w', 'W']);

export interface StarterPiece {
  id: string;
  name: string;
  art: (dye: string) => WearArt;
}

const long = (color: string): Sleeve => ({ color, length: 'long' });

export const TOPS: readonly StarterPiece[] = [
  {
    id: 'tee', name: 'Plain tee',
    art: (dye) => ({ torso: { sleeve: { color: dye, length: 'short' }, inks: clothInks(dye),
      grid: { x: 11, y: 19, rows: ['.Tu..uttt.', 'tTTuutttuu', 'tTtttttttu', 'tTtttttttu', 'tTtttttttu', 'ttttttttuu'] } } }),
  },
  {
    id: 'shirt', name: 'Collared shirt',
    art: (dye) => ({ torso: { sleeve: { ...long(dye), cuff: '#ebe5d6' }, inks: { ...clothInks(dye), ...LINEN },
      grid: { x: 11, y: 19, rows: ['.WWv.vWWv.', 'tTWWvWWvtu', 'tTttuttttu', 'tTttwttttu', 'tTttuttttu', 'ttttwtttuu'] } } }),
  },
  {
    id: 'jumper', name: 'Striped jumper',
    art: (dye) => ({ torso: { sleeve: long(dye), inks: { ...clothInks(dye), ...LINEN },
      grid: { x: 11, y: 19, rows: ['.tTTttttu.', 'tTTttttttu', 'wWwwwwwwwv', 'tTtttttttu', 'wWwwwwwwwv', 'tttttttttu'] } } }),
  },
  {
    id: 'vest', name: 'Shirt and vest',
    art: (dye) => ({ torso: { sleeve: long('#ebe5d6'), inks: { ...clothInks(dye), ...LINEN },
      grid: { x: 11, y: 19, rows: ['.TtWwwvtt.', 'tTttWvtttu', 'tTttuwtttu', 'tTtttutttu', 'tTttttwttu', 'uttttuttuu'] } } }),
  },
];

const skirtGrid: Grid = {
  x: 10, y: 24,
  rows: ['.tTtttttttu.', '.tTttuttutu.', 'tTtttuttuttu', 'tTttuttttutu', 'uutuuutuuuuu'],
};

export const BOTTOMS: readonly StarterPiece[] = [
  { id: 'trousers', name: 'Trousers', art: (dye) => ({ legs: { color: dye, length: 'full' } }) },
  { id: 'shorts', name: 'Shorts', art: (dye) => ({ legs: { color: dye, length: 'short' } }) },
  { id: 'skirt', name: 'Skirt', art: (dye) => ({ legs: { color: '#4c4d57', length: 'full' }, skirt: { grid: skirtGrid, inks: clothInks(dye) } }) },
];

export const SHOES: readonly StarterPiece[] = [
  { id: 'boots', name: 'Boots', art: (dye) => ({ shoes: { color: dye, height: 'boot' } }) },
  { id: 'shoes', name: 'Shoes', art: (dye) => ({ shoes: { color: dye, height: 'shoe' } }) },
];

export const ACCESSORIES: readonly StarterPiece[] = [
  { id: 'none', name: 'None', art: () => ({}) },
  {
    id: 'kerchief', name: 'Neckerchief',
    art: (dye) => ({ neck: { inks: clothInks(dye), grid: { x: 10, y: 18, rows: ['.tTTttttttu.', 'tTTTttttttuu', '.uttTttttuu.', '...utTtuu...', '.....tu.....'] } } }),
  },
  {
    id: 'glasses', name: 'Round glasses',
    art: () => ({ face: { inks: { g: '#4c4046', G: '#8b7c80' }, grid: { x: 10, y: 11, rows: [
      '.ggg....ggg.', 'g...g..g...g', 'g...gggg...g', 'g...g..g...g', '.ggg....ggg.'] } } }),
  },
  {
    id: 'headband', name: 'Headband',
    art: (dye) => ({ face: { inks: clothInks(dye), grid: { x: 8, y: 9, rows: ['tTTTttttttttttuu', 'uttttttttttttuuu'] } } }),
  },
  {
    id: 'sash', name: 'Waist sash',
    art: (dye) => ({ waist: { inks: clothInks(dye), grid: { x: 11, y: 24, rows: ['tTtttttttu', '.uuutTu...', '....tTu...', '....tu....'] } } }),
  },
];

export const steel = { x: ramp('#a9b2ba').dark, s: '#a9b2ba', S: '#e3e8ea' };
