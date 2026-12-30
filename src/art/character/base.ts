import type { Grid } from '../buffer.ts';

/**
 * Figure masks on the 32 by 32 grid. The figure faces the viewer, lit from the
 * upper left. Head: columns 9-22, rows 7-18. Torso: columns 11-20, rows 19-24.
 * Hips: row 25. Legs: rows 26-28. Shoes: rows 29-30.
 */
export const HEAD: Grid = {
  x: 8, y: 7,
  rows: [
    '...ssssssssss...',
    '..ssssssssssss..',
    '.lssssssssssssd.',
    '.lssssssssssssd.',
    '.lssssssssssssd.',
    '.lssssssssssssd.',
    'slssssssssssssdd',
    'ssssssssssssssdd',
    '.sssssssssssssd.',
    '.sssssssssssssd.',
    '..sssssssssssd..',
    '....dddddddd....',
  ],
};

export const NECK: Grid = { x: 14, y: 18, rows: ['dddd', 'dddd'] };

export type ArmPose = 'down' | 'fore' | 'aft' | 'hold' | 'up';

/** Left-of-frame arm. The right arm is a mirror. s = sleeve, h = hand, a = forearm. */
export const ARMS: Record<ArmPose, { grid: Grid; hand: [number, number] }> = {
  down: { grid: { x: 9, y: 19, rows: ['.s', 'Ss', 'Ss', 'Aa', 'Aa', 'Ch', 'hh'] }, hand: [9, 25] },
  fore: { grid: { x: 9, y: 19, rows: ['.s', 'Ss', 'Ss', 'Aa', 'Ch', 'hh'] }, hand: [9, 24] },
  aft: { grid: { x: 9, y: 20, rows: ['.s', 'Ss', 'Ss', 'Aa', 'Ch', 'hh'] }, hand: [9, 25] },
  hold: { grid: { x: 7, y: 19, rows: ['...s', '..Ss', '.SSs', '.Aa.', 'AAa.', 'hh..', 'hh..'] }, hand: [7, 24] },
  up: { grid: { x: 5, y: 12, rows: ['hh....', 'hh....', 'AA....', 'Aa....', 'Aa....', 'SSs...', '.SSs..', '..SSss', '...Sss'] }, hand: [5, 12] },
};

export type LegPose = 'stand' | 'stepLeft' | 'stepRight';

/** Vertical shift for each leg, in pixels. A stepping leg lifts by one. */
export const LEG_LIFT: Record<LegPose, [number, number]> = {
  stand: [0, 0],
  stepLeft: [-1, 0],
  stepRight: [0, -1],
};
