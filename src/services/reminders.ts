import type { Tx } from '../data/db.ts';
import { addDays, localParts, toInstant } from '../domain/dates.ts';
import { makeReminder, recipientOf } from '../domain/schedule.ts';
import type { Id, Reminder, Task, TaskOccurrence, User } from '../domain/types.ts';
import { read, write, type ServiceContext } from './context.ts';

export interface DueReminder { reminder: Reminder; title: string; workspaceName: string; dueDate: string | null; dueTime: string | null }

/**
 * Somewhere a reminder can be shown. The browser build has one: notifications
 * while the page is open. Server push or a phone app would be another.
 */
export interface DeliveryChannel {
  id: string;
  /** False while it cannot show anything, such as before permission is given. Nothing is tried or marked. */
  ready(): boolean;
  /** Resolve once it is on screen. Reject when it could not be shown, and it will be tried again. */
  deliver(item: DueReminder): Promise<void>;
}

export type Snooze = 'ten-minutes' | 'hour' | 'tomorrow';

const MINUTE = 60_000;
/** After this many failures a reminder waits in the app and stops trying to pop up. */
export const MAX_ATTEMPTS = 5;
/** How long one try may take before another tab may take over. */
export const LEASE = MINUTE;

async function recipient(tx: Tx, task: Task, occ: TaskOccurrence): Promise<User | null> {
  const id = recipientOf(task, occ, await tx.objectStore('memberships').index('byWorkspace').getAll(task.workspaceId));
  return (id && (await tx.objectStore('users').get(id))) || null;
}

/**
 * Bring one date's reminder in line with its task. When it would still go to
 * the same person at the same moment, the stored one stays as it is, with its
 * snooze, dismissal, and delivery intact. With `keepRung`, so does one that
 * already rang, whatever its new moment would have been. With `retimed`,
 * someone just gave the date this moment, so if it is still ahead it rings.
 */
export async function syncReminder(ctx: ServiceContext, tx: Tx, task: Task, occ: TaskOccurrence, { reopened = false, keepRung = false, retimed = false } = {}): Promise<void> {
  const store = tx.objectStore('reminders');
  const who = occ.status === 'open' && task.reminder ? await recipient(tx, task, occ) : null;
  const want = who && makeReminder(task, occ, who);
  if (!want) return store.delete(occ.id);
  const had = await store.get(occ.id);
  const now = ctx.clock.now();
  if (had && had.dueAt === want.dueAt && had.userId === want.userId && !(retimed && want.dueAt > now)) return;
  // A snooze or a dismissal shows that it rang, even when an earlier change of settings moved its moment ahead.
  const rang = had && (had.dueAt <= now || had.fireAt !== had.dueAt || had.status === 'dismissed' || had.deliveredAt !== null);
  if (keepRung && rang && had.userId === want.userId) { await store.put({ ...had, dueAt: want.dueAt }); return; }
  // One whose moment has long passed stays quiet instead of firing late.
  if (want.dueAt < now - 24 * 60 * MINUTE) want.status = 'dismissed';
  // Undoing a finished task brings its reminder back to the list without a second pop-up.
  else if (reopened && want.dueAt <= now) want.deliveredAt = now;
  await store.put(want);
}

export function reminderService(ctx: ServiceContext) {
  /** The reminder with its task, if it is this person's to see right now. */
  async function live(tx: Tx, actor: Id, id: Id): Promise<DueReminder | null> {
    const reminder = await tx.objectStore('reminders').get(id);
    if (!reminder || reminder.userId !== actor || reminder.status !== 'scheduled' || reminder.fireAt > ctx.clock.now()) return null;
    const [occ, task, space, member] = await Promise.all([
      tx.objectStore('occurrences').get(id), tx.objectStore('tasks').get(reminder.taskId),
      tx.objectStore('workspaces').get(reminder.workspaceId), tx.objectStore('memberships').get(`${reminder.workspaceId}:${actor}`),
    ]);
    if (occ?.status !== 'open' || !task || task.deletedAt || task.archivedAt || !space || !member) return null;
    return { reminder, title: occ.override?.title ?? task.title, workspaceName: space.name, dueDate: occ.dueDate, dueTime: occ.dueTime };
  }

  /** Reminders whose time has come and that are still waiting on the person. This list never depends on notifications. */
  const due = (actor: Id): Promise<DueReminder[]> => read(ctx, async (tx) => {
    const ids = await tx.objectStore('reminders').index('byUser').getAllKeys(actor);
    const found = await Promise.all(ids.map((id) => live(tx, actor, id)));
    return found.filter((x) => x !== null).sort((a, b) => b.reminder.fireAt - a.reminder.fireAt);
  });

  /** Reserve a reminder for one try, checking everything again now that no other tab can interfere. */
  const claim = (actor: Id, id: Id): Promise<DueReminder | null> => write(ctx, async (tx) => {
    const item = await live(tx, actor, id);
    if (!item) return null;
    const { reminder: r } = item, now = ctx.clock.now();
    if (r.deliveredAt || r.attempts >= MAX_ATTEMPTS || (r.holdUntil && r.holdUntil > now)) return null;
    const held: Reminder = { ...r, attempts: r.attempts + 1, holdUntil: now + LEASE };
    await tx.objectStore('reminders').put(held);
    return { ...item, reminder: held };
  });

  const settle = (item: Reminder, shown: boolean): Promise<void> => write(ctx, async (tx) => {
    const r = await tx.objectStore('reminders').get(item.id);
    // Snoozed, reassigned, or moved while it was being shown: that is a new event, so leave it alone.
    if (!r || r.dueAt !== item.dueAt || r.fireAt !== item.fireAt || r.userId !== item.userId) return;
    const now = ctx.clock.now();
    await tx.objectStore('reminders').put(shown ? { ...r, deliveredAt: now, holdUntil: null } : { ...r, holdUntil: now + MINUTE * 2 ** (item.attempts - 1) });
  });

  return {
    due,

    /**
     * Show newly due reminders through a channel, once each, even with several
     * tabs open. A reminder counts as delivered only after the channel says so.
     */
    async deliver(actor: Id, channel: DeliveryChannel): Promise<{ shown: number; failed: number }> {
      const out = { shown: 0, failed: 0 };
      if (!channel.ready()) return out;
      for (const { reminder } of await due(actor)) {
        if (reminder.deliveredAt || reminder.attempts >= MAX_ATTEMPTS) continue;
        const item = await claim(actor, reminder.id);
        if (!item) continue;
        let shown = true;
        try { await channel.deliver(item); } catch { shown = false; }
        await settle(item.reminder, shown);
        out[shown ? 'shown' : 'failed']++;
      }
      return out;
    },

    snooze(actor: Id, id: Id, how: Snooze): Promise<void> {
      return write(ctx, async (tx) => {
        const r = await tx.objectStore('reminders').get(id);
        const user = await tx.objectStore('users').get(actor);
        if (!r || !user || r.userId !== actor) return;
        const now = ctx.clock.now();
        const fireAt = how === 'ten-minutes' ? now + 10 * MINUTE : how === 'hour' ? now + 60 * MINUTE
          : toInstant(addDays(localParts(now, user.timezone).date, 1), user.settings.allDayReminderTime, user.timezone);
        await tx.objectStore('reminders').put({ ...r, status: 'scheduled', fireAt, deliveredAt: null, attempts: 0, holdUntil: null });
      });
    },

    dismiss(actor: Id, id: Id): Promise<void> {
      return write(ctx, async (tx) => {
        const r = await tx.objectStore('reminders').get(id);
        if (r?.userId === actor) await tx.objectStore('reminders').put({ ...r, status: 'dismissed' });
      });
    },
  };
}
