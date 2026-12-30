import 'fake-indexeddb/auto';
import { openQuestDb, type QuestDb } from '../data/db.ts';
import { FixedClock } from '../domain/clock.ts';
import type { TaskDraft } from '../domain/types.ts';
import { createServices } from './index.ts';
import { emptyDraft } from './tasks.ts';

export const ZONE = 'America/Chicago';
let dbs = 0;

export interface Kit {
  s: ReturnType<typeof createServices>;
  /** A second copy of the app on the same database, like another browser tab. */
  otherTab: () => Promise<ReturnType<typeof createServices>>;
  clock: FixedClock;
  db: QuestDb;
  me: string;
  space: string;
  add: (title: string, d?: Partial<TaskDraft>) => Promise<{ taskId: string; occ: () => Promise<string> }>;
}

/** A fresh, empty app for one person. The clock starts at 9 AM on Tuesday, January 5, 2027. */
export async function kit(): Promise<Kit> {
  const name = `test-${++dbs}`;
  const clock = new FixedClock('2027-01-05T15:00:00Z');
  const db = await openQuestDb(name);
  let n = 0;
  const ids = (prefix: string) => () => `${prefix}${++n}`;
  const s = createServices(db, clock, undefined, ids('a'));
  await s.session.startOwn(ZONE);
  const me = 'me', space = 'space-me';
  return {
    s, clock, db, me, space,
    otherTab: async () => createServices(await openQuestDb(name), clock, undefined, ids('b')),
    add: async (title, d = {}) => {
      const task = await s.tasks.create(me, space, { ...emptyDraft(ZONE), title, ...d });
      return {
        taskId: task.id,
        occ: async () => (await db.getAllFromIndex('occurrences', 'byTask', task.id)).find((o) => o.status === 'open')!.id,
      };
    },
  };
}
