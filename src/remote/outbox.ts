import type { Id } from '../domain/types.ts';

/**
 * A change that was sent, or is about to be, and whose outcome is not known.
 * It is written down before it is sent and removed once the outcome is known.
 * This is the only private text the app keeps on a device.
 */
export interface Waiting {
  /** The request's id. Every copy of the request carries the same one, so the server acts once. */
  key: string;
  /** Who asked. Nobody else sees or sends it. */
  who: Id;
  /** Which data it was meant for. A restored server has another, and then it is never sent. */
  epoch: string;
  /** The server's time when it was first sent. */
  firstSent: number;
  kind: string;
  args: unknown;
  /** `asking` is sent again with the same id. `choose` is never sent. The person decides. */
  step: 'asking' | 'choose';
  why?: Why;
  /** What the server said when it refused. */
  said?: string;
  /** The change this one makes again, in case the page closes between writing this and removing that. */
  replaces?: string;
}
/** `stopped` was not saved, and the server made sure that it never will be. With `unclear` it would not say. */
export type Why = 'restored' | 'too-old' | 'refused' | 'stopped' | 'unclear';

const PREFIX = 'questkeep.waiting.', SETTLED = 'questkeep.settled.', LEFT = 'questkeep.left.', LEAVING = 'questkeep.leaving';

/** How a change ended. With `again` it was made again, and `by` is the request that carries it now. */
export type Ended = { how: 'saved' } | { how: 'dropped' } | { how: 'again'; by: string };

/** One entry per change, so two tabs never write over each other's. */
export function outbox(store: Storage) {
  const all = (): Waiting[] => {
    const found: Waiting[] = [];
    for (let i = 0; i < store.length; i++) {
      const name = store.key(i)!;
      if (!name.startsWith(PREFIX)) continue;
      try { found.push(JSON.parse(store.getItem(name)!) as Waiting); } catch { /* Not one of ours to read, so not one to remove. */ }
    }
    const replaced = new Set(found.map((w) => w.replaces));
    return found.filter((w) => !replaced.has(w.key)).sort((a, b) => a.firstSent - b.firstSent);
  };
  const names = (start: string) => Array.from({ length: store.length }, (_, i) => store.key(i)!).filter((n) => n.startsWith(start));
  const parsed = <T>(name: string): T | null => { try { return JSON.parse(store.getItem(name) ?? 'null') as T | null; } catch { return null; } };
  return {
    /**
     * Remember how a change ended, for the form that sent it and for other tabs that wait for it. It holds no words,
     * and only the latest 50 stay. Each has an entry of its own, so two tabs never write over each other's.
     */
    note(who: Id, key: string, ended: Ended) {
      try { store.setItem(`${SETTLED}${who}.${key}`, JSON.stringify({ ...ended, at: Date.now() })); } catch { return; /* Then a form may come back, and the person sees what is there. */ }
      const old = names(`${SETTLED}${who}.`).map((n) => ({ n, at: parsed<{ at: number }>(n)?.at ?? 0 })).sort((a, b) => b.at - a.at);
      for (const { n } of old.slice(50)) store.removeItem(n);
    },
    ended: (who: Id, key: string) => parsed<Ended>(`${SETTLED}${who}.${key}`),
    /** Whether a change was written down here and is waiting or settled. Its text is then not the only copy. */
    knows: (who: Id, key: string) => store.getItem(PREFIX + key) !== null || store.getItem(`${SETTLED}${who}.${key}`) !== null,
    /** Remove everything of one person's, also what is on its way. */
    clear(who: Id) {
      for (const n of names(PREFIX)) if (parsed<Waiting>(n)?.who === who) store.removeItem(n);
      for (const n of names(`${SETTLED}${who}.`)) store.removeItem(n);
      if (store.getItem(LEAVING) === who) store.removeItem(LEAVING);
    },
    /** Tell the other tabs that this person signed out here. */
    leave(who: Id) { try { store.setItem(LEFT + who, crypto.randomUUID()); } catch { /* They find out when they next ask the server. */ } },
    /** Something else after each sign-out in this browser. */
    left: (who: Id) => store.getItem(LEFT + who),
    /** Someone asked to sign out and got no answer. Remembered in case the page closes before one comes. Null once that is over. */
    leaving(who: Id | null) { try { if (who) store.setItem(LEAVING, who); else store.removeItem(LEAVING); } catch { /* This page still knows. */ } },
    /** Who that was. */
    unsure: () => store.getItem(LEAVING),
    of: (who: Id) => all().filter((w) => w.who === who),
    /** Throws when the browser will not store it. */
    put(w: Waiting) { store.setItem(PREFIX + w.key, JSON.stringify(w)); },
    drop(key: string) { store.removeItem(PREFIX + key); },
    isMine: (name: string | null) => name === null || name.startsWith(PREFIX) || name.startsWith(LEFT),
  };
}
export type Outbox = ReturnType<typeof outbox>;
