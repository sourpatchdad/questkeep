import { describe, expect, it, vi } from 'vitest';
import { outbox, type Waiting } from './outbox.ts';
import { finishLeaving, stillIn, typedText } from './typed.ts';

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
    robin.set('editor', null);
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

describe('a sign-out that got no answer', () => {
  function asked() {
    const local = store(), tab = store(), box = outbox(local), typed = typedText(tab, 'sam');
    const wait = (key: string, who = 'sam', more: Partial<Waiting> = {}) => box.put({ key, who, epoch: 'e', firstSent: 1, kind: 'me', args: {}, step: 'asking', ...more });
    wait('old');
    wait('agreed', 'sam', { replaces: 'old' });
    wait('hers', 'robin');
    typed.set('editor', 'Agreed to lose this');
    typed.set('quick:today', 'And this');
    typed.agreed(['agreed']);
    // Written after that, here or in another tab.
    wait('later');
    typed.set('quick:today', 'Something new');
    return { local, tab, box, typed, keys: () => [...box.of('sam'), ...box.of('robin')].map((w) => w.key) };
  }

  it('removes what the person agreed to lose once it is certain, and nothing they wrote since', () => {
    const { local, tab, box, typed, keys } = asked();
    expect(finishLeaving(tab, box, null)).toBe(true);
    expect([keys(), typed.get('editor'), typed.get('quick:today'), local.length]).toEqual([['later', 'hers'], undefined, 'Something new', 2]);
    expect(finishLeaving(tab, box, null), 'and only once').toBe(false);
    expect(tab.length).toBe(1);
  });

  it('removes nothing while the same person is signed in', () => {
    const { tab, box, typed, keys } = asked();
    expect([finishLeaving(tab, box, 'sam'), keys(), typed.get('editor')]).toEqual([false, ['agreed', 'later', 'hers'], 'Agreed to lose this']);
    expect(finishLeaving(tab, box, null), 'not later either').toBe(false);
  });

  it('is over after a minute of still being signed in', () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const { tab, box, keys } = asked();
    stillIn(tab);
    vi.setSystemTime(1_050_000);
    stillIn(tab);
    expect(tab.getItem('questkeep.leaving')).not.toBeNull();
    vi.setSystemTime(1_070_000);
    stillIn(tab);
    expect([finishLeaving(tab, box, null), keys().length]).toEqual([false, 3]);
    vi.useRealTimers();
  });
});
