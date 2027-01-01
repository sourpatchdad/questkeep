import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { formatShort, localParts, type ISODate } from '../domain/dates.ts';
import { DomainError } from '../domain/errors.ts';
import { reached } from '../domain/rewards.ts';
import type { Id, TaskDraft } from '../domain/types.ts';
import type { TaskRow } from '../domain/views.ts';
import type { DeviceServices, SharedServices } from '../services/api.ts';
import type { AppData, Loaded } from '../services/load.ts';
import type { DueReminder } from '../services/reminders.ts';
import type { Expected } from '../services/tasks.ts';
import { browserChannel } from './notify.ts';
import { goInstead } from './router.ts';
import { celebrate } from './events.ts';

export interface Toast { id: number; /** Takes the place of an earlier one with the same name. */ about?: string; /** Stays until someone closes it. */ stay?: boolean; text: string; tone: 'plain' | 'reward' | 'error'; action?: { label: string; run: () => void } }

/** What a screen needs to know about a server. There is none in the browser build. */
export interface Link {
  connected: boolean;
  /** What still has a change waiting, such as `task:` and an id. Nothing about it may look settled. */
  unsettled: ReadonlyMap<string, 'asking' | 'choose'>;
  /** The same by request, for the form that sent it. */
  waiting: ReadonlyMap<string, 'asking' | 'choose'>;
  /** Whether a request was written down on this device, and so waits or was settled. */
  knows(request: string): boolean;
  /** Which data is on screen. A form sends the one it was opened on. */
  epoch(): string;
  /** What someone has typed and not saved. It stays in this tab through a reload or an expired session. */
  typed: { get(name: string): unknown; /** Null removes it. */ set(name: string, value: unknown): void };
}

interface AppValue extends AppData {
  s: SharedServices;
  /** The parts that need the data to live in this browser. Null with a server. */
  device: DeviceServices | null;
  link: Link | null;
  me: Id;
  today: ISODate;
  now: number;
  game: boolean;
  /** Whether characters, coins, and the scene belong on screen: the person wants them and this space is not tasks only. */
  gameHere: boolean;
  still: boolean;
  dark: boolean;
  setSpace: (id: Id) => void;
  /** No text takes the message with that name away, because it is not true any more. */
  toast: (text: string | null, opts?: Partial<Omit<Toast, 'id' | 'text'>> & { /** Clear older messages, whose Undo belongs to data that is gone. */ fresh?: boolean; /** Only put it in the place of the earlier one with that name, if that still shows. */ onlyInPlace?: boolean }) => void;
  /** Run an action and turn a broken rule into a message. Returns undefined when it failed. */
  attempt: <T>(work: () => Promise<T>) => Promise<T | undefined>;
  /** False when it could not be saved. */
  complete: (row: TaskRow) => Promise<boolean>;
  reopen: (row: TaskRow) => Promise<void>;
  edit: (what: EditTarget | null) => void;
}

/** What the editor should open. A draft handed over from quick add says when it was saved, so its text can stay put until then. */
export type EditTarget = ({ kind: 'row'; key: Id } | { kind: 'task'; taskId: Id } | { kind: 'new'; draft?: Partial<TaskDraft>; onSaved?: () => void; /** The draft is the only copy of what someone typed, so closing asks first. */ only?: boolean }) & { spaceId?: Id; /** What was typed before the page closed or the session ended. */ kept?: KeptForm; /** The dates a server worked out. */ shown?: Expected['shown'] };

/** The editor as it was, for putting back. */
export interface KeptForm { taskId: Id | null; spaceId: Id; newId: Id; scope: 'series' | 'one'; series: TaskDraft; one: TaskDraft | null; tags: { series: string; one: string }; step: string; expect: Expected | null; /** Whether a person was picked by hand for every date, and for only one. */ named: boolean; namedOne?: boolean; /** What the form opened with. By the time it comes back, the task may be different. */ was?: { series: TaskDraft; one: TaskDraft | null }; /** What the person changed: every date, only one, or both. A form kept by an earlier version may not say. */ by?: { series: boolean; one: boolean }; /** The request that carries it, once that is written down. Until then this is the only copy. */ sent: string | null }

/** Words short enough for a message, which has buttons beside it. */
export const clip = (words: string, most: number) => (words.length > most ? `${words.slice(0, most - 1).trimEnd()}…` : words);

/** A person gave a change up, or settled it in another tab. Either way they know, and it is no failure to report. */
export const decided = (e: unknown) => e instanceof DomainError && (e.code === 'dropped' || e.code === 'elsewhere');

const Ctx = createContext<AppValue | null>(null);
export const useApp = (): AppValue => {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp needs AppProvider');
  return v;
};

function useMedia(query: string): boolean {
  const [on, set] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query);
    const fn = () => set(m.matches);
    fn();
    m.addEventListener('change', fn);
    return () => m.removeEventListener('change', fn);
  }, [query]);
  return on;
}
export { useMedia };

const SPACE_KEY = 'questkeep.space';

/** While a row plays its strike-through, what was saved is not drawn yet. Saving itself never waits. */
let drawFrom = 0;
export const holdScreen = (ms: number) => { drawFrom = performance.now() + ms; };

/** Load once, then again after every change here or in another tab. A failure is reported as one, never as an empty app. */
export function useAppData(s: SharedServices, version: number) {
  const [spaceId, setSpaceId] = useState<Id | null>(() => localStorage.getItem(SPACE_KEY));
  const [again, setAgain] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | { state: 'loading' } | { state: 'failed' }>({ state: 'loading' });
  const run = useRef({ wanted: spaceId, busy: false, stale: false, gone: false });
  // Changes that arrive during a load share the one after it, so quick work never waits behind a line of reloads.
  useEffect(() => {
    const now = run.current;
    now.wanted = spaceId;
    now.stale = true;
    if (now.busy) return;
    now.busy = true;
    void (async () => {
      while (now.stale && !now.gone) {
        now.stale = false;
        const wanted = now.wanted;
        let next: Parameters<typeof setLoaded>[0];
        try { next = await s.session.load(wanted); } catch (e) { console.error(e); next = { state: 'failed' }; }
        const wait = drawFrom - performance.now();
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        if (!now.gone && wanted === now.wanted) setLoaded(next);
      }
      now.busy = false;
    })();
  }, [s, spaceId, version, again]);
  useEffect(() => { const now = run.current; now.gone = false; return () => { now.gone = true; }; }, []);
  const setSpace = useCallback((id: Id) => { localStorage.setItem(SPACE_KEY, id); setSpaceId(id); }, []);
  const retry = useCallback(() => setAgain((n) => n + 1), []);
  return { loaded, setSpace, retry };
}

/**
 * Whether to show the page where a new person makes their character. It goes on to Today once that character has loaded.
 * Going on sooner would open Today without it, and the page would then jump aside under someone's finger.
 * A character from before, such as while someone starts over, does not count.
 */
export function useFirstCharacter(page: string, data: AppData | null): boolean {
  const making = useRef(false);
  const here = page === 'welcome', has = data && !!data.character;
  useEffect(() => {
    if (!here) making.current = false;
    else if (has === false) making.current = true;
    else if (has && making.current) goInstead('today');
  }, [here, has]);
  // Until the address has changed too, so Today is drawn once, with everything on it.
  return here && (has === false || making.current);
}

/** Messages live above the signed-in person, so one can outlast a restore that changes who that is. */
export function useToasts() {
  const [list, setList] = useState<Toast[]>([]);
  const nextId = useRef(1);
  const drop = useCallback((id: number) => setList((l) => l.filter((t) => t.id !== id)), []);
  const toast = useCallback<AppValue['toast']>((text, { fresh, onlyInPlace, ...opts } = {}) => {
    const id = nextId.current++;
    setList((l) => (onlyInPlace && !l.some((t) => t.about === opts.about) ? l : [...(fresh ? [] : l.filter((t, i) => (!opts.about || t.about !== opts.about) && (text === null || t.stay || i === l.length - 1))), ...(text === null ? [] : [{ id, text, tone: 'plain' as const, ...opts }])]));
    if (!opts.stay) setTimeout(() => drop(id), opts.action ? 9000 : 5000);
  }, [drop]);
  return { list, drop, toast };
}

export function AppProvider({ s, device = null, link = null, data, setSpace, edit, toast, children }: { s: SharedServices; device?: DeviceServices | null; link?: Link | null; data: AppData; setSpace: (id: Id) => void; edit: AppValue['edit']; toast: AppValue['toast']; children: ReactNode }) {
  const me = data.session.actorId;
  const [now, setNow] = useState(() => s.clock.now());
  const [reminders, setReminders] = useState(data.reminders);
  useEffect(() => setReminders(data.reminders), [data.reminders]);
  const { settings, timezone } = data.user;
  const systemDark = useMedia('(prefers-color-scheme: dark)');
  const systemStill = useMedia('(prefers-reduced-motion: reduce)');
  const dark = settings.theme === 'dark' || (settings.theme === 'system' && systemDark);
  const still = settings.reduceMotion || systemStill;
  const today = localParts(now, timezone).date;

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = dark ? 'dark' : 'light';
    root.dataset.motion = still ? 'still' : 'full';
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#171d1a' : '#f6f2e6');
  }, [dark, still]);

  const attempt = useCallback<AppValue['attempt']>(async (work) => {
    try { return await work(); } catch (e) {
      if (!(e instanceof DomainError)) console.error(e);
      if (!decided(e)) toast(e instanceof DomainError ? e.message : 'That did not save. Try again.', { tone: 'error' });
      return undefined;
    }
  }, [toast]);

  // Reminders are checked while the page is open. Nothing runs once it closes.
  useEffect(() => {
    const tick = () => {
      setNow(s.clock.now());
      const same = (a: DueReminder[], b: DueReminder[]) => a.map((r) => r.reminder.id).join() === b.map((r) => r.reminder.id).join();
      // A failed check leaves the list as it was. The next one is seconds away.
      s.reminders.due(me).then((due) => setReminders((old) => (same(old, due) ? old : due))).catch(() => undefined);
      if (settings.browserNotifications) device?.reminders.deliver(me, browserChannel).catch(() => undefined);
    };
    tick();
    const t = setInterval(tick, 15_000);
    const seen = () => { if (!document.hidden) tick(); };
    document.addEventListener('visibilitychange', seen);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', seen); };
  }, [s, device, me, settings.browserNotifications]);

  const game = settings.game, gameHere = game && !data.space.space.plain;
  const reopen = useCallback(async (row: TaskRow) => {
    const r = await attempt(() => s.tasks.reopen(me, row.key));
    if (r) toast(gameHere && r.returned.coins ? `Reopened. ${r.returned.coins} coins and ${r.returned.xp} XP returned.` : 'Reopened.');
  }, [attempt, s, me, toast, gameHere]);

  // Counted here as well as loaded, so two quick finishes each see the XP the one before them earned.
  const xp = useRef(data.belongings.wallet.xp);
  useEffect(() => { xp.current = data.belongings.wallet.xp; }, [data]);
  const complete = useCallback(async (row: TaskRow) => {
    const r = await attempt(() => s.tasks.complete(me, row.key, row.occ.version));
    if (!r?.changed) return !!r;
    const parts = [`Finished “${row.title.length > 48 ? `${row.title.slice(0, 46)}…` : row.title}”.`];
    if (gameHere) parts.push(`+${r.reward.coins} coins, +${r.reward.xp} XP.`);
    const up = gameHere && reached(xp.current, r.reward.xp);
    xp.current += r.reward.xp;
    if (up) parts.push(`You reached level ${up.level}, ${up.title}.`);
    if (r.next?.dueDate) parts.push(`Next: ${formatShort(r.next.dueDate, today)}.`);
    toast(parts.join(' '), { tone: 'reward', action: { label: 'Undo', run: () => void reopen(row) } });
    if (gameHere) celebrate(r.reward.coins);
    return true;
  }, [attempt, s, me, gameHere, toast, reopen, today]);

  const value = useMemo<AppValue>(() => ({
    ...data, reminders, s, device, link, me, today, now, game, gameHere, still, dark, setSpace, toast, attempt, complete, reopen, edit,
  }), [data, reminders, s, device, link, me, today, now, game, gameHere, still, dark, setSpace, toast, attempt, complete, reopen, edit]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
