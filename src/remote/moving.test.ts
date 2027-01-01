import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { STARTER_LOOK } from '../art/character/starter.ts';
import type { Stores } from '../data/db.ts';
import { addDays } from '../domain/dates.ts';
import { DomainError } from '../domain/errors.ts';
import type { RecurrenceRule } from '../domain/recurrence.ts';
import { occurrenceId } from '../domain/schedule.ts';
import type { Task, TaskDraft, TaskOccurrence } from '../domain/types.ts';
import { emptyDraft } from '../services/tasks.ts';
import { openBackup } from '../services/backupFile.ts';
import { kit, ZONE, type Kit } from '../services/testKit.ts';
import { pack, type Packed } from './moving.ts';

const weekly: RecurrenceRule = { kind: 'calendar', freq: 'week', interval: 1, weekdays: ['TU', 'FR'], shortMonth: 'last-day', start: '2027-01-05', end: { type: 'never' } };
const draft = (d: Partial<TaskDraft>): TaskDraft => ({ ...emptyDraft(ZONE), ...d });
const open = async (k: Kit, task: string) => (await k.db.getAllFromIndex('occurrences', 'byTask', task)).find((o) => o.status === 'open')!;
const finish = async (k: Kit, task: string) => { const o = await open(k, task); await k.s.tasks.complete(k.me, o.id, o.version); return o.id; };

/** One person's browser after a while, with something of everything in it. */
async function lived(): Promise<string> {
  const k = await kit(), { s, me, space } = k, add = async (d: Partial<TaskDraft>, where = space) => (await s.tasks.create(me, where, draft(d))).id;
  const garden = await s.people.saveList(me, space, { name: 'Garden', color: 'forest', icon: 'leaf' });
  const water = await add({ title: 'Water the beds', notes: 'Not the cactus.', listId: garden.id, recurrence: weekly, dueDate: '2027-01-05', dueTime: '18:30', reminder: { type: 'before', minutes: 30 }, tags: ['garden'], priority: 2, subtasks: [{ id: 'one', title: 'Front' }, { id: 'two', title: 'Back' }] });
  await finish(k, water);
  await s.tasks.skip(me, (await open(k, water)).id);
  const now = (await k.db.get('tasks', water))!;
  // Only this date, with other steps, one of them done.
  await s.tasks.update(me, water, { ...now, title: 'Water everything', subtasks: [{ id: 'one', title: 'Front' }], assigneeId: me }, { scope: 'one' });
  await s.tasks.setStep(me, (await open(k, water)).id, 'one', true);
  const paint = await add({ title: 'Paint the fence', effort: 'large' });
  await s.tasks.reopen(me, await finish(k, paint));
  await finish(k, paint);
  const moved = await add({ title: 'Change filters', recurrence: { ...weekly, freq: 'day', weekdays: undefined } as RecurrenceRule, dueDate: '2027-01-05' });
  await finish(k, moved); await finish(k, moved);
  await s.tasks.update(me, moved, { ...(await k.db.get('tasks', moved))!, recurrence: { kind: 'after-completion', interval: 3, unit: 'day', start: '2027-01-06', end: { type: 'count', count: 2 } }, dueDate: '2027-01-06' });
  await finish(k, moved); await finish(k, moved);
  const calls = await add({ title: 'Call the plumber', dueDate: '2027-01-05', dueTime: '09:05', reminder: { type: 'at-due' } });
  const snoozed = await add({ title: 'Renew the library card', dueDate: '2027-01-05', dueTime: '09:10', reminder: { type: 'at-due' } });
  await add({ title: 'All day, with a reminder', dueDate: '2027-02-01', reminder: { type: 'at-due' } });
  await add({ title: 'No date at all 🎈' });
  await s.tasks.setState(me, await add({ title: 'Old plan', dueDate: '2027-03-01', reminder: { type: 'at-due' } }), 'archived');
  await s.tasks.setState(me, await add({ title: 'Mistake' }), 'deleted');
  k.clock.advance(15 * 60_000);
  await s.reminders.dismiss(me, (await open(k, calls)).id);
  await s.reminders.snooze(me, (await open(k, snoozed)).id, 'tomorrow');
  // Coins from a space that does not come along.
  const shared = await s.people.createSpace(me, { name: 'Maple Street', kind: 'household', plain: false });
  for (let i = 0; i < 8; i++) await finish(k, await add({ title: `Shared ${i}`, effort: 'large' }, shared.id));
  await s.tasks.reopen(me, await finish(k, await add({ title: 'Shared, reopened' }, shared.id)));
  await s.people.saveCharacter(me, { name: 'Wren', pronouns: 'they/them', appearance: STARTER_LOOK });
  await s.shop.buy(me, 'knit-cap', 'r1', { use: true });
  await s.shop.buy(me, 'decor-bench', 'r2', { use: true });
  await s.people.saveLook(me, 'Winter', { head: 'knit-cap' });
  await s.people.saveLook(me, 'At home', {});
  await s.people.saveLook(me, 'Autumn', { head: 'knit-cap' });
  await s.people.updateSettings(me, { theme: 'dark', allDayReminderTime: '07:45' });
  return s.backup.exportAll();
}

/** Odd behavior, as in random.test.ts, over three tasks and with reminders. */
async function wandered(seed: number): Promise<string> {
  const k = await kit();
  const roll = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
  const pick = <T>(from: readonly T[]): T => from[roll(from.length)]!;
  const today = () => new Date(k.clock.now()).toISOString().slice(0, 10);
  const any = (): TaskDraft => {
    const start = addDays(today(), pick([-9, -1, 0, 4]));
    const end = pick([{ type: 'never' as const }, { type: 'count' as const, count: 3 }, { type: 'until' as const, date: addDays(today(), 20) }]);
    const recurrence = pick<RecurrenceRule | null>([null, { ...weekly, start, end }, { kind: 'after-completion', interval: pick([1, 3]), unit: 'day', start, end }, { kind: 'calendar', freq: 'day', interval: 2, shortMonth: 'last-day', start, end }]);
    return draft({ title: pick(['Walk', 'Run', 'Swim']), effort: pick(['small', 'medium', 'large']), recurrence, dueDate: recurrence ? start : pick([null, today()]), dueTime: recurrence ? pick([null, '09:00']) : null, reminder: recurrence ? pick([null, { type: 'at-due' }]) : null });
  };
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) ids.push((await k.s.tasks.create(k.me, k.space, any())).id);
  for (let step = 0; step < 50; step++) {
    const id = pick(ids), dates = await k.db.getAllFromIndex('occurrences', 'byTask', id), now = dates.find((o) => o.status === 'open'), settled = dates.filter((o) => o.status !== 'open');
    try {
      await pick<() => Promise<unknown>>([
        async () => k.clock.advance(pick([1, 26, 75]) * 3_600_000),
        async () => now && k.s.tasks.complete(k.me, now.id), async () => now && k.s.tasks.complete(k.me, now.id), async () => now && k.s.tasks.skip(k.me, now.id),
        async () => settled.length && k.s.tasks.reopen(k.me, pick(settled).id),
        () => k.s.tasks.update(k.me, id, any()),
        async () => now && k.s.tasks.reschedule(k.me, now.id, addDays(today(), 3)),
        async () => now && k.s.reminders.dismiss(k.me, now.id),
        () => k.s.tasks.setState(k.me, id, pick(['archived', 'active', 'active', 'deleted'])),
      ])();
    } catch (e) { if (!(e instanceof DomainError)) throw e; }
  }
  return k.s.backup.exportAll();
}

const old = () => readFileSync(new URL('../services/fixtures/v1-edited.json', import.meta.url), 'utf8');

describe('packing what goes to a server', () => {
  // The server's tests bring over exactly these. To accept a change you meant to make: npm run contracts
  it('makes the files that the server is tested with', async () => {
    const cases: Record<string, unknown> = { lived: pack(await lived()).body, 'first version': pack(old()).body };
    for (let seed = 1; seed <= 25; seed++) cases[`wandered ${seed}`] = pack(await wandered(seed * 7919)).body;
    await expect(`${JSON.stringify(cases)}\n`).toMatchFileSnapshot('../../contracts/cases/moving.json');
  });

  it('takes only the personal space, and says what stays behind', async () => {
    const text = await lived(), packed = pack(text), sent = JSON.stringify(packed.body);
    expect(packed.left).toEqual(['Maple Street']);
    expect(packed.body.tasks.map((t) => t.draft.title)).not.toContain('Shared 0');
    for (const word of ['Shared', 'Maple Street']) { expect(text).toContain(word); expect(sent).not.toContain(word); }
    // Every coin, from every space.
    expect(packed.body.ledger.reduce((n, e) => n + e.coins, 0)).toBe((JSON.parse(text).stores as Stores).ledger.reduce((n: number, e) => n + (e as { coins: number }).coins, 0));
  });

  it('refuses the demo, a damaged file, and something else', async () => {
    const demo = readFileSync(new URL('../services/fixtures/v1-demo.json', import.meta.url), 'utf8');
    expect(() => pack(demo)).toThrow('from the demo');
    expect(() => pack('{}')).toThrow('not a Questkeep backup');
    const hurt = JSON.parse(await lived()) as { stores: { occurrences: TaskOccurrence[] } };
    hurt.stores.occurrences = hurt.stores.occurrences.slice(1);
    expect(() => pack(JSON.stringify(hurt))).toThrow('damaged');
  });
});

describe('text that a server cannot hold', () => {
  it('loses half an emoji and nothing else', async () => {
    const k = await kit();
    const long = await k.s.tasks.create(k.me, k.space, draft({ title: `${'a'.repeat(289)}🎈 and more` }));
    await k.s.tasks.duplicate(k.me, long.id);
    const text = await k.s.backup.exportAll(), titles = pack(text).body.tasks.map((t) => t.draft.title);
    expect(titles.some((t) => /\p{Surrogate}/u.test(t))).toBe(false);
    expect(titles).toContain(`${'a'.repeat(289)}🎈 and more`);
  });
});

/* server/tests/test_export.py brings every case over and writes down the backup that comes out again. */
describe('a backup from a server', () => {
  const read = <T>(name: string) => JSON.parse(readFileSync(new URL(`../../contracts/cases/${name}.json`, import.meta.url), 'utf8')) as Record<string, T>;
  const before = read<Packed['body']>('moving'), files = read<object>('exports');
  it.each(Object.keys(before))('opens here with the same tasks and the same balance: %s', async (name) => {
    const text = JSON.stringify(files[name]), { stores } = openBackup(text), tasks = new Map((stores.tasks as Task[]).map((t) => [t.id, t]));
    for (const o of stores.occurrences as TaskOccurrence[]) {
      // Dates are looked up by this name, so the next one that opens cannot collide with one that is there.
      const task = tasks.get(o.taskId)!;
      if (o.revision === task.revision) expect(o.id).toBe(occurrenceId(task, o.scheduledDate, o.position));
    }
    expect(outline(pack(text).body)).toEqual(outline(before[name]!));
    // It also goes in, and work goes on from there.
    const k = await kit();
    await k.s.backup.importAll(text);
    const me = (await k.db.get('meta', 'app'))!.actorId, hidden = (t: Task) => t.archivedAt !== null || t.deletedAt !== null;
    for (const o of (stores.occurrences as TaskOccurrence[]).filter((x) => x.status === 'open' && !hidden(tasks.get(x.taskId)!))) await k.s.tasks.complete(me, o.id);
    expect((await openBackupOf(k)).problems).toBe(0);
  });
});

const openBackupOf = async (k: Kit) => ({ problems: openBackup(await k.s.backup.exportAll()) ? 0 : 1 });

/** What has to be the same on the other side. Ids are new there. */
function outline(b: Packed['body']) {
  const title = new Map(b.tasks.map((t) => [t.id, t.draft.title])), list = new Map(b.lists.map((l) => [l.id, l.name]));
  // A database keeps fields in an order of its own.
  const inOrder = (_: string, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1))) : v);
  const sorted = (rows: unknown[]) => rows.map((r) => JSON.stringify(r, inOrder)).sort();
  return {
    balance: [b.ledger.reduce((n, e) => n + e.coins, 0), b.ledger.reduce((n, e) => n + e.xp, 0)],
    lists: sorted(b.lists.map(({ id: _, ...l }) => l)),
    tasks: sorted(b.tasks.map(({ id: _, draft: { listId, assigneeId, ...draft }, ...t }) => ({ ...t, draft, list: listId && list.get(listId), mine: assigneeId === b.me }))),
    dates: sorted(b.dates.map((d) => [title.get(d.taskId), d.revision, d.position, d.version, d.scheduledDate, d.dueDate, d.dueTime, d.status, d.settledAt, d.completions, d.override && { ...d.override, assigneeId: d.override.assigneeId === b.me }, d.record && { ...d.record, listId: null, assigneeId: d.record.assigneeId === b.me, approximate: false }])),
    character: b.character, inventory: sorted(b.inventory), equipped: b.equipped, placed: [...b.placed].sort(), settings: b.settings,
  };
}
