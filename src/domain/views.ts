import { addDays, localParts, type ISODate, type ISOTime } from './dates.ts';
import { calendarDates } from './recurrence.ts';
import { dueFor, missedSince } from './schedule.ts';
import type { Id, Membership, Role, Task, TaskList, TaskOccurrence, Workspace } from './types.ts';

export interface Member { userId: Id; name: string; role: Role; membership: Membership }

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
  due: { date: ISODate; time: ISOTime | null } | null;
  overdue: boolean;
  missed: number;
  /** Why this person cannot check it off, or null when they can. */
  locked: string | null;
}

export function toRow(s: SpaceSnapshot, task: Task, occ: TaskOccurrence, today: ISODate): TaskRow {
  const o = occ.override ?? {};
  const due = dueFor(s.zone, task.timezone, occ.dueDate, occ.dueTime);
  const assigneeId = o.assigneeId === undefined ? task.assigneeId : o.assigneeId;
  const open = occ.status === 'open';
  const overdue = open && !!due && due.date < today;
  return {
    key: occ.id, occ, task,
    title: (!open && occ.titleWhenSettled) || (o.title ?? task.title),
    notes: o.notes ?? task.notes,
    priority: o.priority ?? task.priority,
    tags: o.tags ?? task.tags,
    effort: o.effort ?? task.effort,
    subtasks: o.subtasks ?? task.subtasks,
    assigneeId,
    list: s.lists.find((l) => l.id === task.listId) ?? null,
    due, overdue,
    missed: overdue ? missedSince(task, occ, today) : 0,
    locked: assigneeId && assigneeId !== s.me.userId
      ? `Assigned to ${s.members.find((m) => m.userId === assigneeId)?.name ?? 'someone else'}` : null,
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
  s.tasks.filter((t) => t.archivedAt && !t.deletedAt).flatMap((t) => {
    const occ = s.occurrences.filter((o) => o.taskId === t.id).sort((a, b) => b.sequence - a.sequence)[0];
    return occ ? [toRow(s, t, occ, today)] : [];
  });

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
      const settledDates = new Set(s.occurrences.filter((o) => o.taskId === row.task.id).map((o) => o.scheduledDate));
      const from = addDays(row.occ.scheduledDate > today ? row.occ.scheduledDate : today, 1);
      for (const d of calendarDates(rule, 40, from, through)) {
        const shown = dueFor(s.zone, row.task.timezone, d, row.task.dueTime)!;
        if (!settledDates.has(d) && shown.date <= through) day(shown.date).projected.push({ task: row.task, date: shown.date, time: shown.time, list: row.list });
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
    const hay = `${r.title} ${r.notes} ${r.tags.map((t) => `#${t}`).join(' ')} ${r.list?.name ?? ''} ${r.subtasks.map((x) => x.title).join(' ')}`.toLowerCase();
    return words.every((w) => hay.includes(w))
      && (f.listId === 'all' || (f.listId === 'none' ? !r.list : r.list?.id === f.listId))
      && (f.priority === 0 || r.priority === f.priority)
      && (!f.tag || r.tags.includes(f.tag))
      && (f.who === 'anyone' || (f.who === 'me' ? r.assigneeId === me : r.assigneeId === null))
      && (!f.repeating || r.task.recurrence !== null);
  });
}
