import type { Meta } from '../data/db.ts';
import { localParts } from '../domain/dates.ts';
import type { Character, Id, User } from '../domain/types.ts';
import { openRows, type SpaceSnapshot } from '../domain/views.ts';
import { read, type ServiceContext } from './context.ts';
import { peopleService, type PartyMember, type SpaceSummary } from './people.ts';
import { reminderService, type DueReminder } from './reminders.ts';
import { shopService, type Belongings } from './shop.ts';
import { taskService } from './tasks.ts';

export interface AppData {
  session: Meta;
  user: User;
  character: Character | null;
  belongings: Belongings;
  spaces: (SpaceSummary & { dueToday: number })[];
  space: SpaceSnapshot;
  party: PartyMember[];
  reminders: DueReminder[];
}

/** `empty` is a first visit. `damaged` means something is stored but it does not add up, and must never be mistaken for empty. */
export type Loaded = { state: 'empty' } | { state: 'damaged'; reason: string } | { state: 'ready'; data: AppData };

/** Everything the screen needs, read at one moment, so coins and tasks never disagree. */
export const load = (outer: ServiceContext, wanted: Id | null): Promise<Loaded> => read(outer, async (tx) => {
  const ctx = { ...outer, tx };
  const tasks = taskService(ctx), people = peopleService(ctx);
  const session = await tx.objectStore('meta').get('app');
  if (!session) {
    const left = (await tx.objectStore('users').count()) + (await tx.objectStore('tasks').count());
    return left ? { state: 'damaged', reason: 'There are tasks here, but the record of whose they are is missing.' } : { state: 'empty' };
  }
  const me = session.actorId;
  const [user, character, belongings, summaries] = await Promise.all([people.user(me), people.character(me), shopService(ctx).belongings(me), people.spaces(me)]);
  if (!user) return { state: 'damaged', reason: 'The person these tasks belong to is missing.' };
  if (!summaries.length) return { state: 'damaged', reason: 'The space these tasks belong to is missing.' };
  const today = localParts(ctx.clock.now(), user.timezone).date;
  const snapshots = await Promise.all(summaries.map((x) => tasks.space(me, x.id)));
  const spaces = summaries.map((x, i) => ({ ...x, dueToday: openRows(snapshots[i]!, today).filter((r) => r.due && r.due.date <= today && !r.locked).length }));
  const space = snapshots[Math.max(0, summaries.findIndex((x) => x.id === wanted))]!;
  const [party, reminders] = await Promise.all([space.space.kind === 'personal' || space.space.plain ? [] : people.party(me, space.space.id), reminderService(ctx).due(me)]);
  return { state: 'ready', data: { session, user, character: character ?? null, belongings, spaces, space, party, reminders } };
});
