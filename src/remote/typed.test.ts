import { describe, expect, it } from 'vitest';
import { typedText } from './typed.ts';

function store(limit = Infinity): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null, getItem: (k) => m.get(k) ?? null, clear: () => m.clear(),
    removeItem: (k) => { m.delete(k); }, setItem: (k, v) => { if (v.length > limit) throw new Error('Full'); m.set(k, v); },
  };
}

describe('typed text', () => {
  it('comes back only to the person who typed it, until it is cleared', () => {
    const s = store(), sam = typedText(s, 'sam'), robin = typedText(s, 'robin');
    sam.set('quick:today', 'Buy a present');
    expect([sam.get('quick:today'), sam.any(), robin.get('quick:today'), robin.any()]).toEqual(['Buy a present', true, undefined, false]);
    robin.set('editor', { title: 'Oil the gate' });
    robin.clear();
    expect([robin.any(), sam.any()]).toEqual([false, true]);
    sam.set('quick:today', null);
    expect(sam.any()).toBe(false);
  });

  it('never stops the typing, and never keeps an older copy as if it were the latest', () => {
    const t = typedText(store(20), 'sam');
    t.set('editor', 'short');
    t.set('editor', 'far too long to fit in what is left');
    expect(t.get('editor')).toBeUndefined();
  });

  it('ignores something it cannot read', () => {
    const s = store();
    s.setItem('questkeep.typed.sam.editor', '{');
    expect(typedText(s, 'sam').get('editor')).toBeUndefined();
  });
});
