import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Meta } from '../data/db.ts';
import { localParts, type ISODate } from '../domain/dates.ts';
import { DomainError } from '../domain/errors.ts';
import { levelFor } from '../domain/rewards.ts';
import type { Character, Id, User } from '../domain/types.ts';
import { openRows, type SpaceSnapshot, type TaskRow } from '../domain/views.ts';
import type { Services } from '../services/index.ts';
import type { PartyMember, SpaceSummary } from '../services/people.ts';
import type { DueReminder } from '../services/reminders.ts';
import type { Belongings } from '../services/shop.ts';
import { formatShort } from '../domain/dates.ts';
import { browserChannel } from './notify.ts';
import { celebrate } from './events.ts';

export interface AppData {
  session: Meta;
  user: User;
  character: Character | null;
  belongings: Belongings;
  spaces: (SpaceSummary & { dueToday: number })[];
  space: SpaceSnapshot;
  party: PartyMember[];
  reminders: DueReminder[];
}

export interface Toast { id: number; text: string; tone: 'plain' | 'reward' | 'error'; action?: { label: string; run: () => void } }

interface AppValue extends AppData {
  s: Services;
  me: Id;
  today: ISODate;
  now: number;
  game: boolean;
  still: boolean;
  dark: boolean;
  setSpace: (id: Id) => void;
  toast: (text: string, opts?: Partial<Omit<Toast, 'id' | 'text'>>) => void;
  /** Run an action and turn a broken rule into a message. Returns undefined when it failed. */
  attempt: <T>(work: () => Promise<T>) => Promise<T | undefined>;
  complete: (row: TaskRow) => Promise<void>;
  reopen: (row: TaskRow) => Promise<void>;
  edit: (what: EditTarget | null) => void;
}

export type EditTarget = { kind: 'row'; key: Id } | { kind: 'task'; taskId: Id } | { kind: 'new'; draft?: Partial<import('../domain/types.ts').TaskDraft> };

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

export async function loadApp(s: Services, wanted: Id | null): Promise<AppData | null> {
  const session = await s.session.current();
  if (!session) return null;
  const me = session.actorId;
  const [user, character, belongings, summaries] = await Promise.all([s.people.user(me), s.people.character(me), s.shop.belongings(me), s.people.spaces(me)]);
  if (!user || !summaries.length) return null;
  const today = localParts(s.clock.now(), user.timezone).date;
  const snapshots = await Promise.all(summaries.map((x) => s.tasks.space(me, x.id)));
  const spaces = summaries.map((x, i) => ({ ...x, dueToday: openRows(snapshots[i]!, today).filter((r) => r.due && r.due.date <= today && !r.locked).length }));
  const at = Math.max(0, summaries.findIndex((x) => x.id === wanted));
  const space = snapshots[at]!;
  const [party, reminders] = await Promise.all([
    space.space.kind === 'personal' || space.space.plain ? [] : s.people.party(me, space.space.id), s.reminders.due(me),
  ]);
  return { session, user, character: character ?? null, belongings, spaces, space, party, reminders };
}

/** Load once, then again after every change here or in another tab. */
export function useAppData(s: Services, version: number) {
  const [spaceId, setSpaceId] = useState<Id | null>(() => localStorage.getItem(SPACE_KEY));
  const [data, setData] = useState<AppData | null | 'loading'>('loading');
  useEffect(() => {
    let live = true;
    loadApp(s, spaceId).then((d) => { if (live) setData(d); }, (e) => { console.error(e); if (live) setData(null); });
    return () => { live = false; };
  }, [s, spaceId, version]);
  const setSpace = useCallback((id: Id) => { localStorage.setItem(SPACE_KEY, id); setSpaceId(id); }, []);
  return { data, setSpace };
}

export function AppProvider({ s, data, setSpace, edit, children }: { s: Services; data: AppData; setSpace: (id: Id) => void; edit: AppValue['edit']; children: (toasts: { list: Toast[]; drop: (id: number) => void }) => ReactNode }) {
  const me = data.session.actorId;
  const [now, setNow] = useState(() => s.clock.now());
  const [reminders, setReminders] = useState(data.reminders);
  useEffect(() => setReminders(data.reminders), [data.reminders]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);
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

  const drop = useCallback((id: number) => setToasts((l) => l.filter((t) => t.id !== id)), []);
  const toast = useCallback<AppValue['toast']>((text, opts = {}) => {
    const id = nextId.current++;
    setToasts((l) => [...l.slice(-1), { id, text, tone: 'plain', ...opts }]);
    setTimeout(() => drop(id), opts.action ? 9000 : 5000);
  }, [drop]);

  const attempt = useCallback<AppValue['attempt']>(async (work) => {
    try { return await work(); } catch (e) {
      if (!(e instanceof DomainError)) console.error(e);
      toast(e instanceof DomainError ? e.message : 'That did not save. Try again.', { tone: 'error' });
      return undefined;
    }
  }, [toast]);

  // Reminders are checked while the page is open. Nothing runs once it closes.
  useEffect(() => {
    const tick = () => {
      setNow(s.clock.now());
      const same = (a: DueReminder[], b: DueReminder[]) => a.map((r) => r.reminder.id).join() === b.map((r) => r.reminder.id).join();
      void s.reminders.due(me).then((due) => setReminders((old) => (same(old, due) ? old : due)));
      if (settings.browserNotifications) void s.reminders.deliver(me, browserChannel);
    };
    tick();
    const t = setInterval(tick, 15_000);
    const seen = () => { if (!document.hidden) tick(); };
    document.addEventListener('visibilitychange', seen);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', seen); };
  }, [s, me, settings.browserNotifications]);

  const game = settings.game;
  const reopen = useCallback(async (row: TaskRow) => {
    const r = await attempt(() => s.tasks.reopen(me, row.key));
    if (r) toast(game && !data.space.space.plain && r.returned.coins ? `Reopened. ${r.returned.coins} coins and ${r.returned.xp} XP returned.` : 'Reopened.');
  }, [attempt, s, me, toast, game, data.space.space.plain]);

  const complete = useCallback(async (row: TaskRow) => {
    const r = await attempt(() => s.tasks.complete(me, row.key));
    if (!r?.changed) return;
    const parts = [`Finished “${row.title.length > 48 ? `${row.title.slice(0, 46)}…` : row.title}”.`];
    if (game && !data.space.space.plain) parts.push(`+${r.reward.coins} coins, +${r.reward.xp} XP.`);
    if (game && !data.space.space.plain && r.leveledTo) parts.push(`You reached level ${r.leveledTo}, ${levelFor(data.belongings.wallet.xp + r.reward.xp).title}.`);
    if (r.next?.dueDate) parts.push(`Next: ${formatShort(r.next.dueDate, today)}.`);
    toast(parts.join(' '), { tone: 'reward', action: { label: 'Undo', run: () => void reopen(row) } });
    if (game) celebrate(r.reward.coins);
  }, [attempt, s, me, game, toast, reopen, today, data]);

  const value = useMemo<AppValue>(() => ({
    ...data, reminders, s, me, today, now, game, still, dark, setSpace, toast, attempt, complete, reopen, edit,
  }), [data, reminders, s, me, today, now, game, still, dark, setSpace, toast, attempt, complete, reopen, edit]);
  return <Ctx.Provider value={value}>{children({ list: toasts, drop })}</Ctx.Provider>;
}
