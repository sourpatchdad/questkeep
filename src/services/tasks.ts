import type { Tx } from '../data/db.ts';
import { isDate, isTime, isZone, type ISODate, type ISOTime } from '../domain/dates.ts';
import { DomainError } from '../domain/errors.ts';
import { dateAfter, validateRule } from '../domain/recurrence.ts';
import { levelFor, REWARDS } from '../domain/rewards.ts';
import { firstOccurrence, makeOccurrence, makeReminder, nextOccurrence } from '../domain/schedule.ts';
import type { Id, OccurrenceOverride, Task, TaskDraft, TaskOccurrence, User } from '../domain/types.ts';
import type { Member, SpaceSnapshot } from '../domain/views.ts';
import { ledgerEntry, requireMember, requireUser, todayFor, walletIn, write, type ServiceContext } from './context.ts';

export interface CompletionResult {
  /** False when it was already finished. Nothing was awarded a second time. */
  changed: boolean;
  reward: { coins: number; xp: number };
  leveledTo: number | null;
  next: TaskOccurrence | null;
}

export const emptyDraft = (timezone: string): TaskDraft => ({
  title: '', notes: '', listId: null, dueDate: null, dueTime: null, timezone, reminder: null,
  priority: 0, tags: [], assigneeId: null, effort: 'medium', subtasks: [], recurrence: null,
});

const OVERRIDABLE = ['title', 'notes', 'priority', 'tags', 'effort', 'assigneeId', 'subtasks'] as const;

/** Clean up and check a draft. Throws with a message a person can act on. */
export function checkDraft(d: TaskDraft): TaskDraft {
  const bad = (message: string): never => { throw new DomainError('invalid', message); };
  const title = d.title.trim().replace(/\s+/g, ' ');
  if (!title) bad('Give the task a name.');
  if (title.length > 300) bad('Keep the task name under 300 characters.');
  if (d.notes.length > 10_000) bad('Keep notes under 10,000 characters.');
  if (!isZone(d.timezone)) bad('Choose a valid time zone.');
  if (d.dueDate && !isDate(d.dueDate)) bad('Enter a valid date.');
  if (d.dueTime && !isTime(d.dueTime)) bad('Enter a valid time.');
  if (![0, 1, 2, 3].includes(d.priority) || !(d.effort in REWARDS)) bad('Choose a listed priority and effort.');
  if (d.recurrence) {
    const problem = validateRule(d.recurrence);
    if (problem) bad(problem);
  }
  const dated = d.recurrence ? d.recurrence.start : d.dueDate;
  const r = d.reminder;
  if (r?.type === 'exact') {
    if (d.recurrence) bad('A repeating task needs a reminder relative to its due date.');
    if (!isDate(r.date) || !isTime(r.time)) bad('Enter a valid reminder date and time.');
  } else if (r && !dated) bad('Add a due date before setting this reminder.');
  if (r?.type === 'before' && (!Number.isInteger(r.minutes) || r.minutes < 1 || r.minutes > 60 * 24 * 60)) bad('Set the reminder between 1 minute and 60 days before.');
  return {
    title, notes: d.notes.trim(), listId: d.listId, dueDate: dated, dueTime: dated ? d.dueTime : null, timezone: d.timezone,
    reminder: r, priority: d.priority, effort: d.effort, assigneeId: d.assigneeId, recurrence: d.recurrence,
    tags: [...new Set(d.tags.map((t) => t.trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, '-')).filter(Boolean))].slice(0, 12),
    subtasks: d.subtasks.map((s) => ({ id: s.id, title: s.title.trim() })).filter((s) => s.title),
  };
}

export function taskService(ctx: ServiceContext) {
  const now = () => ctx.clock.now();

  async function loadTask(tx: Tx, actor: Id, taskId: Id): Promise<Task> {
    const task = await tx.objectStore('tasks').get(taskId);
    if (!task) throw new DomainError('not-found', 'That task no longer exists.');
    await requireMember(tx, actor, task.workspaceId);
    return task;
  }

  async function loadOccurrence(tx: Tx, actor: Id, id: Id): Promise<{ occ: TaskOccurrence; task: Task }> {
    const occ = await tx.objectStore('occurrences').get(id);
    if (!occ) throw new DomainError('not-found', 'That task no longer exists.');
    return { occ, task: await loadTask(tx, actor, occ.taskId) };
  }

  /** Lists and assignees must belong to the same space as the task. */
  async function checkReferences(tx: Tx, workspaceId: Id, d: Pick<TaskDraft, 'listId' | 'assigneeId'>): Promise<void> {
    if (d.listId) {
      const list = await tx.objectStore('lists').get(d.listId);
      if (list?.workspaceId !== workspaceId) throw new DomainError('invalid', 'That list is not in this space.');
    }
    if (d.assigneeId && !(await tx.objectStore('memberships').get(`${workspaceId}:${d.assigneeId}`))) {
      throw new DomainError('invalid', 'That person is not in this space.');
    }
  }

  async function syncReminder(tx: Tx, task: Task, occ: TaskOccurrence, fresh = true): Promise<void> {
    const store = tx.objectStore('reminders');
    const owner = await requireUser(tx, task.assigneeId ?? task.createdBy);
    const want = occ.status === 'open' && !task.archivedAt && !task.deletedAt ? makeReminder(task, occ, owner.settings.allDayReminderTime) : null;
    if (!want) return store.delete(occ.id);
    const had = await store.get(occ.id);
    if (!fresh && had?.fireAt === want.fireAt) return;
    // A reminder whose moment has long passed stays quiet instead of firing late.
    if (want.fireAt < now() - 24 * 3_600_000) want.status = 'dismissed';
    await store.put(want);
  }

  async function putOccurrence(tx: Tx, task: Task, occ: TaskOccurrence): Promise<void> {
    await tx.objectStore('occurrences').put(occ);
    await syncReminder(tx, task, occ);
  }

  /** Close an occurrence and open the one that follows. */
  async function settle(tx: Tx, user: User, task: Task, occ: TaskOccurrence, how: 'done' | 'skipped'): Promise<TaskOccurrence | null> {
    const following = nextOccurrence(task, occ, todayFor(ctx, user), how);
    const existing = following && (await tx.objectStore('occurrences').get(following.id));
    if (following && !existing) await putOccurrence(tx, task, following);
    Object.assign(occ, {
      status: how, settledAt: now(), settledBy: user.id, successorId: following?.id ?? null,
      titleWhenSettled: occ.override?.title ?? task.title,
    } satisfies Partial<TaskOccurrence>);
    await tx.objectStore('occurrences').put(occ);
    await tx.objectStore('reminders').delete(occ.id);
    return existing ?? following;
  }

  return {
    async space(actor: Id, workspaceId: Id): Promise<SpaceSnapshot> {
      const { db } = ctx;
      const mine = await db.get('memberships', `${workspaceId}:${actor}`);
      if (!mine) throw new DomainError('forbidden', 'You are not a member of that space.');
      const [space, user, memberships, lists, tasks, occurrences] = await Promise.all([
        db.get('workspaces', workspaceId), db.get('users', actor), db.getAllFromIndex('memberships', 'byWorkspace', workspaceId),
        db.getAllFromIndex('lists', 'byWorkspace', workspaceId), db.getAllFromIndex('tasks', 'byWorkspace', workspaceId),
        db.getAllFromIndex('occurrences', 'byWorkspace', workspaceId),
      ]);
      const members: Member[] = [];
      for (const m of memberships) {
        const u = await db.get('users', m.userId);
        if (u) members.push({ userId: u.id, name: u.name, role: m.role, membership: m });
      }
      return {
        space: space!, zone: user!.timezone, members, tasks, occurrences,
        me: members.find((m) => m.userId === actor)!,
        lists: lists.filter((l) => !l.archivedAt).sort((a, b) => a.position - b.position),
      };
    },

    create(actor: Id, workspaceId: Id, input: TaskDraft): Promise<Task> {
      return write(ctx, async (tx) => {
        await requireMember(tx, actor, workspaceId);
        const draft = checkDraft(input);
        await checkReferences(tx, workspaceId, draft);
        const task: Task = { ...draft, id: ctx.newId(), workspaceId, createdBy: actor, createdAt: now(), updatedAt: now(), archivedAt: null, deletedAt: null };
        await tx.objectStore('tasks').add(task);
        await putOccurrence(tx, task, firstOccurrence(task));
        return task;
      });
    },

    /**
     * Save edits. `one` changes only the open occurrence. `series` changes the
     * template and whatever is still open. Finished occurrences never change.
     */
    update(actor: Id, taskId: Id, input: TaskDraft, scope: 'one' | 'series' = 'series'): Promise<Task> {
      return write(ctx, async (tx) => {
        const task = await loadTask(tx, actor, taskId);
        const user = await requireUser(tx, actor);
        const occurrences = await tx.objectStore('occurrences').index('byTask').getAll(taskId);
        const open = occurrences.find((o) => o.status === 'open');

        if (scope === 'one' && task.recurrence) {
          if (!open) throw new DomainError('conflict', 'That date is already finished.');
          const d = checkDraft({ ...input, recurrence: null, reminder: null });
          if (!d.dueDate) throw new DomainError('invalid', 'A repeating task needs a date.');
          await checkReferences(tx, task.workspaceId, d);
          const override: OccurrenceOverride = {};
          for (const f of OVERRIDABLE) {
            if (JSON.stringify(d[f]) !== JSON.stringify(task[f])) Object.assign(override, { [f]: d[f] });
          }
          open.override = Object.keys(override).length ? override : null;
          open.dueDate = d.dueDate;
          open.dueTime = d.dueTime;
          await putOccurrence(tx, task, open);
          return task;
        }

        const draft = checkDraft(input);
        await checkReferences(tx, task.workspaceId, draft);
        const next: Task = { ...task, ...draft, updatedAt: now() };
        const scheduleChanged = JSON.stringify(task.recurrence) !== JSON.stringify(draft.recurrence);
        await tx.objectStore('tasks').put(next);

        if (!scheduleChanged) {
          if (open) {
            open.override = null;
            if (!next.recurrence) { open.scheduledDate = next.dueDate; open.dueDate = next.dueDate; }
            open.dueTime = open.dueDate ? next.dueTime : null;
            await putOccurrence(tx, next, open);
          }
          return next;
        }

        // The schedule itself changed: replace the open occurrence, keep all history.
        if (open) {
          await tx.objectStore('occurrences').delete(open.id);
          await tx.objectStore('reminders').delete(open.id);
        }
        const settled = occurrences.filter((o) => o.status !== 'open');
        const sequence = Math.max(0, ...settled.map((o) => o.sequence)) + 1;
        let first: TaskOccurrence | null = { ...firstOccurrence(next), sequence };
        if (next.recurrence?.kind === 'after-completion') first = makeOccurrence(next, next.recurrence.start, sequence);
        // Never reopen a date that already has a finished record.
        const taken = new Set(settled.map((o) => o.id));
        while (first && taken.has(first.id)) {
          const date: ISODate | null = next.recurrence?.kind === 'calendar' ? dateAfter(next.recurrence, first.scheduledDate!) : null;
          first = date ? makeOccurrence(next, date, sequence) : null;
        }
        // A repeating task turned back into a one-off starts fresh under its own id.
        if (!first && !next.recurrence && settled.length) first = { ...makeOccurrence(next, next.dueDate, sequence), id: `${taskId}@once-${sequence}` };
        // If old dates pass over this one, begin with today or later.
        if (first?.scheduledDate && next.recurrence?.kind === 'calendar' && settled.length) {
          const today = todayFor(ctx, user);
          if (first.scheduledDate < today) {
            const date = dateAfter(next.recurrence, settled.some((o) => o.scheduledDate === today) ? today : previousDay(today));
            first = date ? makeOccurrence(next, date, sequence) : null;
          }
        }
        if (first) await putOccurrence(tx, next, first);
        return next;
      });
    },

    /** Finish an occurrence and pay for it once. Repeated or simultaneous calls change nothing further. */
    complete(actor: Id, occurrenceId: Id): Promise<CompletionResult> {
      return write(ctx, async (tx) => {
        const { occ, task } = await loadOccurrence(tx, actor, occurrenceId);
        const none = { changed: false, reward: { coins: 0, xp: 0 }, leveledTo: null, next: null };
        if (occ.status === 'done') return none;
        if (occ.status === 'skipped') throw new DomainError('conflict', 'That date was skipped. Reopen it first.');
        if (task.deletedAt || task.archivedAt) throw new DomainError('conflict', 'Restore this task before finishing it.');
        const assignee = occ.override?.assigneeId === undefined ? task.assigneeId : occ.override.assigneeId;
        if (assignee && assignee !== actor) throw new DomainError('forbidden', 'This task is assigned to someone else.');
        const user = await requireUser(tx, actor);
        const before = await walletIn(tx, actor);
        const next = await settle(tx, user, task, occ, 'done');
        occ.completions += 1;
        await tx.objectStore('occurrences').put(occ);
        const reward = REWARDS[occ.override?.effort ?? task.effort];
        await tx.objectStore('ledger').add(ledgerEntry(ctx, {
          userId: actor, kind: 'task-reward', ...reward, occurrenceId: occ.id, key: `reward:${occ.id}:${occ.completions}`,
        }));
        const level = levelFor(before.xp + reward.xp).level;
        return { changed: true, reward: { ...reward }, leveledTo: level > levelFor(before.xp).level ? level : null, next };
      });
    },

    /**
     * Reopen a finished or skipped occurrence. A finished one gives back exactly
     * what it paid. Purchases stay, and the coin balance may dip below zero.
     */
    reopen(actor: Id, occurrenceId: Id): Promise<{ returned: { coins: number; xp: number } }> {
      return write(ctx, async (tx) => {
        const { occ, task } = await loadOccurrence(tx, actor, occurrenceId);
        if (occ.status === 'open') return { returned: { coins: 0, xp: 0 } };
        if (occ.settledBy !== actor) await requireMember(tx, actor, occ.workspaceId, 'admin');
        const successor = occ.successorId ? await tx.objectStore('occurrences').get(occ.successorId) : undefined;
        if (successor && successor.status !== 'open') throw new DomainError('conflict', 'A later date is already finished. Reopen that one first.');
        const others = await tx.objectStore('occurrences').index('byTask').getAll(task.id);
        if (others.some((o) => o.status === 'open' && o.id !== successor?.id)) throw new DomainError('conflict', 'This task has a new schedule, so older dates stay finished.');
        if (successor) {
          await tx.objectStore('occurrences').delete(successor.id);
          await tx.objectStore('reminders').delete(successor.id);
        }
        let returned = { coins: 0, xp: 0 };
        if (occ.status === 'done') {
          const paid = await tx.objectStore('ledger').index('byKey').get(`reward:${occ.id}:${occ.completions}`);
          if (paid) {
            returned = { coins: paid.coins, xp: paid.xp };
            await tx.objectStore('ledger').add(ledgerEntry(ctx, {
              userId: paid.userId, kind: 'task-reversal', coins: -paid.coins, xp: -paid.xp, occurrenceId: occ.id, key: `reversal:${occ.id}:${occ.completions}`,
            }));
          }
        }
        Object.assign(occ, { status: 'open', settledAt: null, settledBy: null, successorId: null, titleWhenSettled: null } satisfies Partial<TaskOccurrence>);
        await putOccurrence(tx, task, occ);
        return { returned };
      });
    },

    /** Pass over one date of a repeating task. No reward, and the series carries on. */
    skip(actor: Id, occurrenceId: Id): Promise<TaskOccurrence | null> {
      return write(ctx, async (tx) => {
        const { occ, task } = await loadOccurrence(tx, actor, occurrenceId);
        if (!task.recurrence) throw new DomainError('invalid', 'Only repeating tasks can be skipped.');
        if (occ.status !== 'open') return null;
        return settle(tx, await requireUser(tx, actor), task, occ, 'skipped');
      });
    },

    /** Move one occurrence. The series keeps its dates. */
    reschedule(actor: Id, occurrenceId: Id, date: ISODate | null, time?: ISOTime | null): Promise<void> {
      return write(ctx, async (tx) => {
        const { occ, task } = await loadOccurrence(tx, actor, occurrenceId);
        if (occ.status !== 'open') throw new DomainError('conflict', 'That date is already finished.');
        if (date !== null && !isDate(date)) throw new DomainError('invalid', 'Enter a valid date.');
        if (date === null && task.recurrence) throw new DomainError('invalid', 'A repeating task needs a date.');
        occ.dueDate = date;
        occ.dueTime = date ? (time === undefined ? occ.dueTime : time) : null;
        if (!task.recurrence) {
          occ.scheduledDate = date;
          Object.assign(task, { dueDate: date, dueTime: occ.dueTime, updatedAt: now(), reminder: date || task.reminder?.type === 'exact' ? task.reminder : null });
          await tx.objectStore('tasks').put(task);
        }
        await putOccurrence(tx, task, occ);
      });
    },

    /** Take an unassigned shared task, or hand it back. */
    claim(actor: Id, occurrenceId: Id, take: boolean): Promise<void> {
      return write(ctx, async (tx) => {
        const { occ, task } = await loadOccurrence(tx, actor, occurrenceId);
        const current = occ.override?.assigneeId === undefined ? task.assigneeId : occ.override.assigneeId;
        if (current && current !== actor) throw new DomainError('conflict', 'Someone else already took this one.');
        occ.override = { ...occ.override, assigneeId: take ? actor : null };
        await putOccurrence(tx, task, occ);
      });
    },

    toggleSubtask(actor: Id, occurrenceId: Id, subtaskId: Id): Promise<void> {
      return write(ctx, async (tx) => {
        const { occ } = await loadOccurrence(tx, actor, occurrenceId);
        occ.doneSubtasks = occ.doneSubtasks.includes(subtaskId) ? occ.doneSubtasks.filter((x) => x !== subtaskId) : [...occ.doneSubtasks, subtaskId];
        await tx.objectStore('occurrences').put(occ);
      });
    },

    duplicate(actor: Id, taskId: Id): Promise<Task> {
      return write(ctx, async (tx) => {
        const task = await loadTask(tx, actor, taskId);
        const copy: Task = {
          ...task, id: ctx.newId(), title: `${task.title} (copy)`, createdBy: actor, createdAt: now(), updatedAt: now(), archivedAt: null, deletedAt: null,
          subtasks: task.subtasks.map((s) => ({ ...s, id: ctx.newId() })),
        };
        await tx.objectStore('tasks').add(copy);
        await putOccurrence(tx, copy, firstOccurrence(copy));
        return copy;
      });
    },

    /** Archive, delete, or bring back a task. Deleting hides it. Its history stays. */
    setState(actor: Id, taskId: Id, state: 'active' | 'archived' | 'deleted'): Promise<void> {
      return write(ctx, async (tx) => {
        const task = await loadTask(tx, actor, taskId);
        Object.assign(task, { archivedAt: state === 'archived' ? now() : null, deletedAt: state === 'deleted' ? now() : null, updatedAt: now() });
        await tx.objectStore('tasks').put(task);
        for (const occ of await tx.objectStore('occurrences').index('byTask').getAll(taskId)) if (occ.status === 'open') await syncReminder(tx, task, occ);
      });
    },
  };
}

const previousDay = (d: ISODate) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
