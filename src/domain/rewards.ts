export type Effort = 'small' | 'medium' | 'large';

/** Coins and XP for finishing one occurrence. Subtasks, priority, and lateness never change it. */
export const REWARDS: Record<Effort, { coins: number; xp: number }> = {
  small: { coins: 5, xp: 5 },
  medium: { coins: 10, xp: 10 },
  large: { coins: 20, xp: 20 },
};

/** Total XP needed to reach a level: 0, 50, 150, 300, 500, 750... Each level takes 50 more than the last. */
export const xpForLevel = (level: number) => 25 * level * (level - 1);

export interface LevelProgress {
  level: number;
  title: string;
  xp: number;
  /** XP earned inside this level, and how much the level takes. */
  into: number;
  span: number;
}

const TITLES: readonly [number, string][] = [
  [1, 'Newcomer'], [2, 'Neighbor'], [4, 'Pathfinder'], [6, 'Groundskeeper'], [9, 'Trail Warden'], [13, 'Hearthkeeper'], [18, 'Elder of the Green'],
];

export function levelFor(xp: number): LevelProgress {
  const total = Math.max(0, xp);
  let level = 1;
  while (xpForLevel(level + 1) <= total) level++;
  return {
    level,
    title: TITLES.findLast(([at]) => at <= level)![1],
    xp: total,
    into: total - xpForLevel(level),
    span: xpForLevel(level + 1) - xpForLevel(level),
  };
}

/** The level just reached by earning `gained` XP on top of `xp`, or null when it stays the same. */
export function reached(xp: number, gained: number): ReturnType<typeof levelFor> | null {
  const now = levelFor(xp + gained);
  return now.level > levelFor(xp).level ? now : null;
}
