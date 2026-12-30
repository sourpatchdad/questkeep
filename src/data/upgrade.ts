import { localParts, type ISODate } from '../domain/dates.ts';
import { calendarDates, followingDate } from '../domain/recurrence.ts';
import { makeReminder, recipientOf } from '../domain/schedule.ts';
import type { Id, Membership, Reminder, RewardLedgerEntry, Task, TaskList, TaskOccurrence, User } from '../domain/types.ts';
import type { Meta, Stores } from './db.ts';

/** Shapes as version 1 stored them, where they differ from today's. */
type Task1 = Omit<Task, 'version' | 'revision'>;
type Occurrence1 = Omit<TaskOccurrence, 'revision' | 'position' | 'version' | 'record'> & { sequence: number; titleWhenSettled: string | null };
type Reminder1 = Omit<Reminder, 'dueAt' | 'attempts' | 'holdUntil'>;

/**
 * Version 1 to version 2. Used both for data in the browser and for an older
 * backup file. Every id, date, coin, and item is kept, and the input is not
 * changed.
 *
 * Version 1 did not record which schedule opened a date. A settled date counts
 * as part of the current schedule only when that schedule, on its own, would
 * have opened the date that followed it. That is the one case where undoing it
 * gives the right answer whatever happened before. Everything else becomes
 * revision 0: kept as history, never reopened.
 */
export function upgradeFrom1(from: Stores): Stores {
  const users = new Map((from.users as User[]).map((u) => [u.id, u]));
  const lists = new Map((from.lists as TaskList[]).map((l) => [l.id, l]));
  const members = from.memberships as Membership[], inSpace = new Set(members.map((m) => `${m.workspaceId}:${m.userId}`));
  const byTask = new Map<Id, Occurrence1[]>();
  for (const o of from.occurrences as Occurrence1[]) if (!byTask.get(o.taskId)?.push(o)) byTask.set(o.taskId, [o]);
  const tasks: Task[] = [];
  const occurrences: TaskOccurrence[] = [];

  for (const old of from.tasks as Task1[]) {
    const mine = byTask.get(old.id) ?? [];
    byTask.delete(old.id);
    const open = mine.find((o) => o.status === 'open');
    const current = currentChain(old, mine, open, users);
    const known = new Set(current);
    const still = (who: Id | null) => (who && inSpace.has(`${old.workspaceId}:${who}`) ? who : null);
    const task: Task = { ...old, version: 1, revision: mine.every((o) => o.status === 'open' || known.has(o)) ? 1 : 2 };
    // Taking on a one-off used to be stored as a one-date change. It now sets the task's assignee.
    const claimed = !task.recurrence && open?.override?.assigneeId !== undefined;
    task.assigneeId = still(claimed ? open!.override!.assigneeId! : old.assigneeId);
    // The first version counted "after 10 times" by this number, so an unbroken line of dates keeps its count.
    const chain = open ? [...current, open] : current, end = chain.at(-1);
    const last = end && unbroken(mine, end) ? end.sequence : chain.length;
    tasks.push(task);
    for (const o of mine) {
      const { sequence, titleWhenSettled, ...keep } = o;
      const at = o.status === 'open' ? current.length : current.indexOf(o);
      const place = last - (chain.length - 1) + at;
      const v = { ...o.override };
      if (claimed && o === open) delete v.assigneeId;
      else if (o === open && v.assigneeId) v.assigneeId = still(v.assigneeId);
      occurrences.push({
        ...keep, version: 1, revision: at < 0 ? 0 : task.revision, position: at < 0 ? sequence : place,
        override: Object.keys(v).length ? v : null,
        record: o.status === 'open' ? null : {
          title: titleWhenSettled ?? v.title ?? old.title, notes: v.notes ?? old.notes, priority: v.priority ?? old.priority, tags: v.tags ?? old.tags, effort: v.effort ?? old.effort,
          subtasks: v.subtasks ?? old.subtasks, assigneeId: v.assigneeId === undefined ? old.assigneeId : v.assigneeId, listId: old.listId, listName: old.listId ? lists.get(old.listId)?.name ?? null : null,
          timezone: old.timezone, settledByName: users.get(o.settledBy ?? '')?.name ?? '', approximate: true,
        },
      });
    }
  }
  if (byTask.size) throw new Error('Some dates belong to no task.');

  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const occById = new Map(occurrences.map((o) => [o.id, o]));
  const reminders = (from.reminders as Reminder1[]).flatMap((r): Reminder[] => {
    const task = taskById.get(r.taskId), occ = occById.get(r.id);
    const who = task && occ && users.get(recipientOf(task, occ, members.filter((m) => m.workspaceId === task.workspaceId)) ?? '');
    const want = who && makeReminder(task, occ, who);
    if (!want) return [];
    if (r.userId !== want.userId) return [want];
    // A stored time later than the task calls for is a snooze. An earlier one was out of date, but one already seen stays seen.
    return [{ ...want, fireAt: Math.max(r.fireAt, want.dueAt), status: r.status, deliveredAt: r.deliveredAt }];
  });

  return {
    ...from, tasks, occurrences, reminders,
    ledger: (from.ledger as RewardLedgerEntry[]).map((e) => ({ ...e, use: null })),
    meta: (from.meta as Meta[]).map((m) => ({ ...m, schema: 2 })),
  };
}

/** True when every date is linked to the next, from the first one to this last one. */
function unbroken(all: Occurrence1[], end: Occurrence1): boolean {
  const line = [...all].sort((a, b) => a.sequence - b.sequence);
  return line.at(-1) === end && line.every((o, i) => o.sequence === i + 1 && (o === end || o.successorId === line[i + 1]!.id));
}

/** Settled dates that provably belong to the task's present schedule, oldest first. */
function currentChain(task: Task1, all: Occurrence1[], open: Occurrence1 | undefined, users: Map<Id, User>): Occurrence1[] {
  const settled = all.filter((o) => o.status !== 'open').sort((a, b) => (b.settledAt ?? 0) - (a.settledAt ?? 0) || b.sequence - a.sequence);
  const rule = task.recurrence;
  if (!rule) {
    const last = settled[0];
    return !open && last && !last.successorId && last.id.includes('@once') ? [last] : [];
  }
  const names = (d: ISODate) => rule.kind === 'after-completion' || calendarDates(rule, 1, d)[0] === d;
  const followsFrom = (o: Occurrence1): ISODate | null => {
    const zone = users.get(o.settledBy ?? '')?.timezone ?? task.timezone;
    return followingDate(rule, { scheduled: o.scheduledDate!, on: localParts(o.settledAt!, zone).date, how: o.status as 'done' | 'skipped', position: o.sequence });
  };
  const chain: Occurrence1[] = [];
  const used = new Set<Occurrence1>();
  let next = open;
  for (;;) {
    const before = settled.find((o) => !used.has(o) && !!o.scheduledDate && o.successorId === (next?.id ?? null) && names(o.scheduledDate) && followsFrom(o) === (next?.scheduledDate ?? null));
    if (!before) return chain;
    chain.unshift(before);
    used.add(before);
    next = before;
  }
}
