import type { Id } from '../domain/types.ts';
import type { Outbox } from './outbox.ts';

const PREFIX = 'questkeep.typed.', LEAVING = 'questkeep.leaving';

/** What someone typed and has not saved. It lives in this tab only, and only the person who typed it gets it back. */
export function typedText(store: Storage, who: Id) {
  const at = (name: string) => `${PREFIX}${who}.${name}`;
  const names = () => Array.from({ length: store.length }, (_, i) => store.key(i)!).filter((k) => k.startsWith(at('')));
  return {
    get(name: string): unknown { try { return JSON.parse(store.getItem(at(name)) ?? 'null') ?? undefined; } catch { return undefined; } },
    set(name: string, value: unknown) {
      // A full store costs the copy, never the typing.
      try { if (value === null || value === undefined) store.removeItem(at(name)); else store.setItem(at(name), JSON.stringify(value)); } catch { store.removeItem(at(name)); }
    },
    /** Someone asked to sign out. This is what they agreed to lose, for when it is certain that it worked. */
    agreed(keys: readonly string[]) {
      const words = names().map((k) => [k, store.getItem(k)]);
      try { store.setItem(LEAVING, JSON.stringify({ who, keys, words, at: Date.now() })); } catch { /* Then it stays until the same person signs in. */ }
    },
    /** It did not work, so nothing goes. */
    stays() { store.removeItem(LEAVING); },
    any: () => names().length > 0,
  };
}
interface Agreed { who: Id; keys: string[]; words: [string, string][]; at: number }
const agreed = (store: Storage): Agreed | null => { try { return JSON.parse(store.getItem(LEAVING) ?? 'null') as Agreed | null; } catch { return null; } };

/**
 * Now it is certain who is signed in. If that is no longer the person who asked to sign out, what they agreed to
 * lose goes. Anything they wrote since stays. True when a sign-out was finished.
 */
export function finishLeaving(store: Storage, box: Outbox, here: Id | null): boolean {
  const a = agreed(store);
  store.removeItem(LEAVING);
  if (!a || a.who === here) return false;
  box.remove(a.who, a.keys);
  for (const [k, words] of a.words) if (store.getItem(k) === words) store.removeItem(k);
  return true;
}
/** Still signed in after a minute, so that sign-out never arrived. A session that ends later is another matter. */
export function stillIn(store: Storage): void {
  const a = agreed(store);
  if (a && Math.abs(Date.now() - a.at) > 60_000) store.removeItem(LEAVING);
}
export type Typed = ReturnType<typeof typedText>;
