import { PARTS } from '../domain/appearance.ts';
import { findItem, SLOTS } from '../domain/catalog.ts';
import { formatShort, formatTime, formatWithYear, type ISODate, type ISOTime } from '../domain/dates.ts';
import { DomainError } from '../domain/errors.ts';
import { describeRule, sameRule } from '../domain/recurrence.ts';
import type { Character, Id, ReminderSpec, SavedLook, Task, TaskDraft, TaskList, TaskOccurrence, UserSettings, Wallet, Workspace } from '../domain/types.ts';
import type { Snooze } from '../services/reminders.ts';
import { checkDraft, type CompletionResult } from '../services/tasks.ts';
import { characterOf, dateOf, listOf, spaceOf, taskOf } from './shapes.ts';
import type * as wire from './wire.ts';

/** What is on the server now, for comparing. Null is a task that is gone, or that this person may no longer see. */
export interface Read {
  task(id: Id): Promise<wire.WholeTask | null>;
  /** With one space open. Without an id, or when this person is not in it, that is their own space. */
  state(space?: Id): Promise<wire.State>;
}

/** One field that differs: what the change says, and what is there now. */
export interface Row { name: string; yours: string; now: string }

export interface Look<A, V> {
  /** The change is there. The value is what the screen that asked still waits for. */
  done?: { value: V };
  /** What is there now, in words. With `rows`, it has to tell apart everything this change would write over: a difference is how the app knows that something is new. */
  now: string;
  rows?: Row[];
  /** The same change against what is there now, or null when it no longer makes sense. */
  again: A | null;
}

export interface Kind<A, R, V> {
  request(a: A): [method: string, path: string, body?: object];
  /** What it changes. Another change to any of these waits for it. */
  touches(a: A): string[];
  /** The change in words, to follow "Your change:". */
  words(a: A): string;
  value(answer: R, a: A): V;
  look(a: A, read: Read, sent: { who: Id; at: number }): Promise<Look<A, V>>;
}
const kind = <A, R, V>(k: Kind<A, R, V>): Kind<A, R, V> => k;

interface OnDate { date: Id; task: Id; title: string; version: number }
export interface ShownDates { date: ISODate | null; here: { date: ISODate; time: ISOTime } | null }
export interface Versions { task: number; occurrence: { id: Id; version: number } | null }
export interface Edited { task: Task; open: TaskOccurrence | null }

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const tidy = (s: string) => s.trim().replace(/\s+/g, ' ');
/** The same answers whatever order their parts came in. */
const sorted = (o: object) => JSON.stringify(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
const day = (date: string | null, time: string | null) => (date ? `${formatWithYear(date)}${time ? ` at ${formatTime(time)}` : ''}` : 'no date');
const at = (id: Id) => encodeURIComponent(id);
const GONE = 'That task is gone, or is no longer yours to see.';
const NO_DATE = 'That date is no longer on the schedule.';
const openIn = (w: wire.WholeTask) => w.dates.find((d) => d.status === 'open') ?? null;
const titleOf = (w: wire.WholeTask, d: wire.DateAnswer | null) => d?.record?.title ?? d?.override?.title ?? w.task.title;
const standing = (w: wire.WholeTask, d: wire.DateAnswer) => {
  const what = d.status === 'open' ? `is open, due ${day(d.dueDate, d.dueTime)}` : d.status === 'done' ? 'is finished' : 'was skipped';
  return `“${titleOf(w, d)}” ${what}.`;
};

const REMINDER = (r: ReminderSpec | null) => (!r ? 'None' : r.type === 'at-due' ? 'When it is due' : r.type === 'before' ? `${r.minutes} minutes before` : day(r.date, r.time));
const PRIORITY = ['None', 'Low', 'Medium', 'High'];

/** What a rule does in a month without its day, for the days where that matters. */
const shortMonths = (r: NonNullable<TaskDraft['recurrence']>) => {
  if (r.kind !== 'calendar' || (r.freq !== 'month' && r.freq !== 'year')) return '';
  const days = r.month ? (r.month.mode === 'dates' ? r.month.days : []) : [Number(r.start.slice(8))];
  return days.some((d) => d > 28) ? (r.shortMonth === 'skip' ? '. Skips a month that is too short' : '. Uses the last day of a month that is too short') : '';
};

type Fields = Pick<TaskDraft, 'title' | 'notes' | 'dueDate' | 'dueTime' | 'timezone' | 'reminder' | 'priority' | 'effort' | 'tags' | 'subtasks' | 'listId' | 'assigneeId' | 'recurrence'>;
const LABELS: [keyof Fields, string, (v: never, lists: readonly wire.ListAnswer[], members: readonly wire.Member[]) => string][] = [
  ['title', 'Name', (v: string) => v], ['notes', 'Notes', (v: string) => v || 'None'],
  ['recurrence', 'Repeats', (v: TaskDraft['recurrence']) => (v ? `${describeRule(v)}${shortMonths(v)}` : 'No')], ['dueDate', 'Due date', (v: string | null) => day(v, null)], ['dueTime', 'Time', (v: string | null) => (v ? formatTime(v) : 'None')],
  ['timezone', 'Time zone', (v: string) => v.replaceAll('_', ' ')], ['reminder', 'Reminder', REMINDER], ['listId', 'List', (v: string | null, lists) => (v ? lists.find((l) => l.id === v)?.name ?? 'A list that is gone' : 'Inbox')],
  ['assigneeId', 'Assigned to', (v: string | null, _l, members) => (v ? members.find((m) => m.userId === v)?.name ?? 'Someone who left' : 'Anyone')],
  ['subtasks', 'Steps', (v: { title: string }[]) => v.map((x) => x.title).join('; ') || 'None'], ['priority', 'Priority', (v: number) => PRIORITY[v]!], ['effort', 'Effort', (v: string) => v], ['tags', 'Tags', (v: string[]) => v.map((t) => `#${t}`).join(' ') || 'None'],
];
const unlike = (f: keyof Fields, a: Fields, b: Fields) => (f === 'recurrence' ? !sameRule(a.recurrence, b.recurrence) : f === 'reminder' ? sorted(a.reminder ?? {}) !== sorted(b.reminder ?? {})
  : f === 'subtasks' ? !same(a.subtasks.map((s) => [s.id, s.title]), b.subtasks.map((s) => [s.id, s.title])) : !same(a[f], b[f]));

/** Every field where the change and what is there now differ. */
async function differences(mine: Fields, now: Fields, which: readonly (keyof Fields)[], read: Read, space: Id): Promise<Row[]> {
  const differ = LABELS.filter(([f]) => which.includes(f) && unlike(f, mine, now));
  if (!differ.length) return [];
  const { lists, members } = (await read.state(space)).space;
  return differ.map(([f, name, say]) => ({ name, yours: say(mine[f] as never, lists, members), now: say(now[f] as never, lists, members) }));
}
const ONE_DATE = ['title', 'notes', 'priority', 'tags', 'effort', 'assigneeId', 'subtasks', 'dueDate', 'dueTime'] as const;

/** What the open date has of its own that an edit of every date would replace. The server decides this the same way. */
async function replaced(mine: Fields, whole: wire.WholeTask, open: wire.DateAnswer | null, read: Read): Promise<Row[]> {
  const task = taskOf(whole.task);
  if (!open) return [];
  const own = (open.override ?? {}) as Partial<Fields>, same = sameRule(task.recurrence, mine.recurrence), date = open.scheduledDate ?? open.dueDate, on = date ? ` on ${formatShort(date)}` : '';
  const lost = (Object.keys(own) as (keyof Fields)[]).filter((f) => (same || (f === 'assigneeId' && mine.recurrence) ? unlike(f, mine, task) : true));
  const rows = (await differences(mine, { ...mine, ...own }, lost, read, whole.task.workspaceId)).map((r) => ({ ...r, name: `${r.name}${on}` }));
  const moved = open.dueDate !== open.scheduledDate, retimed = open.dueTime !== task.dueTime;
  const time = (t: string | null) => (t ? formatTime(t) : 'None'), now = `Due ${day(open.dueDate, open.dueTime)}`;
  // A new schedule opens a new date. Turning repeats off keeps what the form says about the date.
  if (!same && moved && date) rows.push(...unequal([[`Moved from ${formatShort(date!)}`, mine.recurrence ? 'Back on the schedule' : `Due ${day(mine.dueDate, mine.dueTime)}`, now]]));
  else if (retimed && (!same || mine.dueTime !== task.dueTime || mine.timezone !== task.timezone)) rows.push(...unequal([[`Time${on}`, time(mine.dueTime), time(open.dueTime)]]));
  const steps = same ? [] : (own.subtasks ?? task.subtasks).filter((s) => open.doneSubtasks.includes(s.id));
  if (steps.length) rows.push({ name: `Finished steps${on}`, yours: 'None', now: steps.map((s) => s.title).join('; ') });
  return rows;
}

/** A finish, skip, or move: something about one date that only an open date allows. */
async function onDate<A extends OnDate, V>(a: A, read: Read, done: (d: wire.DateAnswer) => { value: V } | null): Promise<Look<A, V>> {
  const whole = await read.task(a.task);
  if (!whole) return { now: GONE, again: null };
  const d = whole.dates.find((x) => x.id === a.date);
  if (!d) return { now: NO_DATE, again: null };
  const value = done(d);
  return { ...(value ? { done: value } : {}), now: standing(whole, d), again: d.status === 'open' && !whole.task.archivedAt && !whole.task.deletedAt ? { ...a, version: d.version } : null };
}

/** Something about this person's own things, which one read shows. */
const own = <A, V>(a: A, now: string, done: boolean, value: V, again: A | null = a): Look<A, V> => ({ ...(done ? { done: { value } } : {}), now, again });
const itemName = (id: string | null) => (id && findItem(id)?.name) || 'That item';
const nameIn = (list: readonly { id: string; name: string }[], id: string) => list.find((x) => x.id === id)?.name ?? id;
/** A row for each pair that differs: its name, what the change says, and what is there now. */
const unequal = (pairs: [name: string, yours: string, now: string][]): Row[] => pairs.filter(([, yours, now]) => yours !== now).map(([name, yours, now]) => ({ name, yours, now }));
const onOff = (v: unknown) => (v ? 'On' : 'Off');
const SETTINGS: { [K in keyof UserSettings]: [name: string, say: (v: UserSettings[K]) => string] } = {
  theme: ['Theme', (v) => ({ system: 'Match device', light: 'Light', dark: 'Dark' })[v] ?? v], game: ['Character and rewards', onOff], reduceMotion: ['Reduce motion', onOff],
  allDayReminderTime: ['All-day tasks remind at', formatTime], browserNotifications: ['Notifications', onOff],
};
/** What putting an item on would put away: whatever is in its place, and in a second one it needs. */
const worn = (s: wire.State, slot: string, item: string | null): string => {
  const also = item ? findItem(item)?.alsoUses : undefined;
  return Object.entries(s.belongings.equipped).filter(([at, id]) => id && id !== item && (at === slot || (item && (at === also || findItem(id)?.alsoUses === slot)))).map(([, id]) => `the ${itemName(id!)}`).join(' and ');
};
/** One space as it is now, or null for someone who is not in it any more. */
const inSpace = async (id: Id, read: Read) => { const { space } = await read.state(id); return space.space.id === id ? space : null; };
const NO_SPACE = 'That space is gone, or you are no longer in it.';
const ROLES: Record<string, string> = { owner: 'the owner', admin: 'an admin', member: 'a member' };
const coins = (s: wire.State): Wallet => s.belongings.wallet;
const BELONGINGS = () => ['belongings'];

export const KINDS = {
  add: kind<{ space: Id; id: Id; draft: TaskDraft; shown: ShownDates }, wire.Saved, Edited>({
    request: (a) => ['POST', `/spaces/${at(a.space)}/tasks`, { id: a.id, draft: a.draft, shown: a.shown }],
    touches: (a) => [`task:${a.id}`],
    words: (a) => `Add “${tidy(a.draft.title)}”${a.draft.recurrence ? `, ${describeRule(a.draft.recurrence).toLowerCase()}` : a.shown.date ? `, due ${day(a.shown.date, a.draft.dueTime)}` : ''}${a.draft.notes ? `. Notes: ${a.draft.notes}` : ''}`,
    value: ({ task, open }) => ({ task: taskOf(task), open: open && dateOf(open) }),
    // The app picked the task's id, so finding it settles the question. Making it again keeps the id, and the server never adds one twice.
    async look(a, read) {
      const found = await read.task(a.id), open = found && openIn(found);
      return { ...(found ? { done: { value: { task: taskOf(found.task), open: open && dateOf(open) } } } : {}), now: 'It is not among your tasks.', again: a };
    },
  }),

  edit: kind<{ task: Id; was: string; draft: TaskDraft; scope: 'one' | 'series'; expect: Versions; shown?: ShownDates }, wire.Saved, Edited>({
    request: (a) => ['PATCH', `/tasks/${at(a.task)}`, { draft: a.draft, scope: a.scope, expect: a.expect, ...(a.shown ? { shown: a.shown } : {}) }],
    touches: (a) => [`task:${a.task}`],
    words: (a) => `Change “${a.was}”${a.scope === 'one' ? ' on one date' : ''}`,
    value: ({ task, open }) => ({ task: taskOf(task), open: open && dateOf(open) }),
    async look(a, read) {
      const whole = await read.task(a.task);
      let mine: TaskDraft;
      try { mine = checkDraft(a.draft); } catch (e) {
        if (!(e instanceof DomainError)) throw e;
        // The rules refuse these details, so no server saved them and none will. The words are still the person's to copy.
        const { title, notes } = a.draft;
        return { now: e.message, again: null, rows: [{ name: 'Name', yours: title, now: whole?.task.title ?? 'Gone' }, ...(notes ? [{ name: 'Notes', yours: notes, now: whole ? whole.task.notes || 'None' : 'Gone' }] : [])] };
      }
      const open = whole && openIn(whole);
      const all = Object.keys(mine) as (keyof Fields)[];
      if (!whole || whole.task.deletedAt) return { now: GONE, again: null, rows: [{ name: 'Name', yours: mine.title, now: 'Gone' }, ...(mine.notes ? [{ name: 'Notes', yours: mine.notes, now: 'Gone' }] : [])] };
      const versions = { task: whole.task.version, occurrence: open && { id: open.id, version: open.version } };
      const task = taskOf(whole.task), value = { task, open: open && dateOf(open) };
      if (a.scope === 'series') {
        const rows = await differences(mine, task, all, read, whole.task.workspaceId);
        return { ...(rows.length ? {} : { done: { value } }), rows: [...rows, ...(rows.length ? await replaced(mine, whole, open, read) : [])], now: `“${task.title}” is saved with other details.`, again: { ...a, expect: versions } };
      }
      const here = open && open.id === a.expect.occurrence?.id ? open : null;
      const now = here ? { ...task, ...(here.override as Partial<Fields> | null), dueDate: here.dueDate, dueTime: here.dueTime } : task;
      const rows = await differences(mine, now, ONE_DATE, read, whole.task.workspaceId);
      return { ...(here && !rows.length ? { done: { value } } : {}), rows, now: here ? `“${now.title}” is saved with other details on that date.` : 'That date is finished or gone.', again: here ? { ...a, expect: versions } : null };
    },
  }),

  finish: kind<OnDate, wire.Finished, CompletionResult>({
    request: (a) => ['POST', `/dates/${at(a.date)}/finish`, { version: a.version }],
    touches: (a) => [`task:${a.task}`],
    words: (a) => `Finish “${a.title}”`,
    value: ({ changed, reward, next }) => ({ changed, reward, next: next && dateOf(next) }),
    look: (a, read) => onDate(a, read, (d) => (d.status === 'done' ? { value: { changed: false, reward: { coins: 0, xp: 0 }, next: null } } : null)),
  }),

  skip: kind<OnDate, wire.Skipped, TaskOccurrence | null>({
    request: (a) => ['POST', `/dates/${at(a.date)}/skip`, { version: a.version }],
    touches: (a) => [`task:${a.task}`],
    words: (a) => `Skip one date of “${a.title}”`,
    value: ({ next }) => next && dateOf(next),
    look: async (a, read) => {
      const whole = await read.task(a.task);
      const open = whole && openIn(whole);
      return onDate(a, { ...read, task: async () => whole }, (d) => (d.status === 'skipped' ? { value: open && dateOf(open) } : null));
    },
  }),

  reopen: kind<Omit<OnDate, 'version'>, wire.Reopened, { returned: Wallet }>({
    request: (a) => ['POST', `/dates/${at(a.date)}/reopen`],
    touches: (a) => [`task:${a.task}`],
    words: (a) => `Reopen “${a.title}”`,
    value: (r) => r,
    async look(a, read) {
      const whole = await read.task(a.task), d = whole?.dates.find((x) => x.id === a.date);
      if (!whole || !d) return { now: whole ? NO_DATE : GONE, again: null };
      return { ...(d.status === 'open' ? { done: { value: { returned: { coins: 0, xp: 0 } } } } : {}), now: standing(whole, d), again: a };
    },
  }),

  move: kind<OnDate & { to: ISODate | null; time: ISOTime | null }, wire.Saved, void>({
    request: (a) => ['PUT', `/dates/${at(a.date)}/due`, { date: a.to, time: a.time, version: a.version }],
    touches: (a) => [`task:${a.task}`],
    words: (a) => `Move “${a.title}” to ${day(a.to, a.time)}`,
    value: () => undefined,
    look: (a, read) => onDate(a, read, (d) => (d.status === 'open' && d.dueDate === a.to && d.dueTime === (a.to ? a.time : null) ? { value: undefined } : null)),
  }),

  claim: kind<Omit<OnDate, 'version'> & { take: boolean }, wire.Saved, void>({
    request: (a) => [a.take ? 'PUT' : 'DELETE', `/dates/${at(a.date)}/claim`],
    touches: (a) => [`task:${a.task}`],
    words: (a) => (a.take ? `Take on “${a.title}”` : `Hand back “${a.title}”`),
    value: () => undefined,
    async look(a, read, { who }) {
      const { version: _v, ...found } = await onDate({ ...a, version: 1 }, read, () => null) as unknown as { version?: number } & Look<typeof a, void>;
      const whole = await read.task(a.task), d = whole?.dates.find((x) => x.id === a.date);
      const holder = d?.override?.assigneeId === undefined ? whole?.task.assigneeId : d.override.assigneeId;
      return { ...found, again: found.again && a, ...(d?.status === 'open' && (holder === who) === a.take ? { done: { value: undefined } } : {}) };
    },
  }),

  step: kind<Omit<OnDate, 'version'> & { step: Id; done: boolean; name: string }, wire.StepsDone, void>({
    request: (a) => ['PUT', `/dates/${at(a.date)}/steps/${at(a.step)}`, { done: a.done }],
    touches: (a) => [`task:${a.task}`],
    words: (a) => `Mark the step “${a.name}” as ${a.done ? 'done' : 'not done'} in “${a.title}”`,
    value: () => undefined,
    async look(a, read) {
      const whole = await read.task(a.task), d = whole?.dates.find((x) => x.id === a.date);
      if (!whole || !d) return { now: whole ? NO_DATE : GONE, again: null };
      const has = (d.override?.subtasks ?? whole.task.subtasks).some((s) => s.id === a.step);
      return { ...(has && d.doneSubtasks.includes(a.step) === a.done ? { done: { value: undefined } } : {}), now: has ? standing(whole, d) : 'That step is no longer on the task.', again: has && d.status === 'open' ? a : null };
    },
  }),

  copy: kind<{ task: Id; title: string }, wire.Saved, Task>({
    request: (a) => ['POST', `/tasks/${at(a.task)}/duplicate`],
    touches: (a) => [`task:${a.task}`],
    words: (a) => `Duplicate “${a.title}”`,
    value: ({ task }) => taskOf(task),
    // The server picks a copy's id, so it is found by its name, its maker, and when it was made.
    async look(a, read, { who, at: when }) {
      const whole = await read.task(a.task), state = await read.state(whole?.task.workspaceId);
      const named = whole ? state.space.tasks.filter((t) => t.title === whole.task.title && !t.deletedAt) : [];
      const made = named.find((t) => t.id !== a.task && t.createdBy === who && t.createdAt >= when);
      return { ...(made ? { done: { value: taskOf(made) } } : {}), now: whole ? `You have ${named.length === 1 ? 'one task' : `${named.length} tasks`} called “${whole.task.title}”.` : GONE, again: whole ? a : null };
    },
  }),

  put: kind<{ task: Id; title: string; state: 'active' | 'archived' | 'deleted' }, wire.Saved, void>({
    request: (a) => ['PUT', `/tasks/${at(a.task)}/state`, { state: a.state }],
    touches: (a) => [`task:${a.task}`],
    words: (a) => `${{ active: 'Restore', archived: 'Archive', deleted: 'Delete' }[a.state]} “${a.title}”`,
    value: () => undefined,
    async look(a, read) {
      const whole = await read.task(a.task);
      if (!whole) return { now: GONE, again: null };
      const now = whole.task.deletedAt ? 'deleted' : whole.task.archivedAt ? 'archived' : 'active';
      return { ...(now === a.state ? { done: { value: undefined } } : {}), now: `“${whole.task.title}” is ${now === 'active' ? 'among your tasks' : now}.`, again: a };
    },
  }),

  me: kind<{ patch: { name?: string; timezone?: string; settings?: Partial<UserSettings> } }, wire.Me, void>({
    request: (a) => ['PATCH', '/me', a.patch],
    touches: () => ['me'],
    words: (a) => (a.patch.name !== undefined ? `Change your name to “${tidy(a.patch.name)}”` : a.patch.timezone ? `Set your time zone to ${a.patch.timezone.replaceAll('_', ' ')}` : 'Change a setting'),
    value: () => undefined,
    async look(a, read) {
      const { me } = await read.state(), { name, timezone, settings = {} } = a.patch;
      const done = (name === undefined || me.name === tidy(name)) && (timezone === undefined || me.timezone === timezone) && Object.entries(settings).every(([k, v]) => me.settings[k] === v);
      const found = own(a, name !== undefined ? `Your name is “${me.name}”.` : timezone ? `Your time zone is ${me.timezone.replaceAll('_', ' ')}.` : 'It has another value.', done, undefined);
      const rows = unequal([
        ...(name === undefined ? [] : [['Name', tidy(name), me.name] as [string, string, string]]), ...(timezone === undefined ? [] : [['Time zone', timezone.replaceAll('_', ' '), me.timezone.replaceAll('_', ' ')] as [string, string, string]]),
        ...(Object.keys(settings) as (keyof UserSettings)[]).map((k): [string, string, string] => { const [label, say] = SETTINGS[k] as [string, (v: unknown) => string]; return [label, say(settings[k]), say(me.settings[k])]; }),
      ]);
      return { ...found, rows };
    },
  }),

  character: kind<{ name: string; pronouns: string; appearance: object }, wire.CharacterAnswer, Character>({
    request: (a) => ['PUT', '/me/character', a],
    touches: () => ['character'],
    words: (a) => `Save your character “${tidy(a.name)}”`,
    value: (c) => characterOf('', c),
    async look(a, read) {
      const { character: c, me } = await read.state();
      const done = !!c && c.name === tidy(a.name) && c.pronouns === tidy(a.pronouns) && sorted(c.appearance) === sorted(a.appearance);
      // Someone may have changed one part of it since, so every part that differs is named.
      const mine = a.appearance as Record<string, string>, theirs = (c?.appearance ?? {}) as Record<string, string>;
      const rows = c ? unequal([['Name', tidy(a.name), c.name], ['Pronouns', tidy(a.pronouns) || 'None', c.pronouns || 'None'], ...PARTS.map(([part, name, list]): [string, string, string] => [name, nameIn(list, mine[part] ?? 'None'), nameIn(list, theirs[part] ?? 'None')])]) : [];
      return { ...own<typeof a, Character>(a, c ? `Your character is “${c.name}”, with another look or name.` : 'You have no character yet.', false, undefined as never), rows, ...(done ? { done: { value: characterOf(me.id, c) } } : {}) };
    },
  }),

  look: kind<{ name: string; items: SavedLook['items']; had: Id[] }, wire.CharacterAnswer, void>({
    request: (a) => ['POST', '/me/looks', { name: a.name, items: a.items }],
    touches: () => ['character'],
    words: (a) => `Save the look ${tidy(a.name) ? `“${tidy(a.name)}”` : 'you were wearing'}`,
    value: () => undefined,
    async look(a, read) {
      const looks = (await read.state()).character?.looks ?? [], worn = Object.fromEntries(Object.entries(a.items).filter(([, v]) => v));
      const done = looks.some((l) => !a.had.includes(l.id) && sorted(l.items) === sorted(worn));
      return own(a, looks.length ? `Your saved looks are ${looks.map((l) => `“${l.name}”`).join(', ')}.` : 'You have no saved looks.', done, undefined);
    },
  }),

  unlook: kind<{ id: Id; name: string }, wire.CharacterAnswer | null, void>({
    request: (a) => ['DELETE', `/me/looks/${at(a.id)}`],
    touches: () => ['character'],
    words: (a) => `Remove the look “${a.name}”`,
    value: () => undefined,
    look: async (a, read) => own(a, 'That look is still saved.', !(await read.state()).character?.looks.some((l) => l.id === a.id), undefined),
  }),

  space: kind<{ space: Id; patch: { name?: string; plain?: boolean } }, wire.SpaceAnswer, void>({
    request: (a) => ['PATCH', `/spaces/${at(a.space)}`, a.patch],
    touches: (a) => [`space:${a.space}`],
    words: (a) => (a.patch.name !== undefined ? `Rename a space to “${tidy(a.patch.name)}”` : 'Change what a space shows'),
    value: () => undefined,
    async look(a, read) {
      const x = (await read.state()).spaces.find((s) => s.id === a.space);
      return own(a, x ? `That space is called “${x.name}”. It shows ${x.plain ? 'tasks only' : 'characters and coins too'}.` : 'That space is gone.', !!x && (a.patch.name === undefined || x.name === tidy(a.patch.name)) && (a.patch.plain === undefined || x.plain === a.patch.plain), undefined, x ? a : null);
    },
  }),

  list: kind<{ space: Id; id: Id | null; name: string; color: string; icon: string; had: Id[] }, wire.ListAnswer, TaskList>({
    request: (a) => [a.id ? 'PATCH' : 'POST', a.id ? `/lists/${at(a.id)}` : `/spaces/${at(a.space)}/lists`, { name: a.name, color: a.color, icon: a.icon }],
    touches: (a) => [a.id ? `list:${a.id}` : 'lists'],
    words: (a) => `${a.id ? 'Change' : 'Create'} the list “${tidy(a.name)}”`,
    value: listOf,
    async look(a, read) {
      const open = await inSpace(a.space, read);
      if (!open) return { now: NO_SPACE, again: null };
      const { lists } = open, now = a.id ? lists.filter((l) => l.id === a.id) : lists.filter((l) => !a.had.includes(l.id));
      const made = now.find((l) => l.name === tidy(a.name) && l.color === a.color && l.icon === a.icon), was = a.id ? now[0] : undefined;
      const rows = was ? unequal([['Name', tidy(a.name), was.name], ['Color', a.color, was.color], ['Icon', a.icon, was.icon]]) : [];
      return { ...(made ? { done: { value: listOf(made) } } : {}), rows, now: a.id && !now.length ? 'That list is gone.' : lists.length ? `Your lists are ${lists.map((l) => `“${l.name}”`).join(', ')}.` : 'You have no lists.', again: a.id && !now.length ? null : a };
    },
  }),

  unlist: kind<{ space?: Id; id: Id; name: string }, wire.Done, void>({
    request: (a) => ['DELETE', `/lists/${at(a.id)}`],
    touches: (a) => [`list:${a.id}`],
    words: (a) => `Remove the list “${a.name}”`,
    value: () => undefined,
    async look(a, read) {
      const { lists, tasks } = (await read.state(a.space)).space, l = lists.find((x) => x.id === a.id), n = tasks.filter((t) => t.listId === a.id && !t.deletedAt).length;
      return own(a, l ? `The list “${l.name}” is still there${n ? `, with ${n === 1 ? 'one task that would move' : `${n} tasks that would move`} to the inbox` : ''}.` : 'That list is gone.', !l, undefined);
    },
  }),

  open: kind<{ name: string; kind: string; plain: boolean; had: Id[] }, wire.SpaceAnswer, Workspace>({
    request: (a) => ['POST', '/spaces', { name: a.name, kind: a.kind, plain: a.plain }],
    touches: () => ['spaces'],
    words: (a) => `Create the space “${tidy(a.name)}”`,
    value: spaceOf,
    async look(a, read) {
      const { spaces } = await read.state(), made = spaces.find((s) => !a.had.includes(s.id) && s.role === 'owner' && s.kind === a.kind && s.name === tidy(a.name));
      return { ...(made ? { done: { value: spaceOf(made) } } : {}), now: `Your spaces are ${spaces.map((s) => `“${s.name}”`).join(', ')}.`, again: a };
    },
  }),

  close: kind<{ space: Id; name: string }, wire.Done, void>({
    request: (a) => ['DELETE', `/spaces/${at(a.space)}`],
    touches: (a) => [`space:${a.space}`],
    words: (a) => `Delete the space “${a.name}”`,
    value: () => undefined,
    async look(a, read) {
      const open = await inSpace(a.space, read);
      return own(a, open ? `“${open.space.name}” is still there, with ${open.members.length === 1 ? 'only you' : `${open.members.length} people`} in it.` : NO_SPACE, !open, undefined, open?.me.role === 'owner' ? a : null);
    },
  }),

  invite: kind<{ space: Id; in: string; username: string }, wire.Invited, void>({
    request: (a) => ['POST', `/spaces/${at(a.space)}/invitations`, { username: a.username }],
    touches: (a) => [`invite:${a.space}:${a.username.trim().toLowerCase()}`],
    words: (a) => `Invite ${a.username.trim()} to “${a.in}”`,
    value: () => undefined,
    async look(a, read) {
      const open = await inSpace(a.space, read), who = a.username.trim().toLowerCase(), waits = !!open?.invited.some((x) => x.username === who);
      return own(a, !open ? NO_SPACE : waits ? `An invitation for ${who} is waiting.` : `No invitation for ${who} is waiting.`, waits, undefined, open && open.me.role !== 'member' ? a : null);
    },
  }),

  uninvite: kind<{ space: Id; id: Id; username: string }, wire.Done, void>({
    request: (a) => ['DELETE', `/invitations/${at(a.id)}`],
    touches: (a) => [`invitation:${a.id}`],
    words: (a) => `Cancel the invitation for ${a.username}`,
    value: () => undefined,
    async look(a, read) {
      const open = await inSpace(a.space, read), waits = !!open?.invited.some((x) => x.id === a.id);
      return own(a, waits ? `The invitation for ${a.username} is still waiting.` : 'That invitation is not waiting any more. It was cancelled, answered, or ran out.', !waits, undefined, waits ? a : null);
    },
  }),

  answer: kind<{ id: Id; space: Id; name: string; accept: boolean }, wire.CameIn, void>({
    request: (a) => ['PUT', `/invitations/${at(a.id)}`, { accept: a.accept }],
    touches: (a) => [`invitation:${a.id}`],
    words: (a) => `${a.accept ? 'Join' : 'Turn down'} “${a.name}”`,
    value: () => undefined,
    async look(a, read) {
      const s = await read.state(), waits = s.invitations.some((x) => x.id === a.id), inside = s.spaces.some((x) => x.id === a.space);
      return own(a, inside ? `You are in “${a.name}”.` : waits ? `The invitation to “${a.name}” is still waiting.` : `You are not in “${a.name}”, and its invitation is gone.`, a.accept ? inside : !waits && !inside, undefined, waits ? a : null);
    },
  }),

  role: kind<{ space: Id; person: Id; name: string; role: 'admin' | 'member' }, wire.Done, void>({
    request: (a) => ['PATCH', `/spaces/${at(a.space)}/members/${at(a.person)}`, { role: a.role }],
    touches: (a) => [`member:${a.space}:${a.person}`],
    words: (a) => `Make ${a.name} ${ROLES[a.role]}`,
    value: () => undefined,
    async look(a, read) {
      const open = await inSpace(a.space, read), m = open?.members.find((x) => x.userId === a.person);
      return own(a, !open ? NO_SPACE : m ? `${m.name} is ${ROLES[m.role]}.` : `${a.name} is not in this space any more.`, m?.role === a.role, undefined, m && m.role !== 'owner' && open!.me.role === 'owner' ? a : null);
    },
  }),

  handover: kind<{ space: Id; in: string; person: Id; name: string }, wire.Done, void>({
    request: (a) => ['PUT', `/spaces/${at(a.space)}/owner`, { person: a.person }],
    touches: (a) => [`space:${a.space}`, `member:${a.space}:${a.person}`],
    words: (a) => `Make ${a.name} the owner of “${a.in}”`,
    value: () => undefined,
    async look(a, read) {
      const open = await inSpace(a.space, read), m = open?.members.find((x) => x.userId === a.person), now = open?.members.find((x) => x.role === 'owner');
      return own(a, !open ? NO_SPACE : m ? `The owner is ${now?.name ?? 'someone else'}.` : `${a.name} is not in this space any more.`, m?.role === 'owner', undefined, m && open!.me.role === 'owner' ? a : null);
    },
  }),

  part: kind<{ space: Id; in: string; person: Id; name: string; me: boolean }, wire.Done, void>({
    request: (a) => ['DELETE', `/spaces/${at(a.space)}/members/${at(a.person)}`],
    touches: (a) => [`member:${a.space}:${a.person}`],
    words: (a) => (a.me ? `Leave “${a.in}”` : `Remove ${a.name} from “${a.in}”`),
    value: () => undefined,
    async look(a, read) {
      const open = await inSpace(a.space, read), there = open?.members.find((x) => x.userId === a.person);
      // Someone who is out cannot see who is left, which only says that a wish to leave came true.
      return own(a, !open ? NO_SPACE : there ? `${a.me ? 'You are' : `${there.name} is`} still in “${open.space.name}”.` : `${a.name} is not in “${open.space.name}” any more.`, a.me ? !open : !!open && !there, undefined, there && there.role !== 'owner' && (a.me || open!.me.role !== 'member') ? a : null);
    },
  }),

  buy: kind<{ item: Id; use: boolean }, wire.Belongings, { replayed: boolean; wallet: Wallet }>({
    request: (a) => ['POST', '/me/purchases', { itemId: a.item, use: a.use }],
    touches: BELONGINGS,
    words: (a) => `Buy the ${itemName(a.item)}`,
    value: (b) => ({ replayed: false, wallet: b.wallet }),
    async look(a, read) {
      const s = await read.state();
      const slot = findItem(a.item)?.slot, on = a.use && slot ? worn(s, slot, a.item) : '';
      return own(a, `You do not own it. You have ${coins(s).coins} coins.${on ? ` You are using ${on}.` : ''}`, s.belongings.inventory.some((i) => i.itemId === a.item), { replayed: true, wallet: coins(s) });
    },
  }),

  wear: kind<{ slot: string; item: Id | null }, wire.Worn, Id[]>({
    request: (a) => ['PUT', `/me/equipment/${at(a.slot)}`, { itemId: a.item }],
    touches: BELONGINGS,
    words: (a) => (a.item ? `Put on the ${itemName(a.item)}` : 'Put something away'),
    value: (w) => w.removed,
    async look(a, read) {
      const s = await read.state(), now = worn(s, a.slot, a.item);
      return own(a, now ? `You are using ${now}.` : 'Nothing is in that place.', (s.belongings.equipped[a.slot] ?? null) === a.item, []);
    },
  }),

  outfit: kind<{ items: Partial<{ [slot: string]: Id | null }> }, wire.Belongings, void>({
    request: (a) => ['PUT', '/me/equipment', { items: a.items }],
    touches: BELONGINGS,
    words: () => 'Change your outfit',
    value: () => undefined,
    async look(a, read) {
      const { equipped } = (await read.state()).belongings;
      const wanted = Object.fromEntries(Object.entries(a.items).filter(([, v]) => v));
      const item = (id: string | null | undefined) => (id ? findItem(id)?.name ?? `That item (${id})` : 'Nothing');
      const rows = unequal(SLOTS.map(({ id, name }) => [name, item(wanted[id]), item(equipped[id])]));
      return { ...own(a, 'You are wearing something else.', sorted(wanted) === sorted(equipped), undefined), rows };
    },
  }),

  place: kind<{ item: Id; on: boolean }, wire.Belongings, void>({
    request: (a) => ['PUT', `/me/garden/${at(a.item)}`, { placed: a.on }],
    touches: BELONGINGS,
    words: (a) => (a.on ? `Put the ${itemName(a.item)} in the garden` : `Take the ${itemName(a.item)} out of the garden`),
    value: () => undefined,
    look: async (a, read) => own(a, a.on ? 'It is not in the garden.' : 'It is in the garden.', (await read.state()).belongings.placed.includes(a.item) === a.on, undefined),
  }),

  petname: kind<{ item: Id; name: string }, wire.Belongings, void>({
    request: (a) => ['PUT', `/me/pets/${at(a.item)}`, { name: a.name }],
    touches: BELONGINGS,
    words: (a) => `Name your pet “${tidy(a.name)}”`,
    value: () => undefined,
    async look(a, read) {
      const now = (await read.state()).belongings.inventory.find((i) => i.itemId === a.item)?.nickname ?? null;
      return own(a, now ? `Your pet is called “${now}”.` : 'Your pet has no name.', now === (tidy(a.name) || null), undefined);
    },
  }),

  coat: kind<{ item: Id; coat: string }, wire.Belongings, void>({
    request: (a) => ['PUT', `/me/pets/${at(a.item)}/coat`, { coat: a.coat }],
    touches: BELONGINGS,
    words: (a) => `Change the coat of your ${itemName(a.item)}`,
    value: () => undefined,
    async look(a, read) {
      const pet = (await read.state()).belongings.inventory.find((i) => i.itemId === a.item);
      return own(a, pet?.coat ? `Its coat is ${nameIn(findItem(a.item)?.coats ?? [], pet.coat)}.` : pet ? 'It has its first coat.' : `You do not own the ${itemName(a.item)}.`, pet?.coat === a.coat, undefined);
    },
  }),

  snooze: kind<{ date: Id; how: Snooze; title: string }, wire.Done, void>({
    request: (a) => ['POST', `/reminders/${at(a.date)}/snooze`, { how: a.how }],
    touches: (a) => [`reminder:${a.date}`],
    words: (a) => `Snooze the reminder for “${a.title}”`,
    value: () => undefined,
    look: async (a, read) => own(a, 'It is still waiting under the bell.', !(await read.state()).reminders.some((r) => r.id === a.date), undefined),
  }),

  dismiss: kind<{ date: Id; title: string }, wire.Done, void>({
    request: (a) => ['POST', `/reminders/${at(a.date)}/dismiss`],
    touches: (a) => [`reminder:${a.date}`],
    words: (a) => `Dismiss the reminder for “${a.title}”`,
    value: () => undefined,
    look: async (a, read) => own(a, 'It is still waiting under the bell.', !(await read.state()).reminders.some((r) => r.id === a.date), undefined),
  }),
};

export type KindName = keyof typeof KINDS;
export type Args<K extends KindName> = (typeof KINDS)[K] extends Kind<infer A, infer _R, infer _V> ? A : never;
export type Value<K extends KindName> = (typeof KINDS)[K] extends Kind<infer _A, infer _R, infer V> ? V : never;
export type AnyKind = Kind<unknown, unknown, unknown>;
export const kindOf = (name: string): AnyKind | null => (Object.hasOwn(KINDS, name) ? (KINDS[name as KindName] as unknown as AnyKind) : null);
