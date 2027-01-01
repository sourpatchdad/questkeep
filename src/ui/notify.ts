import { formatShort, formatTime } from '../domain/dates.ts';
import type { DeliveryChannel } from '../services/reminders.ts';
import { dayHere } from './files.ts';

export type Permission = 'unsupported' | 'default' | 'granted' | 'denied';
export const notificationPermission = (): Permission => ('Notification' in window ? Notification.permission : 'unsupported');

/** Shows system notifications while this page is open. Background delivery needs a server. */
export const browserChannel: DeliveryChannel = {
  id: 'browser',
  ready: () => notificationPermission() === 'granted',
  async deliver(item) {
    const when = item.dueDate ? `Due ${formatShort(item.dueDate, dayHere(Date.now()))}${item.dueTime ? ` at ${formatTime(item.dueTime)}` : ''}` : undefined;
    new Notification(item.title, { body: when, tag: item.reminder.id, icon: 'icon.png' });
  },
};
