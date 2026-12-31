import type { Tx } from '../data/db.ts';
import { isDate, isTime, isZone, type ISODate, type ISOTime } from '../domain/dates.ts';
import { DomainError } from '../domain/errors.ts';
import { holderOf, refusal, type TaskAction } from '../domain/permissions.ts';
import { sameRule, validateRule } from '../domain/recurrence.ts';
import { REWARDS } from '../domain/rewards.ts';
import { assigneeOf, copyOccurrence, firstOccurrence, makeOccurrence, nextOccurrence, openingDate, settlingDay } from '../domain/schedule.ts';
import type { Id, OccurrenceOverride, Role, Task, TaskDraft, TaskOccurrence, User } from '../domain/types.ts';
import type { Member, SpaceSnapshot } from '../domain/views.ts';
import { ledgerEntry, read, requireMember, requireUser, write, type ServiceContext } from './context.ts';
import { syncReminder } from './reminders.ts';

export interface CompletionResult {
  /** False when it was already finished. Nothing was awarded a second time. */
  changed: boolean;
  reward: { coins: number; xp: number };
  next: TaskOccurrence | null;
}

export const emptyDraft = (timezone: string): TaskDraft => ({
  title: '', notes: '', listId: null, dueDate: null, dueTime: null, timezone, reminder: null,
  priority: 0, tags: [], assigneeId: null, effort: 'medium', subtasks: [], recurrence: null,
});

const OVERRIDABLE = ['title', 'notes', 'priority', 'tags', 'effort', 'assigneeId', 'subtasks'] as const;

/** The most a form may save. What a backup may hold is set far higher, so anything saved can always be restored. */
export const DRAFT = { title: 300, notes: 10_000, steps: 200, step: 500, tags: 12, tag: 60 };

/** Clean up and check a draft. Throws with a message a person can act on. */
export function checkDraft(d: TaskDraft): TaskDraft {
  const bad = (message: string): never => { throw new DomainError('invalid', message); };
  const title = d.title.trim().replace(/\s+/g, ' ');
  if (!title) bad('Give the task a name.');
  if (title.length > DRAFT.title) bad('Keep the task name to 300 characters.');
  if (d.notes.length > DRAFT.notes) bad('Keep notes to 10,000 characters.');
  const subtasks = d.subtasks.map((s) => ({ id: s.id, title: s.title.trim() })).filter((s) => s.title);
  if (subtasks.length > DRAFT.steps) bad('Keep a task to 200 steps.');
  if (subtasks.some((s) => s.title.length > DRAFT.step)) bad('Keep each step to 500 characters.');
  const tags = [...new Set(d.tags.map((t) => t.trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, '-')).filter(Boolean))];
  if (tags.length > DRAFT.tags) bad('Keep a task to 12 tags.');
  if (tags.some((t) => t.length > DRAFT.tag)) bad('Keep each tag to 60 characters.');
  if (!isZone(d.timezone)) bad('Choose a valid time zone.');
  if (d.dueDate && !isDate(d.dueDate)) bad('Enter a valid date.');
  if (d.dueTime && !isTime(d.dueTime)) bad('Enter a valid time.');
  if (![0, 1, 2, 3].includes(d.priority) || !(d.effort in REWARDS)) bad('Choose a listed priority and effort.');
  if (d.recurrence) {
    // A date box takes "27" as the year 27, and dates that early do not repeat correctly.
    const problem = validateRule(d.recurrence) ?? (d.recurrence.start < '0100' ? 'Enter the year in full, such as 2027.' : null);
    if (problem) bad(problem);
  }
  const dated = d.recurrence ? d.recurrence.start : d.dueDate || null;
  const r = d.reminder;
  if (r?.type === 'exact') {
    if (d.recurrence) bad('A repeating task needs a reminder relative to its due date.');
    if (!isDate(r.date) || !isTime(r.time)) bad('Enter a valid reminder date and time.');
  } else if (r && !dated) bad('Add a due date before setting this reminder.');
  if (r?.type === 'before' && (!Number.isInteger(r.minutes) || r.minutes < 1 || r.minutes > 60 * 24 * 60)) bad('Set the reminder between 1 minute and 60 days before.');
  return {
    title, notes: d.notes.trim(), listId: d.listId, dueDate: dated, dueTime: dated ? d.dueTime : null, timezone: d.timezone,
    reminder: r, priority: d.priority, effort: d.effort, assigneeId: d.assigneeId, recurrence: d.recurrence, tags, subtasks,
  };
}

/** What a form was showing when the person pressed save. A mismatch means someone changed it since. */
export interface Expected {
  task: number;
  occurrence?: { id: Id; version: number };
  /** For a server. The date that was open then, even when what is being saved does not depend on it. */
  open?: { id: Id; version: number } | null;
  /** For a server. Which data the form was opened on. One from before a restore saves nothing. */
  epoch?: string;
  /** For a server. The dates it worked out itself, once the person has seen them. */
  shown?: { date: ISODate | null; here: { date: ISODate; time: ISOTime } | null };
}

/** Everything a person can set that decides when a date's reminder rings. An all-day one follows the person's own zone, not the task's. */
const timing = (task: Task, occ: TaskOccurrence) =>
  JSON.stringify([occ.dueDate, occ.dueTime, occ.dueTime || task.reminder?.type === 'exact' ? task.timezone : null, task.reminder]);

const stale = () => new DomainError('stale', 'This task changed since you opened it.');

export function taskService(ctx: ServiceContext) {
  const now = () => ctx.clock.now();

  async function loadTask(tx: Tx, actor: Id, taskId: Id): Promise<{ task: Task; role: Role }> {
    const task = await tx.objectStore('tasks').get(taskId);
    if (!task) throw new DomainError('not-found', 'That task no longer exists.');
    return { task, role: (await requireMember(tx, actor, task.workspaceId)).role };
  }

  const openOf = async (tx: Tx, taskId: Id): Promise<TaskOccurrence | undefined> =>
    (await tx.objectStore('occurrences').index('byTask').getAll(taskId)).find((o) => o.status === 'open');

  function allow(action: TaskAction, actor: Id, role: Role, task: Task, occ: TaskOccurrence | undefined, whole = false): void {
    const held = occ ? assigneeOf(task, occ) : task.assigneeId;
    const no = refusal(action, { me: actor, role, assigneeId: whole ? holderOf(task, held) : held, createdBy: task.createdBy, settledBy: occ?.settledBy });
    if (no) throw new DomainError(action === 'claim' ? 'conflict' : 'forbidden', no);
  }

  /** Load one date and confirm this person may do this to it. */
  async function loadOccurrence(tx: Tx, actor: Id, id: Id): Promise<{ occ: TaskOccurrence; task: Task; role: Role }> {
    const occ = await tx.objectStore('occurrences').get(id);
    if (!occ) throw new DomainError('not-found', 'That date is no longer on the schedule.');
    return { occ, ...(await loadTask(tx, actor, occ.taskId)) };
  }

  /** Everything that changes an unfinished date goes through here. */
  async function loadOpen(tx: Tx, actor: Id, id: Id, action: TaskAction, version?: number): Promise<{ occ: TaskOccurrence; task: Task }> {
    const { occ, task, role } = await loadOccurrence(tx, actor, id);
    if (occ.status !== 'open') throw new DomainError('conflict', 'That date is already finished.');
    if (task.deletedAt || task.archivedAt) throw new DomainError('conflict', 'Restore this task first.');
    if (version !== undefined && version !== occ.version) throw stale();
    allow(action, actor, role, task, occ);
    return { occ, task };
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

  /** Opening a date always adds. If its id were somehow taken, the whole action fails and nothing is overwritten. */
  async function openDate(tx: Tx, task: Task, occ: TaskOccurrence): Promise<void> {
    await tx.objectStore('occurrences').add(occ);
    await syncReminder(ctx, tx, task, occ);
  }

  /** `was` is the `timing` from before the change. */
  async function saveDate(tx: Tx, task: Task, occ: TaskOccurrence, was = timing(task, occ)): Promise<void> {
    const steps = new Set((occ.override?.subtasks ?? task.subtasks).map((s) => s.id));
    occ.doneSubtasks = occ.doneSubtasks.filter((id) => steps.has(id));
    occ.version += 1;
    await tx.objectStore('occurrences').put(occ);
    await syncReminder(ctx, tx, task, occ, { retimed: was !== timing(task, occ) });
  }

  async function saveTask(tx: Tx, task: Task): Promise<void> {
    task.version += 1;
    task.updatedAt = now();
    await tx.objectStore('tasks').put(task);
  }

  /** Close a date, keep a copy of the task as it was, and open the date that follows. */
  async function settle(tx: Tx, user: User, task: Task, occ: TaskOccurrence, how: 'done' | 'skipped'): Promise<TaskOccurrence | null> {
    const earlier = task.revision > 1 && task.recurrence?.kind === 'calendar' ? await tx.objectStore('occurrences').index('byTask').getAll(task.id) : [];
    const following = nextOccurrence(task, occ, settlingDay(task, user, now()), how, new Set(earlier.map((o) => o.scheduledDate)));
    if (following) await openDate(tx, task, following);
    const o = occ.override ?? {};
    const list = task.listId ? await tx.objectStore('lists').get(task.listId) : undefined;
    Object.assign(occ, {
      status: how, settledAt: now(), settledBy: user.id, successorId: following?.id ?? null, version: occ.version + 1,
      record: {
        title: o.title ?? task.title, notes: o.notes ?? task.notes, priority: o.priority ?? task.priority, tags: o.tags ?? task.tags,
        effort: o.effort ?? task.effort, subtasks: o.subtasks ?? task.subtasks, assigneeId: assigneeOf(task, occ),
        listId: task.listId, listName: list?.name ?? null, timezone: task.timezone, settledByName: user.name,
      },
    } satisfies Partial<TaskOccurrence>);
    await tx.objectStore('occurrences').put(occ);
    await tx.objectStore('reminders').delete(occ.id);
    return following;
  }

  /** The next unused payment number for a date. Counting ledger entries survives a date being closed, removed, and opened again. */
  const nextPayment = async (tx: Tx, id: Id): Promise<number> =>
    1 + await tx.objectStore('ledger').index('byKey').count(IDBKeyRange.bound(`reward:${id}:`, `reward:${id}:\uffff`));

  return {
    space: (actor: Id, workspaceId: Id): Promise<SpaceSnapshot> => read(ctx, async (tx) => {
      const mine = await tx.objectStore('memberships').get(`${workspaceId}:${actor}`);
      if (!mine) throw new DomainError('forbidden', 'You are not a member of that space.');
      const [space, user, memberships, lists, tasks, occurrences] = await Promise.all([
        tx.objectStore('workspaces').get(workspaceId), tx.objectStore('users').get(actor), tx.objectStore('memberships').index('byWorkspace').getAll(workspaceId),
        tx.objectStore('lists').index('byWorkspace').getAll(workspaceId), tx.objectStore('tasks').index('byWorkspace').getAll(workspaceId),
        tx.objectStore('occurrences').index('byWorkspace').getAll(workspaceId),
      ]);
      const people = await Promise.all(memberships.map((m) => tx.objectStore('users').get(m.userId)));
      const members: Member[] = memberships.flatMap((m, i) => (people[i] ? [{ userId: m.userId, name: people[i]!.name, role: m.role, membership: m }] : []));
      return {
        space: space!, zone: user!.timezone, members, tasks, occurrences,
        me: members.find((m) => m.userId === actor)!,
        lists: lists.filter((l) => !l.archivedAt).sort((a, b) => a.position - b.position),
      };
    }),

    /** Add a task. Passing the same `id` again returns the first one, so a repeated save cannot add it twice. */
    create(actor: Id, workspaceId: Id, input: TaskDraft, id: Id = ctx.newId()): Promise<Task> {
      return write(ctx, async (tx) => {
        await requireMember(tx, actor, workspaceId);
        const earlier = await tx.objectStore('tasks').get(id);
        if (earlier) {
          if (earlier.createdBy === actor && earlier.workspaceId === workspaceId) return earlier;
          throw new DomainError('conflict', 'That task was already added somewhere else.');
        }
        const draft = checkDraft(input);
        await checkReferences(tx, workspaceId, draft);
        const task: Task = { ...draft, id, workspaceId, version: 1, revision: 1, createdBy: actor, createdAt: now(), updatedAt: now(), archivedAt: null, deletedAt: null };
        await tx.objectStore('tasks').add(task);
        await openDate(tx, task, firstOccurrence(task));
        return task;
      });
    },

    /**
     * Save edits. `one` changes only the open date. `series` changes the task
     * and whatever is still open. Settled dates never change. Returns the date
     * now open, or null when the schedule has none left.
     */
    update(actor: Id, taskId: Id, input: TaskDraft, { scope = 'series', expect }: { scope?: 'one' | 'series'; expect?: Expected } = {}): Promise<{ task: Task; open: TaskOccurrence | null }> {
      return write(ctx, async (tx) => {
        const { task, role } = await loadTask(tx, actor, taskId);
        const occurrences = await tx.objectStore('occurrences').index('byTask').getAll(taskId);
        const open = occurrences.find((o) => o.status === 'open');
        if (expect && expect.task !== task.version) throw stale();
        if (expect?.occurrence && (expect.occurrence.id !== open?.id || expect.occurrence.version !== open.version)) throw stale();
        const justOne = scope === 'one' && !!task.recurrence;
        const was = open && timing(task, open);
        allow('edit', actor, role, task, open, !justOne);

        if (justOne) {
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
          await saveDate(tx, task, open, was);
          return { task, open };
        }

        const draft = checkDraft(input);
        await checkReferences(tx, task.workspaceId, draft);
        const next: Task = { ...task, ...draft };

        if (sameRule(task.recurrence, draft.recurrence)) {
          await saveTask(tx, next);
          if (!open) return { task: next, open: null };
          // A field edited for every date replaces a one-date change to it. Other one-date changes stay.
          for (const f of OVERRIDABLE) if (open.override && JSON.stringify(task[f]) !== JSON.stringify(next[f])) delete open.override[f];
          if (open.override && !Object.keys(open.override).length) open.override = null;
          if (!next.recurrence) { open.scheduledDate = next.dueDate; open.dueDate = next.dueDate; open.dueTime = next.dueTime; }
          else if (task.dueTime !== next.dueTime || task.timezone !== next.timezone) open.dueTime = next.dueTime;
          await saveDate(tx, next, open, was);
          return { task: next, open };
        }

        // The schedule itself changed: start a new revision, replace the open date, and leave everything settled as it is.
        next.revision = task.revision + 1;
        // Whoever had already taken the open date keeps it, unless this edit names someone. A one-off keeps that on the task.
        // A form that turns a series into a one-off shows who holds the open date, so what it says is what is saved.
        const shown = !next.recurrence && !!expect?.occurrence;
        const claim = !shown && task.assigneeId === next.assigneeId ? open?.override?.assigneeId : undefined;
        if (claim !== undefined && !next.recurrence) next.assigneeId = claim;
        await saveTask(tx, next);
        if (open) {
          await tx.objectStore('occurrences').delete(open.id);
          await tx.objectStore('reminders').delete(open.id);
        }
        const user = await requireUser(tx, actor);
        const settled = occurrences.filter((o) => o.status !== 'open');
        const date = next.recurrence ? openingDate(next.recurrence, settled, settlingDay(next, user, now()), user.timezone) : next.dueDate;
        if (next.recurrence && !date) return { task: next, open: null };
        const first = makeOccurrence(next, date, 1);
        if (claim !== undefined && next.recurrence) first.override = { assigneeId: claim };
        await openDate(tx, next, first);
        return { task: next, open: first };
      });
    },

    /** Finish a date and pay for it once. Repeated or simultaneous calls change nothing further. */
    complete(actor: Id, occurrenceId: Id, version?: number): Promise<CompletionResult> {
      return write(ctx, async (tx) => {
        const found = await loadOccurrence(tx, actor, occurrenceId);
        if (found.occ.status === 'done') return { changed: false, reward: { coins: 0, xp: 0 }, next: null };
        if (found.occ.status === 'skipped') throw new DomainError('conflict', 'That date was skipped. Reopen it first.');
        const { occ, task } = await loadOpen(tx, actor, occurrenceId, 'finish', version);
        const user = await requireUser(tx, actor);
        occ.completions = await nextPayment(tx, occ.id);
        const next = await settle(tx, user, task, occ, 'done');
        const reward = REWARDS[occ.record!.effort];
        await tx.objectStore('ledger').add(ledgerEntry(ctx, {
          userId: actor, kind: 'task-reward', ...reward, occurrenceId: occ.id, key: `reward:${occ.id}:${occ.completions}`,
        }));
        return { changed: true, reward: { ...reward }, next };
      });
    },

    /**
     * Reopen a finished or skipped date. A finished one gives back exactly what
     * it paid. Purchases stay, and the coin balance may dip below zero. Only
     * the latest settled date of the current schedule can come back.
     */
    reopen(actor: Id, occurrenceId: Id): Promise<{ returned: { coins: number; xp: number } }> {
      return write(ctx, async (tx) => {
        const { occ, task, role } = await loadOccurrence(tx, actor, occurrenceId);
        if (occ.status === 'open') return { returned: { coins: 0, xp: 0 } };
        allow('reopen', actor, role, task, occ);
        if (task.deletedAt || task.archivedAt) throw new DomainError('conflict', 'Restore this task first.');
        if (occ.revision === 0) throw new DomainError('conflict', 'This was finished before Questkeep kept track of schedule changes, so it stays finished.');
        if (occ.revision !== task.revision) throw new DomainError('conflict', 'This task has a new schedule, so older dates stay finished.');
        const open = await openOf(tx, task.id);
        if (occ.successorId ? open?.id !== occ.successorId : open) throw new DomainError('conflict', 'A later date is already finished. Reopen that one first.');
        if (open) {
          await tx.objectStore('occurrences').delete(open.id);
          await tx.objectStore('reminders').delete(open.id);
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
        // A one-off takes its date from the task, which may have been edited since. So does a time whose zone changed.
        if (!task.recurrence) Object.assign(occ, { scheduledDate: task.dueDate, dueDate: task.dueDate, dueTime: task.dueTime });
        else if (occ.record && occ.record.timezone !== task.timezone) occ.dueTime = task.dueTime;
        // The assignee may have left the space since, and a one-off keeps its assignee on the task.
        const who = assigneeOf(task, occ), claim = occ.override?.assigneeId;
        const free = !who || !(await tx.objectStore('memberships').get(`${task.workspaceId}:${who}`));
        if (claim !== undefined && (free || !task.recurrence)) {
          const { assigneeId: _, ...rest } = occ.override!;
          occ.override = task.recurrence ? { ...rest, assigneeId: null } : Object.keys(rest).length ? rest : null;
          if (!task.recurrence) { task.assigneeId = free ? null : who; await saveTask(tx, task); }
        }
        Object.assign(occ, { status: 'open', settledAt: null, settledBy: null, successorId: null, record: null, version: occ.version + 1 } satisfies Partial<TaskOccurrence>);
        await tx.objectStore('occurrences').put(occ);
        await syncReminder(ctx, tx, task, occ, { reopened: true });
        return { returned };
      });
    },

    /** Pass over one date of a repeating task. No reward, and the series carries on. */
    skip(actor: Id, occurrenceId: Id, version?: number): Promise<TaskOccurrence | null> {
      return write(ctx, async (tx) => {
        if ((await loadOccurrence(tx, actor, occurrenceId)).occ.status === 'skipped') return null;
        const { occ, task } = await loadOpen(tx, actor, occurrenceId, 'finish', version);
        if (!task.recurrence) throw new DomainError('invalid', 'Only repeating tasks can be skipped.');
        return settle(tx, await requireUser(tx, actor), task, occ, 'skipped');
      });
    },

    /** Move one date. The series keeps its dates. */
    /** Leaving `time` undefined keeps the time it has. */
    reschedule(actor: Id, occurrenceId: Id, date: ISODate | null, time?: ISOTime | null, version?: number): Promise<void> {
      return write(ctx, async (tx) => {
        const { occ, task } = await loadOpen(tx, actor, occurrenceId, 'edit', version);
        if (date !== null && !isDate(date)) throw new DomainError('invalid', 'Enter a valid date.');
        if (time && !isTime(time)) throw new DomainError('invalid', 'Enter a valid time.');
        if (date === null && task.recurrence) throw new DomainError('invalid', 'A repeating task needs a date.');
        const was = timing(task, occ);
        occ.dueDate = date;
        occ.dueTime = date ? (time === undefined ? occ.dueTime : time) : null;
        if (!task.recurrence) {
          occ.scheduledDate = date;
          Object.assign(task, { dueDate: date, dueTime: occ.dueTime, reminder: date || task.reminder?.type === 'exact' ? task.reminder : null });
          await saveTask(tx, task);
        }
        await saveDate(tx, task, occ, was);
      });
    },

    /** Take an unassigned shared task, or hand one of yours back. For a repeating task this covers one date. */
    claim(actor: Id, occurrenceId: Id, take: boolean): Promise<void> {
      return write(ctx, async (tx) => {
        const { occ, task } = await loadOpen(tx, actor, occurrenceId, take ? 'claim' : 'release');
        const assigneeId = take ? actor : null;
        if (task.recurrence) occ.override = { ...occ.override, assigneeId };
        else { task.assigneeId = assigneeId; await saveTask(tx, task); }
        await saveDate(tx, task, occ);
      });
    },

    /** Says what the step should be, not "the other way round", so sending it twice changes nothing. */
    setStep(actor: Id, occurrenceId: Id, subtaskId: Id, done: boolean): Promise<void> {
      return write(ctx, async (tx) => {
        const { occ, task } = await loadOpen(tx, actor, occurrenceId, 'finish');
        if (!(occ.override?.subtasks ?? task.subtasks).some((s) => s.id === subtaskId)) throw new DomainError('not-found', 'That step is no longer on this task.');
        const others = occ.doneSubtasks.filter((x) => x !== subtaskId);
        if (done === (others.length < occ.doneSubtasks.length)) return;
        occ.doneSubtasks = done ? [...others, subtaskId] : others;
        // Steps are not part of any form, so checking one does not make an open editor out of date.
        await tx.objectStore('occurrences').put(occ);
      });
    },

    /** Copy a task, starting fresh. */
    duplicate(actor: Id, taskId: Id): Promise<Task> {
      return write(ctx, async (tx) => {
        const { task } = await loadTask(tx, actor, taskId);
        const user = await requireUser(tx, actor);
        const copy: Task = {
          ...task, id: ctx.newId(), title: `${task.title.slice(0, 290)} (copy)`, version: 1, revision: 1, createdBy: actor, createdAt: now(), updatedAt: now(), archivedAt: null, deletedAt: null,
          subtasks: task.subtasks.map((s) => ({ ...s, id: ctx.newId() })),
        };
        await tx.objectStore('tasks').add(copy);
        await openDate(tx, copy, copyOccurrence(copy, settlingDay(copy, user, now())));
        return copy;
      });
    },

    /** Archive, delete, or bring back a task. Deleting hides it. Its history stays, and so does any snooze. */
    setState(actor: Id, taskId: Id, state: 'active' | 'archived' | 'deleted'): Promise<void> {
      return write(ctx, async (tx) => {
        const { task, role } = await loadTask(tx, actor, taskId);
        const open = await openOf(tx, taskId);
        allow('edit', actor, role, task, open, true);
        Object.assign(task, { archivedAt: state === 'archived' ? now() : null, deletedAt: state === 'deleted' ? now() : null });
        await saveTask(tx, task);
        if (open && state === 'active') await syncReminder(ctx, tx, task, open);
      });
    },
  };
}
