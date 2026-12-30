import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { upgradeFrom1 } from '../data/upgrade.ts';
import type { Stores } from '../data/db.ts';
import { parseQuickAdd } from '../domain/quickAdd.ts';
import type { CalendarRule } from '../domain/recurrence.ts';
import { refusal } from '../domain/permissions.ts';
import type { Reminder, TaskDraft } from '../domain/types.ts';
import { historyRows } from '../domain/views.ts';
import { checkStores } from './backupCheck.ts';
import { emptyDraft } from './tasks.ts';
import { kit, ZONE, type Kit } from './testKit.ts';

let k: Kit;
beforeEach(async () => { k = await kit(); });
const daily = (start = '2027-01-05'): CalendarRule => ({ kind: 'calendar', freq: 'day', interval: 1, shortMonth: 'last-day', start, end: { type: 'never' } });
const draft = (d: Partial<TaskDraft>): TaskDraft => ({ ...emptyDraft(ZONE), title: 'Bins', ...d });
const titles = async (id: string) => (JSON.parse(await k.s.backup.copyText(id)) as { stores: { tasks: { title: string }[] } }).stores.tasks.map((t) => t.title);

describe('copies set aside', () => {
  it('never replaces one copy of real data with another', async () => {
    await k.add('The original', {});
    await k.s.session.startDemo(ZONE, { replace: true });
    await k.s.session.startOwn(ZONE, { replace: true });
    const me = (await k.s.session.current())!.actorId;
    await k.s.tasks.create(me, (await k.s.people.spaces(me))[0]!.id, draft({ title: 'The second' }));
    k.clock.advance(1000);
    await k.s.session.startDemo(ZONE, { replace: true });
    const all = await k.s.backup.copies();
    expect(await Promise.all(all.map((c) => titles(c.id)))).toEqual([['The second'], ['The original']]);
  });
  it('is not touched by resetting or leaving a demo, even one with something wrong in it', async () => {
    await k.add('The original', {});
    await k.s.session.startDemo(ZONE, { replace: true });
    await k.db.clear('memberships');
    await k.s.session.startDemo(ZONE, { replace: true });
    await k.db.clear('memberships');
    await k.s.session.startOwn(ZONE, { replace: true });
    const all = await k.s.backup.copies();
    expect(all).toHaveLength(1);
    expect(await titles(all[0]!.id)).toEqual(['The original']);
  });
  it('is not made for an account with nothing in it, and all of them go when someone erases their data', async () => {
    await k.s.session.startDemo(ZONE, { replace: true });
    expect(await k.s.backup.copies()).toEqual([]);
    await k.s.session.startOwn(ZONE, { replace: true });
    const me = (await k.s.session.current())!.actorId;
    await k.s.tasks.create(me, (await k.s.people.spaces(me))[0]!.id, draft({}));
    await k.s.session.startOwn(ZONE, { replace: true });
    expect(await k.s.backup.copies()).toEqual([]);
  });
});

it('keeps a copy of an account that holds only a shared space', async () => {
  await k.s.people.createSpace(k.me, { name: 'Home', kind: 'household', plain: false });
  await k.s.session.startDemo(ZONE, { replace: true });
  expect(await k.s.backup.copies()).toHaveLength(1);
});

describe('a backup the app writes is one it can read', () => {
  const roundTrip = async () => k.s.backup.importAll(await k.s.backup.exportAll());
  it('limits what a form can save', async () => {
    for (const d of [{ subtasks: [{ id: 's', title: 'x'.repeat(501) }] }, { subtasks: Array.from({ length: 201 }, (_, i) => ({ id: `${i}`, title: 'x' })) }, { tags: ['x'.repeat(61)] }]) await expect(k.add('Big', d)).rejects.toMatchObject({ code: 'invalid' });
    await k.add('Full', { title: 'x'.repeat(300), notes: 'x'.repeat(10_000), subtasks: Array.from({ length: 200 }, (_, i) => ({ id: `${i}`, title: 'x'.repeat(500) })), tags: Array.from({ length: 12 }, (_, i) => `${i}`.padEnd(60, 'x')) });
    await roundTrip();
  });
  it('reads long text the first version allowed', async () => {
    const t = await k.add('Old', { subtasks: [{ id: 's', title: 'x' }], tags: ['a'] });
    const old = (await k.db.get('tasks', t.taskId))!;
    await k.db.put('tasks', { ...old, title: 'x'.repeat(307), subtasks: Array.from({ length: 700 }, (_, i) => ({ id: `${i}`, title: 'x'.repeat(3000) })), tags: ['x'.repeat(900)] });
    await roundTrip();
  });
  it('reads a reminder from a year typed by mistake', async () => {
    await k.add('Typo', { dueDate: '0027-01-05', reminder: { type: 'at-due' } });
    await roundTrip();
  });
});

describe('people coming and going', () => {
  let home: string;
  beforeEach(async () => {
    await k.s.session.startDemo(ZONE, { replace: true });
    home = (await k.s.people.spaces('robin')).find((x) => x.kind === 'household')!.id;
    await k.s.people.addMember('robin', home, 'jo');
  });
  const occs = (id: string) => k.db.getAllFromIndex('occurrences', 'byTask', id);
  const openOf = async (id: string) => (await occs(id)).find((o) => o.status === 'open')!;

  it('leaves a reopened date free when the person who claimed it has gone', async () => {
    const t = await k.s.tasks.create('robin', home, draft({ recurrence: daily(), dueDate: '2027-01-05' }));
    const o = await openOf(t.id);
    await k.s.tasks.claim('sam', o.id, true);
    await k.s.tasks.complete('sam', o.id);
    await k.s.people.removeMember('robin', home, 'sam');
    await k.s.tasks.reopen('robin', o.id);
    expect((await k.s.tasks.complete('jo', o.id)).changed).toBe(true);
    await k.s.tasks.reopen('robin', o.id);
    expect(checkStores((JSON.parse(await k.s.backup.exportAll()) as { stores: Stores }).stores).problems).toEqual([]);
  });
  it('lets a one-off claimed in the first version be handed back after it is reopened', async () => {
    const t = await k.s.tasks.create('robin', home, draft({ dueDate: '2027-01-05' }));
    const o = await openOf(t.id);
    // The first version kept the claim on the date.
    await k.db.put('occurrences', { ...o, override: { assigneeId: 'sam' } });
    await k.s.tasks.complete('sam', o.id);
    await k.s.tasks.reopen('sam', o.id);
    await k.s.tasks.claim('sam', o.id, false);
    await k.s.tasks.claim('jo', o.id, true);
    expect((await k.s.tasks.complete('jo', o.id)).changed).toBe(true);
  });
  it('does not hand the whole series to whoever holds one date', async () => {
    const t = await k.s.tasks.create('robin', home, draft({ recurrence: daily(), dueDate: '2027-01-05', assigneeId: 'sam' }));
    const o = await openOf(t.id);
    await k.s.tasks.claim('sam', o.id, false);
    await k.s.tasks.claim('jo', o.id, true);
    await expect(k.s.tasks.setState('jo', t.id, 'deleted')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(k.s.tasks.update('jo', t.id, draft({ title: 'Mine', recurrence: daily(), dueDate: '2027-01-05' }))).rejects.toMatchObject({ code: 'forbidden' });
    await k.s.tasks.reschedule('jo', o.id, '2027-01-06');
    await k.s.tasks.update('sam', t.id, { ...t, title: 'Bins and recycling' });
  });
  it('protects a series nobody owns while someone holds its open date', async () => {
    const t = await k.s.tasks.create('robin', home, draft({ recurrence: daily(), dueDate: '2027-01-05' }));
    await k.s.tasks.claim('sam', (await openOf(t.id)).id, true);
    await expect(k.s.tasks.setState('jo', t.id, 'deleted')).rejects.toMatchObject({ code: 'forbidden' });
  });
  it('says the same on a finished date as the service does', async () => {
    const t = await k.s.tasks.create('robin', home, draft({ recurrence: daily(), dueDate: '2027-01-05' }));
    await k.s.tasks.complete('jo', (await openOf(t.id)).id);
    const whole = async (who: string) => refusal('edit', historyRows(await k.s.tasks.space(who, home), '2027-01-05').find((r) => r.task.id === t.id)!.whole);
    expect(await whole('jo')).toBeNull();
    await k.s.tasks.claim('sam', (await openOf(t.id)).id, true);
    expect(await whole('jo')).not.toBeNull();
    expect(await whole('sam')).toBeNull();
  });
});

describe('a claimed series that becomes a one-off', () => {
  let home: string, id: string;
  beforeEach(async () => {
    await k.s.session.startDemo(ZONE, { replace: true });
    home = (await k.s.people.spaces('robin')).find((x) => x.kind === 'household')!.id;
    const t = await k.s.tasks.create('robin', home, draft({ recurrence: daily(), dueDate: '2027-01-05' }));
    const open = async () => (await k.db.getAllFromIndex('occurrences', 'byTask', t.id)).find((o) => o.status === 'open')!.id;
    await k.s.tasks.claim('sam', await open(), true);
    await k.s.tasks.update('sam', t.id, draft({ dueDate: '2027-01-05' }));
    id = await open();
  });
  /** A series Sam owns, with its open date in someone else's hands or nobody's, and what a form shows after turning the repeats off. */
  const form = async (holder: 'jo' | null) => {
    if (holder) await k.s.people.addMember('robin', home, holder);
    const t = await k.s.tasks.create('robin', home, draft({ recurrence: daily(), dueDate: '2027-01-05', assigneeId: 'sam' }));
    const open = async () => (await k.db.getAllFromIndex('occurrences', 'byTask', t.id)).find((o) => o.status === 'open')!;
    await k.s.tasks.claim('sam', (await open()).id, false);
    if (holder) await k.s.tasks.claim(holder, (await open()).id, true);
    const seen = await open();
    const save = (assigneeId: string | null) => k.s.tasks.update('robin', t.id, draft({ dueDate: '2027-01-05', assigneeId }), { expect: { task: t.version, occurrence: { id: seen.id, version: seen.version } } });
    return { t, open, save };
  };
  it.each([[null, null], [null, 'sam'], ['jo', 'jo'], ['jo', 'sam'], ['jo', null]] as const)('held by %s and saved as %s goes to the person the form named', async (holder, picked) => {
    const { save, open } = await form(holder);
    const { task } = await save(picked);
    expect(task.assigneeId).toBe(picked);
    expect((await open()).override).toBeNull();
  });
  it('does not take the date from someone who claimed it while the form was open', async () => {
    const { save, open } = await form(null);
    await k.s.tasks.claim('robin', (await open()).id, true);
    await expect(save(null)).rejects.toMatchObject({ code: 'stale' });
  });
  it('can be handed back', async () => {
    await k.s.tasks.claim('sam', id, false);
    expect((await k.s.tasks.complete('robin', id)).changed).toBe(true);
  });
  it('can be claimed by someone else after the first person leaves', async () => {
    await k.s.people.removeMember('robin', home, 'sam');
    await k.s.people.addMember('robin', home, 'jo');
    await k.s.tasks.claim('jo', id, true);
    await expect(k.s.tasks.complete('robin', id)).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('changing when all-day reminders ring', () => {
  const settings = (allDayReminderTime: string) => k.s.people.updateSettings(k.me, { allDayReminderTime });
  it('leaves alone one that already rang', async () => {
    const id = await (await k.add('Call', { dueDate: '2027-01-05', reminder: { type: 'at-due' } })).occ();
    k.clock.advance(3_600_000);
    await k.s.reminders.dismiss(k.me, id);
    await settings('10:30');
    k.clock.advance(3 * 3_600_000);
    expect(await k.s.reminders.due(k.me)).toEqual([]);
    const waiting = await (await k.add('Wait', { dueDate: '2027-01-05', reminder: { type: 'at-due' } })).occ();
    k.clock.advance(72 * 3_600_000);
    await settings('08:00');
    expect((await k.s.reminders.due(k.me)).map((r) => r.reminder.id)).toEqual([waiting]);
    await k.s.tasks.update(k.me, (await k.db.get('occurrences', id))!.taskId, draft({ title: 'Call', notes: 'n', dueDate: '2027-01-05', reminder: { type: 'at-due' } }));
    expect((await k.s.reminders.due(k.me)).map((r) => r.reminder.id)).toEqual([waiting]);
  });
});

describe('a reminder whose moment was moved by the setting after it rang', () => {
  const allDay = { dueDate: '2027-01-05', reminder: { type: 'at-due' as const } };
  const settled = async (how: 'dismiss' | 'snooze') => {
    const t = await k.add('Call', allDay), id = await t.occ();
    k.clock.advance(3_600_000);
    if (how === 'dismiss') await k.s.reminders.dismiss(k.me, id); else await k.s.reminders.snooze(k.me, id, 'tomorrow');
    await k.s.people.updateSettings(k.me, { allDayReminderTime: '18:00' });
    return { ...t, id };
  };
  const evening = async () => { k.clock.advance(8 * 3_600_000); return (await k.s.reminders.due(k.me)).length; };
  it.each(['dismiss', 'snooze'] as const)('rings when the task is then given exactly that time (%s)', async (how) => {
    const { taskId } = await settled(how);
    await k.s.tasks.update(k.me, taskId, draft({ title: 'Call', ...allDay, dueTime: '18:00' }));
    expect(await k.s.reminders.due(k.me)).toEqual([]);
    expect(await evening()).toBe(1);
  });
  it('rings when the date is moved to that time, or the reminder is set to it', async () => {
    const a = await settled('dismiss'), b = await settled('dismiss');
    await k.s.tasks.reschedule(k.me, a.id, '2027-01-05', '18:00');
    await k.s.tasks.update(k.me, b.taskId, draft({ title: 'Call', dueDate: '2027-01-05', reminder: { type: 'exact', date: '2027-01-05', time: '18:00' } }));
    expect(await evening()).toBe(2);
  });
  it('stays quiet through edits that leave its time alone', async () => {
    const { taskId, id } = await settled('dismiss');
    await k.s.tasks.update(k.me, taskId, draft({ title: 'Call the bank', notes: 'n', ...allDay }));
    await k.s.tasks.setState(k.me, taskId, 'archived');
    await k.s.tasks.setState(k.me, taskId, 'active');
    await k.s.tasks.reschedule(k.me, id, '2027-01-05');
    expect(await evening()).toBe(0);
  });
  it('stays quiet when only the zone of an all-day task changes', async () => {
    const { taskId } = await settled('dismiss');
    await k.s.tasks.update(k.me, taskId, draft({ title: 'Call', ...allDay, timezone: 'Europe/Paris' }));
    expect(await evening()).toBe(0);
  });
  it('stays dismissed when a task is given the time it already rang at', async () => {
    const t = await k.add('Call', allDay);
    k.clock.advance(3_600_000);
    await k.s.reminders.dismiss(k.me, await t.occ());
    await k.s.tasks.update(k.me, t.taskId, draft({ title: 'Call', ...allDay, dueTime: '09:00' }));
    expect(await evening()).toBe(0);
  });
});

it('leaves a dismissed or snoozed reminder alone however many times the setting changes', async () => {
  const at = async (title: string) => (await k.add(title, { dueDate: '2027-01-05', reminder: { type: 'at-due' } })).occ();
  const gone = await at('Gone'), later = await at('Later');
  k.clock.advance(3_600_000);
  await k.s.reminders.dismiss(k.me, gone);
  await k.s.reminders.snooze(k.me, later, 'hour');
  for (const allDayReminderTime of ['18:00', '18:30', '19:15']) await k.s.people.updateSettings(k.me, { allDayReminderTime });
  k.clock.advance(3_600_000);
  expect((await k.s.reminders.due(k.me)).map((r) => r.reminder.id)).toEqual([later]);
  k.clock.advance(12 * 3_600_000);
  expect((await k.s.reminders.due(k.me)).map((r) => r.reminder.id)).toEqual([later]);
});

describe('upgrading', () => {
  const v1 = () => JSON.parse(readFileSync(new URL('./fixtures/v1-edited.json', import.meta.url), 'utf8')) as { stores: Stores };
  /** One task as the first version stored it, with its dates. */
  const withTask = (task: object, dates: object[], reminders: object[] = []): Stores => ({
    ...v1().stores, tasks: [{ id: 't', workspaceId: 'space-me', title: 'T', notes: '', listId: null, dueDate: '2027-01-01', dueTime: null, timezone: ZONE, reminder: null, priority: 0, tags: [], assigneeId: null, effort: 'small', subtasks: [], recurrence: null, createdBy: 'me', createdAt: 1, updatedAt: 1, archivedAt: null, deletedAt: null, ...task }],
    occurrences: dates.map((d) => ({ taskId: 't', workspaceId: 'space-me', dueTime: null, override: null, doneSubtasks: [], completions: 0, titleWhenSettled: null, settledAt: null, settledBy: null, successorId: null, ...d })), reminders, ledger: [],
  });
  it.each([['dismissed', { status: 'dismissed', deliveredAt: null }], ['shown', { status: 'scheduled', deliveredAt: 5 }]])('keeps a %s reminder that way when its time had moved since', (_n, was) => {
    const at = Date.parse('2027-01-01T14:00:00Z'); // an hour before today's setting calls for
    const out = upgradeFrom1(withTask({ reminder: { type: 'at-due' } }, [{ id: 't@once', scheduledDate: '2027-01-01', dueDate: '2027-01-01', status: 'open', sequence: 1 }], [{ id: 't@once', taskId: 't', workspaceId: 'space-me', userId: 'me', fireAt: at, ...was }]));
    expect((out.reminders as Reminder[])[0]).toMatchObject(was);
  });
  it('keeps the count of a limited series that is already over', () => {
    const recurrence = { kind: 'after-completion', interval: 1, unit: 'day', start: '2027-01-01', end: { type: 'count', count: 3 } };
    const done = (n: number, date: string, at: string, next: string | null) => ({ id: `t@#${n}`, scheduledDate: date, dueDate: date, status: 'done', sequence: n, completions: 1, settledAt: Date.parse(at), settledBy: 'me', successorId: next });
    const out = upgradeFrom1(withTask({ recurrence }, [done(1, '2027-01-01', '2027-01-02T05:30:00Z', 't@#2'), done(2, '2027-01-03', '2027-01-04T05:30:00Z', 't@#3'), done(3, '2027-01-05', '2027-01-05T18:00:00Z', null)]));
    expect((out.occurrences as { id: string; position: number }[]).find((o) => o.id === 't@#3')!.position).toBe(3);
  });
  it('keeps counting a limited series when only the time zone changed', () => {
    const recurrence = { kind: 'after-completion', interval: 1, unit: 'day', start: '2027-01-01', end: { type: 'count', count: 3 } };
    const done = (n: number, date: string, at: string, next: string) => ({ id: `t@#${n}`, scheduledDate: date, dueDate: date, status: 'done', sequence: n, completions: 1, settledAt: Date.parse(at), settledBy: 'me', successorId: next });
    // Finished at 11 PM in New York, which is the evening before in Chicago's reckoning of the same schedule.
    const out = upgradeFrom1(withTask({ recurrence }, [done(1, '2027-01-01', '2027-01-02T05:30:00Z', 't@#2'), done(2, '2027-01-03', '2027-01-04T05:30:00Z', 't@#3'), { id: 't@#3', scheduledDate: '2027-01-05', dueDate: '2027-01-05', status: 'open', sequence: 3 }]));
    expect((out.occurrences as { id: string; position: number }[]).find((o) => o.id === 't@#3')!.position).toBe(3);
  });
});

it('copies a long-running series from here on, not from its first year', async () => {
  const t = await k.add('Walk', { recurrence: daily('2025-01-01'), dueDate: '2025-01-01' });
  const copy = await k.s.tasks.duplicate(k.me, t.taskId);
  expect((await k.db.getAllFromIndex('occurrences', 'byTask', copy.id))[0]!.dueDate).toBe('2027-01-05');
});

it('reads a tag that starts with digits', () => {
  expect(parseQuickAdd('Plan #2027-goals', '2027-01-05')).toMatchObject({ title: 'Plan', tags: ['2027-goals'] });
  expect(parseQuickAdd('Fix #42', '2027-01-05')).toMatchObject({ title: 'Fix #42', tags: [] });
});
