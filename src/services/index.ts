import { openQuestDb, type Meta, type QuestDb } from '../data/db.ts';
import { clearAll, seedDemo, seedOwn } from '../data/seed.ts';
import { systemClock, type Clock } from '../domain/clock.ts';
import type { Id, UserSettings } from '../domain/types.ts';
import { backupService } from './backup.ts';
import { write, type ServiceContext } from './context.ts';
import { peopleService } from './people.ts';
import { reminderService } from './reminders.ts';
import { shopService } from './shop.ts';
import { taskService } from './tasks.ts';

/**
 * The app's whole back end. Every method takes the acting person first and
 * checks what they may do, so a server can stand behind the same calls later.
 */
export function createServices(db: QuestDb, clock: Clock = systemClock, changed: () => void = () => undefined, newId: () => Id = () => crypto.randomUUID()) {
  const ctx: ServiceContext = { db, clock, newId, changed };
  return {
    clock,
    tasks: taskService(ctx),
    shop: shopService(ctx),
    people: peopleService(ctx),
    reminders: reminderService(ctx),
    backup: backupService(ctx),
    session: {
      current: (): Promise<Meta | undefined> => db.get('meta', 'app'),
      async startDemo(timezone: string): Promise<void> { await seedDemo(db, clock.now(), timezone); changed(); },
      async startOwn(timezone: string, settings?: Partial<UserSettings>): Promise<void> { await seedOwn(ctx, timezone, settings); },
      /** Demo only: look at the app as someone else. Stands in for signing in. */
      async actAs(userId: Id): Promise<void> {
        await write(ctx, async (tx) => {
          const meta = await tx.objectStore('meta').get('app');
          if (meta?.mode === 'demo' && (await tx.objectStore('users').get(userId))) await tx.objectStore('meta').put({ ...meta, actorId: userId });
        });
      },
      async demoPeople(): Promise<{ id: Id; name: string }[]> { return (await db.getAll('users')).map((u) => ({ id: u.id, name: u.name })); },
      async erase(): Promise<void> { await clearAll(db); changed(); },
    },
  };
}

export type Services = ReturnType<typeof createServices>;

/** Open the real browser database and keep other tabs in step. */
export async function openServices(onChange: () => void): Promise<Services> {
  const channel = 'BroadcastChannel' in globalThis ? new BroadcastChannel('questkeep') : null;
  if (channel) channel.onmessage = onChange;
  return createServices(await openQuestDb(), systemClock, () => { onChange(); channel?.postMessage('changed'); });
}
