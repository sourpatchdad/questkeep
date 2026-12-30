import type { Appearance } from '../art/character/compose.ts';
import { FixedClock } from '../domain/clock.ts';
import { addDays, localParts, toInstant, weekdayOf, type ISODate } from '../domain/dates.ts';
import type { RecurrenceRule, Weekday } from '../domain/recurrence.ts';
import type { Id, Task, TaskDraft, User, UserSettings } from '../domain/types.ts';
import { ledgerEntry, write, type ServiceContext } from '../services/context.ts';
import { peopleService } from '../services/people.ts';
import { shopService } from '../services/shop.ts';
import { emptyDraft, taskService } from '../services/tasks.ts';
import { STORES, type QuestDb } from './db.ts';

export const DEFAULT_SETTINGS: UserSettings = { theme: 'system', game: true, reduceMotion: false, allDayReminderTime: '09:00', browserNotifications: false };

export const STARTER_LOOK: Appearance = {
  build: 'slim', skin: 'honey', eyes: 'bright', eyeColor: 'dark', mouth: 'smile', detail: 'none', hair: 'tousled', hairColor: 'walnut',
  top: 'shirt', topDye: 'forest', bottom: 'trousers', bottomDye: 'bark', shoes: 'boots', shoeDye: 'bark', accessory: 'kerchief', accessoryDye: 'brick',
};

export async function clearAll(db: QuestDb): Promise<void> {
  const tx = db.transaction([...STORES], 'readwrite');
  await Promise.all([...STORES.map((s) => tx.objectStore(s).clear()), tx.done]);
}

async function addPerson(ctx: ServiceContext, id: Id, name: string, timezone: string): Promise<User> {
  const user: User = { id, name, timezone, settings: { ...DEFAULT_SETTINGS } };
  const spaceId = `space-${id}`;
  await write(ctx, async (tx) => {
    await tx.objectStore('users').put(user);
    await tx.objectStore('workspaces').put({ id: spaceId, name: 'Personal', kind: 'personal', plain: false, createdAt: ctx.clock.now() });
    await tx.objectStore('memberships').put({ id: `${spaceId}:${id}`, workspaceId: spaceId, userId: id, role: 'owner', shareCharacter: false, shareProgress: false });
  });
  return user;
}

/** An empty app for one real person: a personal space and nothing else. */
export async function seedOwn(ctx: ServiceContext, timezone: string, settings: Partial<UserSettings> = {}): Promise<Id> {
  await clearAll(ctx.db);
  const id = 'me';
  const user = await addPerson(ctx, id, 'Me', timezone);
  await write(ctx, async (tx) => {
    await tx.objectStore('users').put({ ...user, settings: { ...user.settings, ...settings } });
    await tx.objectStore('meta').put({ key: 'app', mode: 'own', actorId: id, schema: 1 });
  });
  return id;
}

/**
 * The demo: three spaces, a few people, and about two weeks of history. It runs
 * through the same services as the app with a clock set in the past, so every
 * coin on screen has a real ledger entry behind it. Same clock in, same data out.
 */
export async function seedDemo(db: QuestDb, nowMs: number, timezone: string): Promise<Id> {
  await clearAll(db);
  let n = 0;
  const clock = new FixedClock(nowMs);
  const ctx: ServiceContext = { db, clock, newId: () => `demo-${String(++n).padStart(4, '0')}`, changed: () => undefined };
  const tasks = taskService(ctx), shop = shopService(ctx), people = peopleService(ctx);
  const today = localParts(nowMs, timezone).date;
  const at = (date: ISODate, time = '08:00') => clock.set(toInstant(date, time, timezone));
  const day = (offset: number) => addDays(today, offset);

  at(day(-16));
  const [robin, sam, priya, jo] = ['robin', 'sam', 'priya', 'jo'] as const;
  await addPerson(ctx, robin, 'Robin', timezone);
  await addPerson(ctx, sam, 'Sam', timezone);
  await addPerson(ctx, priya, 'Priya', timezone);
  await addPerson(ctx, jo, 'Jo', timezone);

  await people.saveCharacter(robin, { name: 'Robin', pronouns: 'they/them', appearance: STARTER_LOOK });
  await people.saveCharacter(sam, { name: 'Sam', pronouns: '', appearance: { ...STARTER_LOOK, build: 'broad', skin: 'umber', hair: 'locs', hairColor: 'ink', eyes: 'dot', detail: 'stubble', top: 'jumper', topDye: 'lake', bottomDye: 'charcoal', accessory: 'none' } });
  await people.saveCharacter(priya, { name: 'Priya', pronouns: 'she/her', appearance: { ...STARTER_LOOK, skin: 'amber', hair: 'long', hairColor: 'ink', eyes: 'lashes', top: 'vest', topDye: 'plum', bottomDye: 'charcoal', accessory: 'glasses' } });

  const home = await people.createSpace(robin, { name: 'Maple Street', kind: 'household', plain: false });
  await people.addMember(robin, home.id, sam);
  await people.updateSharing(robin, home.id, { shareCharacter: true });
  await people.updateSharing(sam, home.id, { shareCharacter: true });
  const office = await people.createSpace(robin, { name: 'Field office', kind: 'team', plain: true });
  await people.addMember(robin, office.id, priya);
  await people.addMember(robin, office.id, jo);

  const mine = `space-${robin}`;
  const list = (space: Id, name: string, color: Parameters<typeof people.saveList>[2]['color'], icon: Parameters<typeof people.saveList>[2]['icon']) => people.saveList(robin, space, { name, color, icon });
  const around = await list(mine, 'Around the house', 'forest', 'home');
  const errands = await list(mine, 'Errands', 'amber', 'cart');
  const self = await list(mine, 'Looking after me', 'brick', 'heart');
  const money = await list(mine, 'Money', 'lake', 'book');
  const chores = await list(home.id, 'Chores', 'forest', 'leaf');
  const bills = await list(home.id, 'Bills', 'lake', 'book');
  const reports = await list(office.id, 'Reports', 'slate', 'briefcase');
  const clients = await list(office.id, 'Clients', 'plum', 'flag');

  const add = (who: Id, space: Id, title: string, d: Partial<TaskDraft> = {}): Promise<Task> => tasks.create(who, space, { ...emptyDraft(timezone), title, ...d });
  const calendar = (freq: 'day' | 'week' | 'month', start: ISODate, extra: object = {}): RecurrenceRule => ({ kind: 'calendar', freq, interval: 1, shortMonth: 'last-day', start, end: { type: 'never' }, ...extra });
  const steps = (...titles: string[]) => titles.map((title) => ({ id: ctx.newId(), title }));

  const plants = await add(robin, mine, 'Water the plants', { listId: around.id, effort: 'small', recurrence: calendar('week', day(-15), { weekdays: ['MO', 'WE', 'FR'] satisfies Weekday[] }), tags: ['plants'] });
  const walk = await add(robin, mine, 'Walk for 20 minutes', { listId: self.id, effort: 'small', recurrence: calendar('day', day(-15)) });
  const recycling = await add(robin, mine, 'Take the recycling to the curb', { listId: around.id, recurrence: calendar('week', day(-15), { weekdays: ['TH'] satisfies Weekday[] }), reminder: { type: 'before', minutes: 60 * 14 } });
  const quarter = addDays(today, 1);
  await add(robin, mine, 'Replace the HVAC filter', {
    listId: around.id, effort: 'large', notes: 'The filter is 16 x 25 x 1. Spares are on the shelf in the hall closet.',
    recurrence: calendar('month', quarter, { interval: 3, month: { mode: 'ordinal', ordinal: 1, day: 'SA' } }), subtasks: steps('Switch the system off', 'Slide in the new filter, arrow toward the furnace', 'Write the date on the frame'),
  });
  await add(robin, mine, 'Review household finances', {
    listId: money.id, effort: 'large', recurrence: calendar('month', quarter, { interval: 3, month: { mode: 'ordinal', ordinal: 3, day: 'TU' } }), reminder: { type: 'before', minutes: 1440 },
    subtasks: steps('Check subscriptions', 'Move savings', 'Look at the next three months'),
  });
  const soap = await add(sam, home.id, 'Clean the kitchen', { listId: chores.id, assigneeId: sam, recurrence: calendar('week', day(-15), { weekdays: ['SU'] satisfies Weekday[] }) });
  const report = await add(robin, office.id, 'Submit the monthly report', {
    listId: reports.id, assigneeId: robin, effort: 'large', priority: 2, reminder: { type: 'before', minutes: 1440 },
    recurrence: calendar('month', day(-15), { month: { mode: 'ordinal', ordinal: -1, day: 'weekday' } }),
  });
  await add(sam, `space-${sam}`, 'Buy a surprise birthday present for Robin', { dueDate: day(2) });

  // Two weeks of ordinary days.
  const finishOpen = async (task: Task, who: Id = robin) => {
    const open = (await db.getAllFromIndex('occurrences', 'byTask', task.id)).find((o) => o.status === 'open');
    const now = localParts(clock.now(), timezone).date;
    if (open && open.dueDate! <= now) await tasks.complete(who, open.id);
  };
  const oneOffs: [number, string, Partial<TaskDraft>][] = [
    [-14, 'Sharpen the kitchen knives', { listId: around.id }], [-12, 'Mail the insurance form', { listId: errands.id }],
    [-10, 'Schedule the eye exam', { listId: self.id, effort: 'small' }], [-8, 'Clear out the garage shelf', { listId: around.id, effort: 'large' }],
    [-5, 'Cancel the unused streaming plan', { listId: money.id, effort: 'small' }], [-3, 'Pick up the dry cleaning', { listId: errands.id }],
  ];
  for (let offset = -15; offset < 0; offset++) {
    at(day(offset), '17:30');
    if (offset !== -7 && offset !== -4) await finishOpen(walk);
    if (offset !== -1) await finishOpen(plants);
    await finishOpen(recycling);
    await finishOpen(soap, sam);
    if (offset < -2) await finishOpen(report);
    for (const [when, title, d] of oneOffs) if (when === offset) await tasks.complete(robin, `${(await add(robin, mine, title, { dueDate: day(when), ...d })).id}@once`);
  }

  at(day(-1), '18:00');
  await write(ctx, (tx) => tx.objectStore('ledger').add(ledgerEntry(ctx, { userId: robin, kind: 'demo-grant', coins: 560, xp: 0, key: 'demo-grant:robin' })));
  for (const [itemId, use] of [['knit-cap', false], ['walking-staff', true], ['pet-dog', true], ['meadow-tunic', false], ['decor-bench', true], ['decor-lantern-post', true]] as const) await shop.buy(robin, itemId, `seed-${itemId}`, { use });
  await shop.namePet(robin, 'pet-dog', 'Biscuit');

  // What is on the plate now.
  await add(robin, mine, 'Return the library books', { listId: errands.id, dueDate: day(-1) });
  at(today, '00:05');
  await add(robin, mine, 'Call the plumber about the kitchen tap', { listId: around.id, dueDate: today, dueTime: '14:00', priority: 3, reminder: { type: 'before', minutes: 30 }, notes: 'It drips from the base, not the spout.' });
  await add(robin, mine, 'Book a dental cleaning', { listId: self.id, dueDate: today, effort: 'small', reminder: { type: 'at-due' } });
  await add(robin, mine, 'Pick up a parcel from the post office', { listId: errands.id, dueDate: today });
  await add(robin, mine, 'Renew the car registration', { listId: money.id, dueDate: day(5), priority: 2, reminder: { type: 'before', minutes: 2880 }, tags: ['car'] });
  await add(robin, mine, 'Plan a menu for Saturday dinner', { dueDate: day(3) });
  await add(robin, mine, 'Find a trail map for spring');
  await add(robin, mine, 'Ask Lee for the bread recipe');

  await add(sam, home.id, 'Buy dish soap and sponges', { listId: chores.id, dueDate: today, effort: 'small' });
  await add(robin, home.id, 'Vacuum the stairs', { listId: chores.id, recurrence: calendar('week', today, { interval: 2, weekdays: [(['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const)[weekdayOf(today) - 1]!] }) });
  await add(robin, home.id, 'Pay the electric bill', { listId: bills.id, assigneeId: robin, recurrence: calendar('month', day(1), { month: { mode: 'dates', days: [31] } }), reminder: { type: 'before', minutes: 2880 } });
  await add(sam, home.id, 'Fix the loose stair rail', { listId: chores.id, assigneeId: sam, dueDate: day(2) });

  await add(robin, office.id, 'Follow up with Hartwell Supply', { listId: clients.id, assigneeId: robin, dueDate: today, recurrence: { kind: 'after-completion', interval: 14, unit: 'day', start: today, end: { type: 'never' } } });
  await add(priya, office.id, 'Review the safety checklist', { listId: reports.id, assigneeId: priya, dueDate: today });
  await add(jo, office.id, 'Order printer toner', { dueDate: day(1), effort: 'small' });

  await write(ctx, (tx) => tx.objectStore('meta').put({ key: 'app', mode: 'demo', actorId: robin, schema: 1 }));
  return robin;
}
