import { localParts, toInstant, type ISODate, type ISOTime } from './dates.ts';
import { calendarDates, followingDate, firstDate } from './recurrence.ts';
import type { Id, Reminder, Task, TaskDraft, TaskOccurrence } from './types.ts';

export function occurrenceId(taskId: Id, draft: Pick<TaskDraft, 'recurrence'>, date: ISODate | null, sequence: number): Id {
  if (!draft.recurrence) return `${taskId}@once`;
  return draft.recurrence.kind === 'calendar' ? `${taskId}@${date}` : `${taskId}@#${sequence}`;
}

export function makeOccurrence(task: Task, date: ISODate | null, sequence: number): TaskOccurrence {
  return {
    id: occurrenceId(task.id, task, date, sequence),
    taskId: task.id,
    workspaceId: task.workspaceId,
    scheduledDate: date,
    dueDate: date,
    dueTime: date ? task.dueTime : null,
    status: 'open',
    sequence,
    override: null,
    doneSubtasks: [],
    settledAt: null,
    settledBy: null,
    completions: 0,
    successorId: null,
    titleWhenSettled: null,
  };
}

export const firstOccurrence = (task: Task): TaskOccurrence =>
  makeOccurrence(task, task.recurrence ? firstDate(task.recurrence) : task.dueDate, 1);

/** The occurrence that follows a settled one, or null when nothing follows. */
export function nextOccurrence(task: Task, settled: TaskOccurrence, on: ISODate, how: 'done' | 'skipped'): TaskOccurrence | null {
  if (!task.recurrence || !settled.scheduledDate) return null;
  const date = followingDate(task.recurrence, { scheduled: settled.scheduledDate, on, how, settledCount: settled.sequence });
  return date ? makeOccurrence(task, date, settled.sequence + 1) : null;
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

/** Scheduled dates that passed after this occurrence came due and before today ends. */
export function missedSince(task: Task, occ: TaskOccurrence, today: ISODate): number {
  if (task.recurrence?.kind !== 'calendar' || !occ.scheduledDate || occ.scheduledDate >= today) return 0;
  return calendarDates(task.recurrence, 400, occ.scheduledDate, today).length - 1;
}

/** Instant a reminder should appear, or null when the task has no reminder or no date. */
export function reminderTime(task: Task, occ: TaskOccurrence, allDayTime: ISOTime): number | null {
  const r = task.reminder;
  if (!r) return null;
  if (r.type === 'exact') return toInstant(r.date, r.time, task.timezone);
  if (!occ.dueDate) return null;
  const due = toInstant(occ.dueDate, occ.dueTime ?? allDayTime, task.timezone);
  return r.type === 'at-due' ? due : due - r.minutes * 60_000;
}

export function makeReminder(task: Task, occ: TaskOccurrence, allDayTime: ISOTime): Reminder | null {
  const fireAt = reminderTime(task, occ, allDayTime);
  if (fireAt === null) return null;
  const assignee = occ.override?.assigneeId === undefined ? task.assigneeId : occ.override.assigneeId;
  return {
    id: occ.id, taskId: task.id, workspaceId: task.workspaceId, userId: assignee ?? task.createdBy,
    fireAt, status: 'scheduled', deliveredAt: null,
  };
}
