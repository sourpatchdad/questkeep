import { describe, expect, it } from 'vitest';
import { levelFor, reached } from './rewards.ts';

describe('levels', () => {
  it('names the level just reached, and only when it changes', () => {
    expect(reached(45, 5)).toEqual(levelFor(50));
    expect(reached(45, 5)!.level).toBe(2);
    expect(reached(50, 20)).toBeNull();
    expect(reached(0, 49)).toBeNull();
    expect(reached(0, 150)!.level).toBe(3);
  });
});
