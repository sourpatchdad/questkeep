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

const PREFIX = 'questkeep.waiting.', SETTLED = 'questkeep.settled.';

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
  const settled = (who: Id): string[] => { try { return JSON.parse(store.getItem(SETTLED + who) ?? '[]') as string[]; } catch { return []; } };
  return {
    /** Remember that a change was settled, so a form that sent it does not come back as if it had not. Only ids are kept, and only the latest. */
    note(who: Id, key: string) { try { store.setItem(SETTLED + who, JSON.stringify([...settled(who), key].slice(-50))); } catch { /* Then the form comes back, and the person sees what is there. */ } },
    /** Whether a change was written down here and is waiting or settled. Its text is then not the only copy. */
    knows: (who: Id, key: string) => store.getItem(PREFIX + key) !== null || settled(who).includes(key),
    /** Remove everything of one person's, also what is on its way. */
    clear(who: Id) {
      for (const name of Array.from({ length: store.length }, (_, i) => store.key(i)!).filter((n) => n.startsWith(PREFIX))) {
        try { if ((JSON.parse(store.getItem(name)!) as Waiting).who === who) store.removeItem(name); } catch { /* Not ours to read. */ }
      }
      store.removeItem(SETTLED + who);
    },
    of: (who: Id) => all().filter((w) => w.who === who),
    /** Throws when the browser will not store it. */
    put(w: Waiting) { store.setItem(PREFIX + w.key, JSON.stringify(w)); },
    drop(key: string) { store.removeItem(PREFIX + key); },
    isMine: (name: string | null) => name === null || name.startsWith(PREFIX),
  };
}
export type Outbox = ReturnType<typeof outbox>;
