import { addDays, localParts, type ISODate, type ISOTime } from './dates.ts';
import { holderOf, refusal, type Standing } from './permissions.ts';
import { calendarDates } from './recurrence.ts';
import { assigneeOf, dueFor, missedSince } from './schedule.ts';
import type { Id, Membership, Role, Task, TaskList, TaskOccurrence, Workspace } from './types.ts';

export interface Member { userId: Id; name: string; role: Role; membership: Membership; /** Their account is turned off, so nothing can be assigned to them. */ off?: true }

/** Everything the signed-in person may see in one space. */
export interface SpaceSnapshot {
  space: Workspace;
  me: Member;
  zone: string;
  members: Member[];
  lists: TaskList[];
  tasks: Task[];
  occurrences: TaskOccurrence[];
}

/** One line in a task list: a task joined to the occurrence that is due, with overrides applied. */
export interface TaskRow {
  key: Id;
  occ: TaskOccurrence;
  task: Task;
  title: string;
  notes: string;
  priority: Task['priority'];
  tags: string[];
  effort: Task['effort'];
  assigneeId: Id | null;
  subtasks: Task['subtasks'];
  list: TaskList | null;
  /** The list's name. For settled dates this is the name it had then, even if the list is gone. */
  listName: string | null;
  due: { date: ISODate; time: ISOTime | null } | null;
  overdue: boolean;
  missed: number;
  /** Who this person is to this date, for asking `refusal` what they may do. */
  standing: Standing;
  /** The same, for changes to the whole task and not only this date. */
  whole: Standing;
  /** Why this person cannot check it off, or null when they can. */
  locked: string | null;
  /** For a settled date, why this person cannot reopen it, or null when they can try. */
  sealed: string | null;
}

/** The open date of each task, worked out once for each load. */
const opened = new WeakMap<SpaceSnapshot, Map<Id, TaskOccurrence>>();
function openDates(s: SpaceSnapshot): Map<Id, TaskOccurrence> {
  let m = opened.get(s);
  if (!m) opened.set(s, m = new Map(s.occurrences.filter((o) => o.status === 'open').map((o) => [o.taskId, o])));
  return m;
}

export function toRow(s: SpaceSnapshot, task: Task, occ: TaskOccurrence, today: ISODate): TaskRow {
  const open = occ.status === 'open';
  // A settled date shows the task as it was then. An open one shows the task now, with its own changes on top.
  const o = occ.record ?? { ...task, ...occ.override };
  const due = occ.here ?? dueFor(s.zone, o.timezone, occ.dueDate, occ.dueTime);
  const assigneeId = occ.record ? occ.record.assigneeId : assigneeOf(task, occ);
  const standing: Standing = { me: s.me.userId, role: s.me.role, assigneeId, createdBy: task.createdBy, settledBy: occ.settledBy };
  const held = open ? occ : task.assigneeId ? undefined : openDates(s).get(task.id);
  const whole: Standing = { ...standing, assigneeId: held ? holderOf(task, assigneeOf(task, held)) : task.assigneeId };
  const list = s.lists.find((l) => l.id === o.listId) ?? null;
  const overdue = open && !!due && due.date < today;
  return {
    key: occ.id, occ, task,
    title: o.title, notes: o.notes, priority: o.priority, tags: o.tags, effort: o.effort, subtasks: o.subtasks,
    assigneeId, list, due, overdue, standing, whole,
    listName: list?.name ?? occ.record?.listName ?? null,
    sealed: open ? null : refusal('reopen', standing) ?? (occ.revision === 0 ? 'From before schedule changes were recorded.' : occ.revision !== task.revision ? 'From an earlier schedule.' : null),
    missed: overdue ? missedSince(task, occ, today, s.zone) : 0,
    locked: refusal('finish', standing) && `Assigned to ${s.members.find((m) => m.userId === assigneeId)?.name ?? 'someone else'}`,
  };
}

const byDue = (a: TaskRow, b: TaskRow) =>
  (a.due?.date ?? '9999').localeCompare(b.due?.date ?? '9999') ||
  (a.due?.time ?? '24:00').localeCompare(b.due?.time ?? '24:00') ||
  b.priority - a.priority || a.task.createdAt - b.task.createdAt || a.key.localeCompare(b.key);

export function openRows(s: SpaceSnapshot, today: ISODate): TaskRow[] {
  const tasks = new Map(s.tasks.filter((t) => !t.deletedAt && !t.archivedAt).map((t) => [t.id, t]));
  return s.occurrences.filter((o) => o.status === 'open' && tasks.has(o.taskId)).map((o) => toRow(s, tasks.get(o.taskId)!, o, today)).sort(byDue);
}

/** Finished and skipped occurrences, newest first. History outlives archived and deleted tasks. */
export function historyRows(s: SpaceSnapshot, today: ISODate): TaskRow[] {
  const tasks = new Map(s.tasks.map((t) => [t.id, t]));
  return s.occurrences.filter((o) => o.status !== 'open' && tasks.has(o.taskId)).map((o) => toRow(s, tasks.get(o.taskId)!, o, today))
    .sort((a, b) => (b.occ.settledAt ?? 0) - (a.occ.settledAt ?? 0));
}

export const archivedRows = (s: SpaceSnapshot, today: ISODate): TaskRow[] =>
  putAway(s, today, (t) => !!t.archivedAt && !t.deletedAt);

/** Deleted tasks, which can be brought back. */
export const deletedRows = (s: SpaceSnapshot, today: ISODate): TaskRow[] => putAway(s, today, (t) => !!t.deletedAt);

/** One line per task that is out of the way, using its open date or else the last one settled. */
function putAway(s: SpaceSnapshot, today: ISODate, which: (t: Task) => boolean): TaskRow[] {
  const tasks = new Map(s.tasks.filter(which).map((t) => [t.id, t]));
  const latest = new Map<Id, TaskOccurrence>();
  const when = (o: TaskOccurrence) => o.settledAt ?? Infinity;
  for (const o of s.occurrences) if (tasks.has(o.taskId) && !(latest.has(o.taskId) && when(latest.get(o.taskId)!) >= when(o))) latest.set(o.taskId, o);
  return [...latest.values()].map((o) => toRow(s, tasks.get(o.taskId)!, o, today)).sort((a, b) => b.task.updatedAt - a.task.updatedAt);
}

export const settledDate = (row: TaskRow, zone: string) => (row.occ.settledAt ? localParts(row.occ.settledAt, zone).date : null);

export function todayView(s: SpaceSnapshot, today: ISODate) {
  const rows = openRows(s, today).filter((r) => r.due && r.due.date <= today);
  return {
    overdue: rows.filter((r) => r.overdue),
    due: rows.filter((r) => !r.overdue),
    done: historyRows(s, today).filter((r) => r.occ.status === 'done' && settledDate(r, s.zone) === today),
  };
}

/** A later date of a repeating task, shown for planning. It becomes a real task when its turn comes. */
export interface ProjectedDate { task: Task; date: ISODate; time: ISOTime | null; list: TaskList | null }
export interface UpcomingDay { date: ISODate; rows: TaskRow[]; projected: ProjectedDate[] }

export function upcomingView(s: SpaceSnapshot, today: ISODate, days = 28): { days: UpcomingDay[]; later: TaskRow[] } {
  const through = addDays(today, days);
  const settled = new Map<Id, Set<ISODate | null>>();
  for (const o of s.occurrences) settled.set(o.taskId, (settled.get(o.taskId) ?? new Set()).add(o.scheduledDate));
  const map = new Map<ISODate, UpcomingDay>();
  const day = (date: ISODate) => map.get(date) ?? map.set(date, { date, rows: [], projected: [] }).get(date)!;
  const later: TaskRow[] = [];
  for (const row of openRows(s, today)) {
    if (row.due && row.due.date > today) {
      if (row.due.date <= through) day(row.due.date).rows.push(row);
      else later.push(row);
    }
    const rule = row.task.recurrence;
    if (rule?.kind === 'calendar' && row.occ.scheduledDate) {
      // The schedule's calendar and the viewer's can differ by more than a day, so read past both ends and keep what falls inside.
      const after = addDays(row.occ.scheduledDate, 1), early = addDays(today, -1);
      for (const d of calendarDates(rule, days + 4, after > early ? after : early, addDays(through, 2))) {
        const shown = dueFor(s.zone, row.task.timezone, d, row.task.dueTime)!;
        if (!settled.get(row.task.id)?.has(d) && shown.date > today && shown.date <= through) day(shown.date).projected.push({ task: row.task, date: shown.date, time: shown.time, list: row.list });
      }
    }
  }
  return { days: [...map.values()].sort((a, b) => a.date.localeCompare(b.date)), later };
}

export interface TaskFilter {
  text: string;
  listId: Id | 'all' | 'none';
  priority: 0 | 1 | 2 | 3;
  tag: string | null;
  who: 'anyone' | 'me' | 'unassigned';
  repeating: boolean;
}
export const NO_FILTER: TaskFilter = { text: '', listId: 'all', priority: 0, tag: null, who: 'anyone', repeating: false };

export function applyFilter(rows: TaskRow[], f: TaskFilter, me: Id): TaskRow[] {
  const words = f.text.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => {
    const hay = `${r.title} ${r.notes} ${r.tags.map((t) => `#${t}`).join(' ')} ${r.listName ?? ''} ${r.subtasks.map((x) => x.title).join(' ')}`.toLowerCase();
    return words.every((w) => hay.includes(w))
      && (f.listId === 'all' || (f.listId === 'none' ? !r.list : r.list?.id === f.listId))
      && (f.priority === 0 || r.priority === f.priority)
      && (!f.tag || r.tags.includes(f.tag))
      && (f.who === 'anyone' || (f.who === 'me' ? r.assigneeId === me : r.assigneeId === null))
      && (!f.repeating || r.task.recurrence !== null);
  });
}

export type TaskSort = 'due' | 'priority' | 'title' | 'newest';
/** Rows arrive ordered by due date, and ties keep that order. */
export function sortRows(rows: TaskRow[], by: TaskSort): TaskRow[] {
  if (by === 'due') return rows;
  return [...rows].sort((a, b) => (by === 'priority' ? b.priority - a.priority : by === 'title' ? a.title.localeCompare(b.title, 'en-US', { sensitivity: 'base', numeric: true }) : b.task.createdAt - a.task.createdAt));
}
