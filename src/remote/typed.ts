import type { Id } from '../domain/types.ts';

const PREFIX = 'questkeep.typed.';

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
    any: () => names().length > 0,
    clear() { for (const k of names()) store.removeItem(k); },
  };
}
export type Typed = ReturnType<typeof typedText>;
