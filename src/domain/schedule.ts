import { addDays, addWithin, localParts, toInstant, type ISODate, type ISOTime } from './dates.ts';
import { calendarDates, dateAfter, firstDate, followingDate, type RecurrenceRule } from './recurrence.ts';
import type { Id, Membership, Reminder, Task, TaskOccurrence, User } from './types.ts';

/**
 * One id per date per schedule revision. The first revision keeps the short
 * form: `task@once`, `task@2027-01-19`, `task@#4`. Later ones carry their
 * number, `task@r2:2027-01-19`, so a new schedule can never land on a record
 * an old one already settled.
 */
export function occurrenceId(task: Pick<Task, 'id' | 'recurrence' | 'revision'>, date: ISODate | null, position: number): Id {
  const which = !task.recurrence ? 'once' : task.recurrence.kind === 'calendar' ? date : `#${position}`;
  return `${task.id}@${task.revision > 1 ? `r${task.revision}:` : ''}${which}`;
}

export function makeOccurrence(task: Task, date: ISODate | null, position: number): TaskOccurrence {
  return {
    id: occurrenceId(task, date, position),
    taskId: task.id,
    workspaceId: task.workspaceId,
    revision: task.revision,
    position,
    version: 1,
    scheduledDate: date,
    dueDate: date,
    dueTime: date ? task.dueTime : null,
    status: 'open',
    override: null,
    doneSubtasks: [],
    settledAt: null,
    settledBy: null,
    completions: 0,
    successorId: null,
    record: null,
  };
}

export const firstOccurrence = (task: Task): TaskOccurrence =>
  makeOccurrence(task, task.recurrence ? firstDate(task.recurrence) : task.dueDate, 1);

/** Where a copy of a task opens. A series already under way carries on from today, not from its first date. */
export function copyOccurrence(task: Task, today: ISODate): TaskOccurrence {
  const rule = task.recurrence;
  if (!rule || rule.start >= today) return firstOccurrence(task);
  const date = rule.kind === 'calendar' ? calendarDates(rule, 1, today)[0] : rule.end.type === 'until' && rule.end.date < today ? null : today;
  return date ? makeOccurrence(task, date, 1) : firstOccurrence(task);
}

/** Who a date is assigned to, with a one-date change taking priority. */
export const assigneeOf = (task: Pick<Task, 'assigneeId'>, occ: Pick<TaskOccurrence, 'override'>): Id | null =>
  occ.override?.assigneeId === undefined ? task.assigneeId : occ.override.assigneeId;

/**
 * The calendar day that counts as "today" when a date is settled. A fixed
 * schedule with a time lives in its own zone, so it uses that zone's day. An
 * all-day task or one counted from completion uses the day where the person is.
 */
export function settlingDay(task: Pick<Task, 'recurrence' | 'dueTime' | 'timezone'>, user: Pick<User, 'timezone'>, now: number): ISODate {
  return localParts(now, task.recurrence?.kind === 'calendar' && task.dueTime ? task.timezone : user.timezone).date;
}

/** The occurrence that follows a settled one, or null when nothing follows. `taken` holds dates an earlier schedule already settled. */
export function nextOccurrence(task: Task, settled: TaskOccurrence, on: ISODate, how: 'done' | 'skipped', taken: ReadonlySet<ISODate | null> = new Set()): TaskOccurrence | null {
  const rule = task.recurrence;
  if (!rule || !settled.scheduledDate) return null;
  let date = followingDate(rule, { scheduled: settled.scheduledDate, on, how, position: settled.position });
  while (date && rule.kind === 'calendar' && taken.has(date)) date = dateAfter(rule, date);
  return date ? makeOccurrence(task, date, settled.position + 1) : null;
}

/**
 * Where a new schedule begins, given what is already settled. With no history
 * it is the rule's first date. After that, a fixed schedule picks up today or
 * later on a date nobody has settled. One counted from completion keeps a start
 * date still ahead, and otherwise counts from the last time it was finished.
 */
export function openingDate(rule: RecurrenceRule, settled: readonly TaskOccurrence[], today: ISODate, zone: string): ISODate | null {
  if (!settled.length) return firstDate(rule);
  const taken = new Set(settled.map((o) => o.scheduledDate));
  if (rule.kind === 'calendar') {
    let date = calendarDates(rule, 1, rule.start > today ? rule.start : today)[0] ?? null;
    while (date && taken.has(date)) date = dateAfter(rule, date);
    return date;
  }
  const last = localParts(Math.max(...settled.map((o) => o.settledAt ?? 0)), zone).date;
  if (rule.start > last && !taken.has(rule.start)) return rule.start;
  const next = addWithin(last, rule.interval, rule.unit);
  if (!next) return null;
  const date = next > today ? next : today;
  return rule.end.type === 'until' && date > rule.end.date ? null : date;
}

/**
 * Where a due date falls on the viewer's own calendar. All-day dates stay
 * exactly as written. Timed tasks are converted from the zone they were set in.
 */
export function dueFor(viewerZone: string, taskZone: string, date: ISODate | null, time: ISOTime | null): { date: ISODate; time: ISOTime | null } | null {
  if (!date) return null;
  if (!time || viewerZone === taskZone) return { date, time };
  return localParts(toInstant(date, time, taskZone), viewerZone);
}

/** Who hears about a date: its assignee, or whoever added it. If they have left the space, its owner does. */
export function recipientOf(task: Task, occ: TaskOccurrence, members: readonly Pick<Membership, 'userId' | 'role'>[]): Id | null {
  const here = new Set(members.map((m) => m.userId));
  return [assigneeOf(task, occ), task.createdBy, members.find((m) => m.role === 'owner')?.userId].find((x) => x && here.has(x)) ?? null;
}

/** The most missed dates worth counting. Lists show this many as "400+". */
export const MISSED_LIMIT = 400;

/** Scheduled dates after this one that have also come up on the viewer's calendar, today included. */
export function missedSince(task: Task, occ: TaskOccurrence, today: ISODate, viewerZone: string): number {
  if (task.recurrence?.kind !== 'calendar' || !occ.scheduledDate || occ.scheduledDate > today) return 0;
  // Zones can sit more than a day apart, so look past today and keep what the viewer sees as today or earlier.
  return calendarDates(task.recurrence, MISSED_LIMIT, addDays(occ.scheduledDate, 1), addDays(today, 2))
    .filter((d) => dueFor(viewerZone, task.timezone, d, task.dueTime)!.date <= today).length;
}

/**
 * Instant a reminder should appear, or null when the task has no reminder or no
 * date. A time of day belongs to the task's zone. An all-day task has none, so
 * it uses the recipient's own zone and preferred hour.
 */
export function reminderTime(task: Task, occ: TaskOccurrence, who: Pick<User, 'timezone' | 'settings'>): number | null {
  const r = task.reminder;
  if (!r) return null;
  if (r.type === 'exact') return toInstant(r.date, r.time, task.timezone);
  if (!occ.dueDate) return null;
  const due = occ.dueTime ? toInstant(occ.dueDate, occ.dueTime, task.timezone) : toInstant(occ.dueDate, who.settings.allDayReminderTime, who.timezone);
  return r.type === 'at-due' ? due : due - r.minutes * 60_000;
}

export function makeReminder(task: Task, occ: TaskOccurrence, who: User): Reminder | null {
  const dueAt = reminderTime(task, occ, who);
  if (dueAt === null) return null;
  return { id: occ.id, taskId: task.id, workspaceId: task.workspaceId, userId: who.id, dueAt, fireAt: dueAt, status: 'scheduled', deliveredAt: null, attempts: 0, holdUntil: null };
}
