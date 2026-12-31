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
export type Why = 'restored' | 'too-old' | 'refused' | 'unsure';

const PREFIX = 'questkeep.waiting.';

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
  return {
    of: (who: Id) => all().filter((w) => w.who === who),
    /** Throws when the browser will not store it. */
    put(w: Waiting) { store.setItem(PREFIX + w.key, JSON.stringify(w)); },
    drop(key: string) { store.removeItem(PREFIX + key); },
    isMine: (name: string | null) => name === null || name.startsWith(PREFIX),
  };
}
export type Outbox = ReturnType<typeof outbox>;
