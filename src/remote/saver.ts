import { DomainError } from '../domain/errors.ts';
import type { Id } from '../domain/types.ts';
import { holdPage } from '../services/hold.ts';
import type { Ask } from './http.ts';
import { kindOf, type AnyKind, type Args, type KindName, type Look, type Read, type Value } from './kinds.ts';
import type { Outbox, Waiting, Why } from './outbox.ts';
import type * as wire from './wire.ts';

export const NOT_CONNECTED = 'Not connected. Changes cannot be saved right now.';
const CLASH = 'Questkeep does not know yet whether your last change to this was saved. Settle that one first, at the top of the page.';
const DAY = 24 * 3_600_000;
/** How long the app keeps trying by itself before it offers to compare. */
export const LONG = 60_000;

/** Holds a name so only one tab works on a change. Gives null when another tab holds it. */
export type Hold = <T>(name: string, work: () => Promise<T>) => Promise<T | null>;
export const holdLock: Hold = (name, work) =>
  // Locks need https or localhost, and a server needs them too. Without them the request's id still keeps a change from acting twice.
  navigator.locks ? navigator.locks.request(name, { ifAvailable: true }, (lock) => (lock ? work() : null)) : work();

export interface Around {
  ask: Ask;
  box: Outbox;
  who: Id;
  /** The data on screen, which a change is meant for. */
  loaded(): string;
  /** The data the server had when it last answered. */
  current(): string;
  /** The server's time. */
  now(): number;
  connected(): boolean;
  hold: Hold;
  /** The list of waiting changes is different, or one of them moved on. */
  changed(): void;
  /** Something was saved, so what is on screen is behind. */
  saved(): void;
  /** Ask the server how things are, soon. */
  check(): void;
  /** The server said this person has to do something first. */
  stopped(code: 'signed-out' | 'update-needed' | 'restored', message: string): void;
  newId(): string;
}

/** A change as the screen lists it. */
export interface Listed { key: string; words: string; /** `task:` and an id, and the like. */ touches: string[]; step: Waiting['step']; why?: Why; said?: string; /** Long enough that comparing is offered. */ long: boolean; busy: boolean }

interface Promised { give(value: unknown): void; fail(e: unknown): void }

/**
 * Sends changes and never guesses how one ended.
 *
 * A first copy that is refused was not saved, and one that never left was not
 * either. Anything else without an answer is unknown: it stays written down
 * and goes again with the same id until the server says. The promise a screen
 * waits on settles only then, so nothing on screen claims an outcome early.
 */
export function saver(a: Around) {
  /** Changes this tab is working on. */
  const working = new Map<string, Promise<void>>();
  /** First copies on their way, which settle in seconds. */
  const sending = new Set<string>();
  const promised = new Map<string, Promised>();
  const busy = new Set<string>();
  /** What the person gave up on this page, for when they want it back. It goes with the page and with the session. */
  const dropped = new Map<string, Waiting>();
  let wake: (() => void)[] = [], over = false, forgotten = false;
  /** Once it is over nothing wakes this any more, and the lock has to be free for whoever comes next. */
  const beat = () => (over ? Promise.resolve() : new Promise<void>((r) => { wake.push(r); }));
  /** Who signed out in another tab signed out here too. */
  const gone = () => forgotten || a.box.left(a.who);
  const mine = () => a.box.of(a.who);
  const find = (key: string) => mine().find((w) => w.key === key);

  const read: Read = {
    async task(id) {
      const r = await a.ask<wire.WholeTask>('GET', `/tasks/${encodeURIComponent(id)}`, { headers: { 'Questkeep-Person': a.who } });
      if (r.got === 'answer') return r.value;
      if (r.got === 'refusal' && r.code === 'not-found') return null;
      throw unread(r);
    },
    async state(space) {
      const r = await a.ask<wire.State>('GET', `/state${space ? `?space=${encodeURIComponent(space)}` : ''}`, { headers: { 'Questkeep-Person': a.who } });
      if (r.got === 'answer') return r.value;
      throw unread(r);
    },
  };
  function unread(r: { got: string; code?: string; message?: string }) {
    if (r.code === 'signed-out') a.stopped('signed-out', r.message!);
    return new DomainError('offline', r.message ?? 'Could not read what is saved now. Try again in a moment.');
  }

  /** The one it replaced goes first, so a page that closes in between never brings that one back. */
  const drop = (w: Waiting) => { if (w.replaces) replace(w.replaces, w.key); a.box.drop(w.key); };
  const replace = (key: string, by: string) => { a.box.note(a.who, key, { how: 'again', by }); a.box.drop(key); };
  const settle = (w: Waiting, how: { value: unknown } | { error: DomainError }) => {
    // Noted before it goes, so nobody finds it in neither place.
    if ('value' in how || how.error.code === 'dropped') a.box.note(w.who, w.key, { how: 'value' in how ? 'saved' : 'dropped' });
    drop(w);
    const p = promised.get(w.key);
    promised.delete(w.key);
    if ('value' in how) { a.saved(); p?.give(how.value); } else p?.fail(how.error);
    a.changed();
  };
  const leaveToPerson = (w: Waiting, why: Why, said?: string) => {
    const { said: _old, replaces, ...rest } = w;
    // The one it made again goes now. If this one is made again too, nobody would remember the first.
    if (replaces) replace(replaces, w.key);
    a.box.put({ ...rest, step: 'choose', why, ...(said ? { said } : {}) });
    a.changed();
  };
  const compared = (w: Waiting): Promise<Look<unknown, unknown>> => kindOf(w.kind)!.look(w.args, read, { who: w.who, at: w.firstSent });

  const headers = (w: Waiting) => ({ 'Idempotency-Key': w.key, 'Questkeep-Epoch': w.epoch, 'Questkeep-First-Sent': String(w.firstSent), 'Questkeep-Person': w.who });

  /**
   * Have the server say for certain whether a change was saved, and refuse any copy still on its way.
   * Without that, one could arrive after the person made the change again, and both would count.
   * Null once that settles it. Otherwise why it is the person's turn: it was not saved and never will be,
   * or the server cannot tell any more. Those are two different things to say.
   */
  async function stop(w: Waiting): Promise<Why | null> {
    const r = await a.ask<wire.Outcome>('POST', '/requests/stop', { headers: headers(w) });
    if (over || !find(w.key)) return null;
    if (r.got === 'answer') {
      if (!r.value.saved) return 'stopped';
      settle(w, { value: kindOf(w.kind)!.value(r.value.answer, w.args) });
      return null;
    }
    // No copy can be saved from here on. Whether one was before, these do not say.
    if (r.got === 'refusal' && (r.code === 'restored' || r.code === 'too-old')) return r.code;
    if (r.got === 'refusal' && r.code === 'not-found') return 'unclear';
    throw unread(r);
  }

  /** Look whether an old change is there. If it is, that settles it. If not, the person decides. */
  async function compareOr(w: Waiting, why: Why, said?: string): Promise<void> {
    let look: Look<unknown, unknown> | null = null;
    // Without a connection it waits for the next beat. Anything else that goes wrong here must not keep it from the person.
    try { look = await compared(w); } catch (e) { if (e instanceof DomainError && e.code === 'offline') return; console.error(e); }
    if (over || !find(w.key)) return;
    if (look?.done) settle(w, look.done); else leaveToPerson(w, why, said);
  }

  const send = (w: Waiting) => {
    const [method, path, body] = kindOf(w.kind)!.request(w.args);
    return a.ask<unknown>(method, path, { ...(body ? { body } : {}), headers: headers(w) });
  };

  /** One more try at a change whose outcome is unknown. */
  async function again(w: Waiting): Promise<void> {
    if (w.epoch !== a.current()) return leaveToPerson(w, 'restored');
    if (a.now() - w.firstSent >= DAY) return compareOr(w, 'too-old');
    const r = await send(w);
    if (over || !find(w.key)) return;
    if (r.got === 'answer') return settle(w, { value: kindOf(w.kind)!.value(r.value, w.args) });
    // The next beat is seconds away. Asking for one here would send without a pause for as long as this keeps failing.
    if (r.got === 'nothing') return;
    switch (r.code) {
      // These say nothing about the change itself. It waits, and goes again once the person or the clock has dealt with them.
      case 'signed-out': case 'update-needed': return a.stopped(r.code, r.message);
      case 'slow-down': return;
      case 'restored': a.check(); return leaveToPerson(w, 'restored');
      case 'too-old': return compareOr(w, 'too-old');
      default: {
        const why = await stop(w);
        if (why) await compareOr(w, why === 'stopped' ? 'refused' : why, r.message);
      }
    }
  }

  /** Work on a change until its outcome is known or it is the person's turn. Only one tab does. */
  function follow(key: string, first: (() => Promise<void>) | null, notRun: () => void = () => {}): void {
    const run = a.hold(`questkeep.waiting.${key}`, async () => {
      if (first) { await first(); if (find(key)?.step === 'asking') await beat(); }
      for (;;) {
        const w = find(key);
        if (over || w?.step !== 'asking') return;
        // A failed look leaves the change waiting, and the next beat tries again.
        if (!busy.has(key)) await again(w).catch((e: unknown) => { if (!(e instanceof DomainError)) throw e; });
        if (find(key)?.step !== 'asking') return;
        await beat();
      }
    }).then((ran) => { if (ran === null) notRun(); }, (e: unknown) => { console.error(e); notRun(); }).finally(() => { working.delete(key); });
    working.set(key, run);
  }

  /** Write a change down, send it, and follow it. Resolves once it is saved, and rejects once it is certain that it is not. */
  function start(w: Waiting, back?: (e: DomainError) => void, written?: (key: string) => void): Promise<unknown> {
    try { a.box.put(w); } catch { throw new DomainError('offline', 'This browser could not write the change down first, so it was not sent. Free up some space, or allow this site to store data.'); }
    written?.(w.key);
    const outcome = new Promise<unknown>((give, fail) => { promised.set(w.key, { give, fail }); });
    // The session ended while this stood in line. It goes with the next one.
    if (over) return outcome;
    sending.add(w.key);
    let letGo = () => {};
    // Closing now is safe for the change, which is written down. It would only leave the person not knowing.
    void holdPage(() => new Promise<void>((r) => { letGo = () => { sending.delete(w.key); r(); }; }));
    follow(w.key, async () => {
      const r = await send(w).finally(letGo);
      if (over) return;
      if (!find(w.key)) return heard();
      if (r.got === 'nothing') { a.check(); a.changed(); return; }
      if (r.got === 'answer') return settle(w, { value: kindOf(w.kind)!.value(r.value, w.args) });
      // Nothing is wrong with the change. It goes once the person has signed in or reloaded, so it cannot get lost on the way there.
      if (r.code === 'signed-out' || r.code === 'update-needed') { a.changed(); return a.stopped(r.code, r.message); }
      // The first copy was refused, so nothing was saved, and that is certain.
      const e = new DomainError(r.code, r.message, r.details);
      // Refused because of something this screen does not show yet, so have it look again.
      if (r.code === 'stale' || r.code === 'conflict' || r.code === 'not-found') a.saved();
      if (r.code === 'restored') a.stopped(r.code, r.message);
      if (back) {
        // First, because what waited for the change before this one goes on waiting under this key.
        const p = promised.get(w.key);
        promised.delete(w.key);
        back(e);
        p?.fail(e);
        a.changed();
      } else settle(w, { error: e });
      // Another tab saw it first and sends it. How it ends is heard from there.
    }, () => { letGo(); heard(); });
    return outcome;
  }

  const halt = () => { over = true; dropped.clear(); const now = wake; wake = []; for (const f of now) f(); };

  /** Another tab changed the list. A change that tab settled is settled here too. */
  function heard() {
    for (const [first, p] of [...promised]) {
      if (sending.has(first) || find(first)) continue;
      // Made again over there, so the answer to that one is the answer here.
      const next = (key: string) => { const how = a.box.ended(a.who, key); return how?.how === 'again' ? how.by : mine().find((w) => w.replaces === key)?.key; };
      let key = first;
      for (let by = next(key); by; by = next(key)) key = by;
      promised.delete(first);
      if (find(key)) { promised.set(key, p); continue; }
      const how = a.box.ended(a.who, key);
      a.saved();
      p.fail(how?.how === 'dropped' ? new DomainError('dropped', 'You removed that change in another tab. It was not made again.') : new DomainError('elsewhere', 'That change was settled in another tab.'));
    }
    a.changed();
  }

  const fresh = <K extends KindName>(kind: K, args: Args<K>, epoch: string): Waiting => ({ key: a.newId(), who: a.who, epoch, firstSent: a.now(), kind, args, step: 'asking' });

  return {
    read,

    async save<K extends KindName>(kind: K, args: Args<K>, epoch: string = a.loaded(), /** Told its id once it is written down. Until then the form that sent it is the only copy. */ written?: (key: string) => void): Promise<Value<K>> {
      if (!a.connected()) throw new DomainError('offline', NOT_CONNECTED);
      const touches = new Set((kindOf(kind) as AnyKind).touches(args));
      const clash = () => mine().filter((w) => kindOf(w.kind)?.touches(w.args).some((t) => touches.has(t)));
      // Two quick changes to one thing go one after the other. That is seconds, because a first copy is.
      const queued = () => !over && clash().some((w) => sending.has(w.key) || (w.step === 'asking' && a.now() - w.firstSent < 3000));
      if (queued()) await holdPage(async () => { while (queued()) await new Promise((r) => setTimeout(r, 30)); });
      if (gone()) throw new DomainError('signed-out', 'This was not saved, because you signed out.');
      if (!over && clash().length) throw new DomainError('conflict', CLASH);
      const outcome = start(fresh(kind, args, epoch), undefined, written) as Promise<Value<K>>;
      return outcome;
    },

    /** The server answered, so try everything that waits. */
    tick() {
      for (const w of mine()) if (w.step === 'asking' && !working.has(w.key) && kindOf(w.kind)) follow(w.key, null);
      const now = wake;
      wake = [];
      for (const f of now) f();
    },

    list(): Listed[] {
      return mine().filter((w) => !sending.has(w.key)).map((w) => ({
        key: w.key, words: kindOf(w.kind)?.words(w.args) ?? 'A change this version cannot show', touches: kindOf(w.kind)?.touches(w.args) ?? [], step: w.step, long: a.now() - w.firstSent >= LONG, busy: busy.has(w.key),
        ...(w.why ? { why: w.why } : {}), ...(w.said ? { said: w.said } : {}),
      }));
    },

    /** What is there now beside a change. Settles the change when it turns out to be there, and then gives null. */
    async compare(key: string): Promise<Look<unknown, unknown> | null> {
      const w = find(key);
      if (!w || !kindOf(w.kind)) return null;
      // While it is still asked about, nothing else may send it. Later this only reads.
      const asking = w.step === 'asking';
      if (asking) busy.add(key);
      try {
        if (asking) {
          const why = w.epoch === a.current() ? await stop(w) : 'restored';
          if (!why) return null;
          // From here on the person can also drop it, whatever comes of looking.
          leaveToPerson(w, why);
        }
        const look = await compared(w);
        const still = find(key);
        if (!still) return null;
        if (look.done) { settle(still, look.done); return null; }
        return look;
      } finally { if (asking) busy.delete(key); a.changed(); }
    },

    /**
     * Make a change again, over what the person saw beside it. It is a new request. When refused it goes back to waiting for a choice.
     * When something else is there by now, nothing is sent, and the answer is what to show them first.
     * Null when it was not this call that made it, such as for a second press.
     */
    async again(key: string, seen: Look<unknown, unknown>): Promise<Look<unknown, unknown> | 'saved' | null> {
      if (!a.connected()) throw new DomainError('offline', NOT_CONNECTED);
      if (busy.has(key)) return null;
      busy.add(key);
      a.changed();
      try {
        const old = find(key);
        if (old?.step !== 'choose') return null;
        const look = await compared(old);
        if (find(key)?.step !== 'choose') return null;
        // A change that came back with Undo can meet a newer one to the same thing. That one would land on top of this without a word.
        const same = new Set(kindOf(old.kind)!.touches(old.args));
        if (mine().some((w) => w.key !== key && w.step === 'asking' && kindOf(w.kind)?.touches(w.args).some((t) => same.has(t)))) throw new DomainError('conflict', CLASH);
        if (look.done) { settle(old, look.done); return 'saved'; }
        if (JSON.stringify([look.now, look.rows]) !== JSON.stringify([seen.now, seen.rows])) return look;
        if (!look.again) throw new DomainError('conflict', look.now);
        const next: Waiting = { ...fresh(old.kind as KindName, look.again as never, a.current()), replaces: key };
        const waiting = promised.get(key);
        const done = start(next, (e) => {
          // Not saved, and this is still the only copy of what the person wanted.
          const shown = e.details.shown, args = shown && typeof next.args === 'object' ? { ...next.args, shown } : next.args;
          leaveToPerson({ ...next, args }, e.code === 'restored' ? 'restored' : 'refused', e.message);
          if (waiting) promised.set(next.key, waiting);
        });
        promised.delete(key);
        await done.then((value) => waiting?.give(value));
        return 'saved';
      } finally { busy.delete(key); a.changed(); }
    },

    /** Give a change up. Only the person does this. False when it was settled already. */
    drop(key: string): boolean {
      const w = find(key);
      if (!w) return false;
      settle(w, { error: new DomainError('dropped', 'You removed that change. It was not made again.') });
      if (w.step === 'choose') dropped.set(key, w);
      return true;
    },

    /**
     * Take that back. The change is the person's to decide about again, as before, and nothing is sent.
     * False when there is nothing to put back: another tab settled it, or this person signed out.
     */
    undrop(key: string): boolean {
      const w = dropped.get(key), how = a.box.ended(a.who, key)?.how ?? 'dropped';
      if (!w || over || gone() || how !== 'dropped' || find(key)) return false;
      try { a.box.put(w); } catch { throw new DomainError('offline', 'This browser could not store the change, so it was not put back. Free up some space and try again.'); }
      dropped.delete(key);
      a.changed();
      return true;
    },

    heard,
    knows: (key: string) => a.box.knows(a.who, key),
    /** Everything of this person's that is written down, in words, also what is on its way. */
    all: () => mine().map((w) => ({ key: w.key, words: kindOf(w.kind)?.words(w.args) ?? 'A change this version cannot show' })),
    gone,
    /** The person signed out and agreed that these go. */
    forget(keys: readonly string[]) { forgotten = true; halt(); a.box.remove(a.who, keys); },

    /** Signing out, or someone else signing in. What waits stays written down for this person. */
    stop: halt,
  };
}
export type Saver = ReturnType<typeof saver>;
