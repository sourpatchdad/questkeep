import type { Grid } from '../buffer.ts';

/**
 * Face inks: i = iris, k = lash and pupil, w = eye white, f = flush,
 * d = skin shade, m = mouth, b = brow or beard.
 */
export interface FaceOption {
  id: string;
  name: string;
  grids: readonly Grid[];
}

/** Draw a mark on the left of the face and its mirror on the right (columns 0-31). */
const pair = (x: number, y: number, rows: string[]): Grid[] => [
  { x, y, rows },
  { x: 32 - x - rows[0]!.length, y, rows: rows.map((r) => [...r].reverse().join('')) },
];

export const EYES: readonly FaceOption[] = [
  { id: 'bright', name: 'Bright', grids: [
    { x: 12, y: 12, rows: ['kk', 'wi', 'ii'] }, { x: 18, y: 12, rows: ['kk', 'wi', 'ii'] },
  ] },
  { id: 'dot', name: 'Dots', grids: [
    { x: 12, y: 13, rows: ['ki', 'kk'] }, { x: 18, y: 13, rows: ['ki', 'kk'] },
  ] },
  { id: 'wide', name: 'Wide', grids: [
    { x: 11, y: 12, rows: ['.kk', 'wik', 'wii'] }, { x: 18, y: 12, rows: ['kk.', 'wik', 'wii'] },
  ] },
  { id: 'lashes', name: 'Long lashes', grids: [
    { x: 11, y: 12, rows: ['kkk', '.wi', '.ii'] }, { x: 18, y: 12, rows: ['kkk', 'wi.', 'ii.'] },
  ] },
  { id: 'sleepy', name: 'Half-lidded', grids: pair(11, 13, ['kkk', '.ii']) },
  { id: 'smiling', name: 'Smiling', grids: pair(11, 13, ['.kk', 'k..']) },
];

export const EYES_CLOSED: readonly Grid[] = pair(11, 14, ['kkk']);
export const EYES_HAPPY: readonly Grid[] = [
  { x: 11, y: 12, rows: ['.k.', 'k.k'] }, { x: 18, y: 12, rows: ['.k.', 'k.k'] },
];

export const MOUTHS: readonly FaceOption[] = [
  { id: 'smile', name: 'Smile', grids: [{ x: 14, y: 16, rows: ['m..m', '.mm.'] }] },
  { id: 'small', name: 'Small', grids: [{ x: 15, y: 16, rows: ['mm'] }] },
  { id: 'grin', name: 'Grin', grids: [{ x: 14, y: 16, rows: ['mmmm', '.ww.'] }] },
  { id: 'side', name: 'Half smile', grids: [{ x: 14, y: 16, rows: ['...m', 'mmm.'] }] },
  { id: 'neutral', name: 'Even', grids: [{ x: 14, y: 16, rows: ['mmmm'] }] },
];

export const MOUTH_OPEN: Grid = { x: 14, y: 15, rows: ['mmmm', 'mffm', '.mm.'] };

export const FACE_DETAILS: readonly FaceOption[] = [
  { id: 'none', name: 'None', grids: [] },
  { id: 'blush', name: 'Rosy', grids: pair(10, 15, ['ff']) },
  { id: 'freckles', name: 'Freckles', grids: pair(10, 15, ['d.d', '.d.']) },
  { id: 'brows', name: 'Strong brows', grids: pair(11, 10, ['.bb', 'bb.']) },
  { id: 'stubble', name: 'Short beard', grids: [
    { x: 9, y: 14, rows: ['b............b', 'b............b', 'bb..........bb', '.bbb......bbb.', '...bbbbbbbb...'] },
  ] },
  { id: 'beard', name: 'Full beard', grids: [
    { x: 9, y: 14, rows: ['b............b', 'bb..........bb', 'bbbb.bbbb.bbbb', 'bbbbb....bbbbb', '.bbbbbbbbbbbb.', '..bbbbbbbbbb..', '....bbbbbb....'] },
  ] },
  { id: 'moustache', name: 'Moustache', grids: [{ x: 12, y: 15, rows: ['.bbbbbb.', 'bb....bb'] }] },
  { id: 'scar', name: 'Cheek scar', grids: [{ x: 19, y: 15, rows: ['..f', '.f.', 'f..'] }] },
  { id: 'beauty', name: 'Beauty mark', grids: [{ x: 19, y: 16, rows: ['k'] }] },
];
