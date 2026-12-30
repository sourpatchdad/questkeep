import { addDays, localParts, toInstant } from '../domain/dates.ts';
import type { Id, Reminder } from '../domain/types.ts';
import { write, type ServiceContext } from './context.ts';

export interface DueReminder { reminder: Reminder; title: string; workspaceName: string; dueDate: string | null; dueTime: string | null }

/**
 * Somewhere a reminder can be shown. The browser build has one: notifications
 * while the page is open. Server push or a phone app would be another.
 */
export interface DeliveryChannel {
  id: string;
  deliver(item: DueReminder): Promise<void>;
}

export type Snooze = 'ten-minutes' | 'hour' | 'tomorrow';

export function reminderService(ctx: ServiceContext) {
  return {
    /** Reminders whose time has come and that are still waiting on the person. */
    async due(actor: Id): Promise<DueReminder[]> {
      const now = ctx.clock.now();
      const out: DueReminder[] = [];
      for (const reminder of await ctx.db.getAllFromIndex('reminders', 'byUser', actor)) {
        if (reminder.status !== 'scheduled' || reminder.fireAt > now) continue;
        const [occ, task, space, member] = await Promise.all([
          ctx.db.get('occurrences', reminder.id), ctx.db.get('tasks', reminder.taskId),
          ctx.db.get('workspaces', reminder.workspaceId), ctx.db.get('memberships', `${reminder.workspaceId}:${actor}`),
        ]);
        if (!occ || occ.status !== 'open' || !task || task.deletedAt || task.archivedAt || !member) continue;
        out.push({ reminder, title: occ.override?.title ?? task.title, workspaceName: space!.name, dueDate: occ.dueDate, dueTime: occ.dueTime });
      }
      return out.sort((a, b) => b.reminder.fireAt - a.reminder.fireAt);
    },

    /** Hand newly due reminders to a channel, once each, even with several tabs open. */
    async deliver(actor: Id, channel: DeliveryChannel): Promise<number> {
      let sent = 0;
      for (const item of await this.due(actor)) {
        if (item.reminder.deliveredAt) continue;
        const mine = await write(ctx, async (tx) => {
          const r = await tx.objectStore('reminders').get(item.reminder.id);
          if (!r || r.deliveredAt) return false;
          await tx.objectStore('reminders').put({ ...r, deliveredAt: ctx.clock.now() });
          return true;
        });
        if (mine) { await channel.deliver(item); sent++; }
      }
      return sent;
    },

    snooze(actor: Id, id: Id, how: Snooze): Promise<void> {
      return write(ctx, async (tx) => {
        const r = await tx.objectStore('reminders').get(id);
        const user = await tx.objectStore('users').get(actor);
        if (!r || !user || r.userId !== actor) return;
        const now = ctx.clock.now();
        const fireAt = how === 'ten-minutes' ? now + 600_000 : how === 'hour' ? now + 3_600_000
          : toInstant(addDays(localParts(now, user.timezone).date, 1), user.settings.allDayReminderTime, user.timezone);
        await tx.objectStore('reminders').put({ ...r, fireAt, deliveredAt: null });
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
