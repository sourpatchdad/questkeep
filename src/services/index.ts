import { DB_NAME, openQuestDb, type DbEvents, type Meta, type QuestDb, type Tx } from '../data/db.ts';
import { seedDemo, seedOwn } from '../data/seed.ts';
import { systemClock, type Clock } from '../domain/clock.ts';
import type { Id, UserSettings } from '../domain/types.ts';
import type { Services } from './api.ts';
import { backupService, replaceAll } from './backup.ts';
import { write, type ServiceContext } from './context.ts';
import { load } from './load.ts';
import { peopleService } from './people.ts';
import { reminderService } from './reminders.ts';
import { shopService } from './shop.ts';
import { taskService } from './tasks.ts';

/**
 * The browser build's whole back end. Every method takes the acting person
 * first and checks what they may do. The screens see only what `api.ts` names.
 * The few extra reads here serve `load` and the tests.
 */
export function createServices(db: QuestDb, clock: Clock = systemClock, changed: () => void = () => undefined, newId: () => Id = () => crypto.randomUUID()) {
  const ctx: ServiceContext = { db, clock, newId, changed };
  /** Starting fresh is for an empty app. Anything already stored needs a clear yes first. */
  async function begin(replace: boolean, fill: (tx: Tx) => Promise<unknown>, forget: boolean): Promise<void> {
    await replaceAll(ctx, fill, { forget, onlyIfEmpty: !replace });
  }
  return {
    clock,
    tasks: taskService(ctx),
    shop: shopService(ctx),
    people: peopleService(ctx),
    reminders: reminderService(ctx),
    backup: backupService(ctx),
    session: {
      current: (): Promise<Meta | undefined> => db.get('meta', 'app'),
      load: (space: Id | null) => load(ctx, space),
      /** Fill the app with the demo. A person's own data is set aside first and can be put back. */
      startDemo: (timezone: string, { replace = false } = {}): Promise<void> => begin(replace, (tx) => seedDemo(ctx, tx, timezone), false),
      /** Start an empty app. Replacing your own data this way is how you erase it, so no copy is kept. Leaving the demo keeps every copy. */
      startOwn: (timezone: string, { replace = false, settings }: { replace?: boolean; settings?: Partial<UserSettings> } = {}): Promise<void> => begin(replace, (tx) => seedOwn({ ...ctx, tx }, timezone, settings), true),
      /** Move what is stored into the set-aside copy and leave the app empty. For data that cannot be opened. */
      setAside: (): Promise<void> => replaceAll(ctx, async () => undefined, { copy: 'any' }),
      /** Demo only: look at the app as someone else. Stands in for signing in. */
      async actAs(userId: Id): Promise<void> {
        await write(ctx, async (tx) => {
          const meta = await tx.objectStore('meta').get('app');
          if (meta?.mode === 'demo' && (await tx.objectStore('users').get(userId))) await tx.objectStore('meta').put({ ...meta, actorId: userId });
        });
      },
      async demoPeople(): Promise<{ id: Id; name: string }[]> { return (await db.getAll('users')).map((u) => ({ id: u.id, name: u.name })); },
    },
  };
}

export type { Services };

/** Open the real browser database and keep other tabs in step. */
export async function openServices(onChange: () => void, on: DbEvents = {}): Promise<Services> {
  const channel = 'BroadcastChannel' in globalThis ? new BroadcastChannel('questkeep') : null;
  if (channel) channel.onmessage = onChange;
  return createServices(await openQuestDb(DB_NAME, on), systemClock, () => { onChange(); channel?.postMessage('changed'); });
}
