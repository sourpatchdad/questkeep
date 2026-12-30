import { beforeEach, describe, expect, it } from 'vitest';
import type { CalendarRule } from '../domain/recurrence.ts';
import { historyRows, openRows, todayView, upcomingView } from '../domain/views.ts';
import { emptyDraft } from './tasks.ts';
import { kit, ZONE, type Kit } from './testKit.ts';

let k: Kit;
beforeEach(async () => { k = await kit(); });

const TODAY = '2027-01-05';
const rule = (r: Partial<CalendarRule>): CalendarRule => ({ kind: 'calendar', freq: 'day', interval: 1, shortMonth: 'last-day', start: TODAY, end: { type: 'never' }, ...r });
const quarterly = rule({ freq: 'month', interval: 3, start: '2027-01-01', month: { mode: 'ordinal', ordinal: 3, day: 'TU' } });
const open = async (today = TODAY) => openRows(await k.s.tasks.space(k.me, k.space), today);
const history = async () => historyRows(await k.s.tasks.space(k.me, k.space), TODAY);
const coins = async () => (await k.s.shop.belongings(k.me)).wallet;

describe('completing', () => {
  it('pays once, however many times it is called', async () => {
    const t = await k.add('Wash up');
    const id = await t.occ();
    const results = await Promise.all([k.s.tasks.complete(k.me, id), k.s.tasks.complete(k.me, id), k.s.tasks.complete(k.me, id)]);
    expect(results.filter((r) => r.changed)).toHaveLength(1);
    expect(await coins()).toEqual({ coins: 10, xp: 10 });
  });
  it('pays once when two tabs finish it at the same moment', async () => {
    const id = await (await k.add('Wash up')).occ();
    const tab = await k.otherTab();
    const [a, b] = await Promise.all([k.s.tasks.complete(k.me, id), tab.tasks.complete(k.me, id)]);
    expect([a.changed, b.changed].filter(Boolean)).toHaveLength(1);
    expect(await coins()).toEqual({ coins: 10, xp: 10 });
    expect(await k.db.count('ledger')).toBe(1);
  });
  it('pays by effort and reports a new level', async () => {
    for (let i = 0; i < 2; i++) await k.s.tasks.complete(k.me, await (await k.add(`Big ${i}`, { effort: 'large' })).occ());
    const r = await k.s.tasks.complete(k.me, await (await k.add('Medium')).occ());
    expect(r).toMatchObject({ reward: { coins: 10, xp: 10 } });
  });
  it('opens the next quarterly date', async () => {
    const t = await k.add('Review finances', { recurrence: quarterly });
    expect((await open())[0]!.due!.date).toBe('2027-01-19');
    k.clock.set('2027-01-19T18:00:00Z');
    const r = await k.s.tasks.complete(k.me, await t.occ());
    expect(r.next).toMatchObject({ dueDate: '2027-04-20', id: `${t.taskId}@2027-04-20` });
  });
  it('collapses missed dates instead of stacking chores', async () => {
    const t = await k.add('Walk', { recurrence: rule({}) });
    k.clock.set('2027-01-10T18:00:00Z');
    const rows = await open('2027-01-10');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ overdue: true, missed: 5 });
    expect((await k.s.tasks.complete(k.me, await t.occ())).next!.dueDate).toBe('2027-01-11');
  });
  it('uses the person\'s own calendar day late in the evening', async () => {
    const t = await k.add('Follow up', { recurrence: { kind: 'after-completion', interval: 14, unit: 'day', start: TODAY, end: { type: 'never' } } });
    k.clock.set('2027-01-06T04:30:00Z'); // 10:30 PM on the 5th in Chicago
    expect((await k.s.tasks.complete(k.me, await t.occ())).next!.dueDate).toBe('2027-01-19');
  });
});

describe('undo', () => {
  it('returns exactly what was paid and removes the next date', async () => {
    const t = await k.add('Walk', { recurrence: rule({}), effort: 'small' });
    const id = await t.occ();
    await k.s.tasks.complete(k.me, id);
    expect(await k.s.tasks.reopen(k.me, id)).toEqual({ returned: { coins: 5, xp: 5 } });
    expect(await coins()).toEqual({ coins: 0, xp: 0 });
    expect((await open()).map((r) => r.key)).toEqual([id]);
  });
  it('never nets more than one reward over repeated undo and redo', async () => {
    const id = await (await k.add('Walk', { recurrence: rule({}) })).occ();
    for (let i = 0; i < 4; i++) { await k.s.tasks.complete(k.me, id); await k.s.tasks.reopen(k.me, id); await k.s.tasks.reopen(k.me, id); }
    await k.s.tasks.complete(k.me, id);
    expect(await coins()).toEqual({ coins: 10, xp: 10 });
  });
  it('gives back the original amount even if the effort changed since', async () => {
    const t = await k.add('Paint', { effort: 'large' });
    const id = await t.occ();
    await k.s.tasks.complete(k.me, id);
    await k.s.tasks.update(k.me, t.taskId, { ...emptyDraft(ZONE), title: 'Paint', effort: 'small' });
    await k.s.tasks.reopen(k.me, id);
    expect(await coins()).toEqual({ coins: 0, xp: 0 });
  });
  it('refuses to reopen a date once a later one is finished', async () => {
    const t = await k.add('Walk', { recurrence: rule({}) });
    const first = await t.occ();
    await k.s.tasks.complete(k.me, first);
    await k.s.tasks.complete(k.me, await t.occ());
    await expect(k.s.tasks.reopen(k.me, first)).rejects.toThrow(/later date/);
    expect(await coins()).toEqual({ coins: 20, xp: 20 });
  });
});

describe('skip and reschedule', () => {
  it('skips without paying and moves to the next date', async () => {
    const t = await k.add('Walk', { recurrence: rule({}) });
    expect((await k.s.tasks.skip(k.me, await t.occ()))!.dueDate).toBe('2027-01-06');
    expect(await coins()).toEqual({ coins: 0, xp: 0 });
    expect((await history())[0]!.occ.status).toBe('skipped');
  });
  it('moves one date and leaves the series where it was', async () => {
    const t = await k.add('Water', { recurrence: rule({ freq: 'week', weekdays: ['TU'] }) });
    const id = await t.occ();
    await k.s.tasks.reschedule(k.me, id, '2027-01-07');
    expect((await open())[0]).toMatchObject({ key: id, due: { date: '2027-01-07' } });
    k.clock.set('2027-01-07T18:00:00Z');
    expect((await k.s.tasks.complete(k.me, id)).next!.dueDate).toBe('2027-01-12');
  });
});

describe('editing a series', () => {
  const draft = (d: object) => ({ ...emptyDraft(ZONE), title: 'Walk', recurrence: rule({}), dueDate: TODAY, ...d });
  it('changes one occurrence without touching the next', async () => {
    const t = await k.add('Walk', { recurrence: rule({}) });
    await k.s.tasks.update(k.me, t.taskId, draft({ title: 'Walk with Sam' }), { scope: 'one' });
    expect((await open())[0]!.title).toBe('Walk with Sam');
    await k.s.tasks.complete(k.me, await t.occ());
    expect((await open())[0]!.title).toBe('Walk');
    expect((await history())[0]!.title).toBe('Walk with Sam');
  });
  it('keeps finished history when the schedule and title change', async () => {
    const t = await k.add('Walk', { recurrence: rule({}) });
    const first = await t.occ();
    await k.s.tasks.complete(k.me, first);
    await k.s.tasks.update(k.me, t.taskId, draft({ title: 'Run', recurrence: rule({ freq: 'week', weekdays: ['TU', 'SA'] }) }));
    const rows = await open();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ title: 'Run', due: { date: '2027-01-09' } }); // Tuesday the 5th is already done
    expect((await history()).map((r) => [r.key, r.title])).toEqual([[first, 'Walk']]);
    await expect(k.s.tasks.reopen(k.me, first)).rejects.toThrow(/new schedule/);
  });
  it('can stop and restart repeating', async () => {
    const t = await k.add('Walk', { recurrence: rule({}) });
    await k.s.tasks.complete(k.me, await t.occ());
    await k.s.tasks.update(k.me, t.taskId, draft({ recurrence: null, dueDate: '2027-01-08' }));
    expect((await open()).map((r) => r.due!.date)).toEqual(['2027-01-08']);
    await k.s.tasks.complete(k.me, await t.occ());
    expect(await open()).toEqual([]);
    expect(await history()).toHaveLength(2);
  });
});

describe('views', () => {
  it('separates overdue, today, and later', async () => {
    await k.add('Late', { dueDate: '2027-01-04' });
    await k.add('Now', { dueDate: TODAY });
    await k.add('Soon', { dueDate: '2027-01-09' });
    await k.add('Someday');
    const v = todayView(await k.s.tasks.space(k.me, k.space), TODAY);
    expect([v.overdue, v.due].map((x) => x.map((r) => r.title))).toEqual([['Late'], ['Now']]);
  });
  it('projects a repeating task without creating records', async () => {
    await k.add('Water', { recurrence: rule({ freq: 'week', weekdays: ['MO', 'WE', 'FR'] }) });
    const v = upcomingView(await k.s.tasks.space(k.me, k.space), TODAY, 9);
    expect(v.days.map((d) => [d.date, d.rows.length, d.projected.length])).toEqual([['2027-01-06', 1, 0], ['2027-01-08', 0, 1], ['2027-01-11', 0, 1], ['2027-01-13', 0, 1]]);
    expect(await k.db.count('occurrences')).toBe(1);
  });
  it('keeps an all-day date fixed while a timed task follows the traveler', async () => {
    await k.add('All day', { dueDate: '2027-01-08' });
    await k.add('Call', { dueDate: '2027-01-08', dueTime: '21:00' });
    await k.s.people.updateSettings(k.me, { timezone: 'Europe/London' });
    const rows = await open();
    expect(rows.find((r) => r.title === 'All day')!.due).toEqual({ date: '2027-01-08', time: null });
    expect(rows.find((r) => r.title === 'Call')!.due).toEqual({ date: '2027-01-09', time: '03:00' });
  });
  it('hides deleted and archived tasks but keeps their history', async () => {
    const t = await k.add('Walk', { recurrence: rule({}) });
    await k.s.tasks.complete(k.me, await t.occ());
    await k.s.tasks.setState(k.me, t.taskId, 'deleted');
    expect(await open()).toEqual([]);
    expect(await history()).toHaveLength(1);
    await k.s.tasks.setState(k.me, t.taskId, 'active');
    expect(await open()).toHaveLength(1);
  });
});

describe('validation', () => {
  it.each([
    [{ title: '   ' }, /name/], [{ title: 'x', dueDate: '2027-02-30' }, /valid date/], [{ title: 'x', dueDate: TODAY, dueTime: '25:00' }, /valid time/],
    [{ title: 'x', listId: 'nope' }, /list/], [{ title: 'x', assigneeId: 'stranger' }, /not in this space/], [{ title: 'x', reminder: { type: 'at-due' } }, /due date/],
  ])('rejects %o', async (d, message) => {
    await expect(k.add('x', d as never)).rejects.toThrow(message);
    expect(await k.db.count('tasks')).toBe(0);
  });
});

describe('reminders', () => {
  it('fires before the due time, snoozes, and dismisses', async () => {
    await k.add('Call', { dueDate: TODAY, dueTime: '14:00', reminder: { type: 'before', minutes: 30 } });
    expect(await k.s.reminders.due(k.me)).toEqual([]);
    k.clock.set('2027-01-05T19:30:00Z');
    const [due] = await k.s.reminders.due(k.me);
    expect(due!.title).toBe('Call');
    await k.s.reminders.snooze(k.me, due!.reminder.id, 'ten-minutes');
    expect(await k.s.reminders.due(k.me)).toEqual([]);
    k.clock.advance(600_000);
    expect(await k.s.reminders.due(k.me)).toHaveLength(1);
    await k.s.reminders.dismiss(k.me, due!.reminder.id);
    expect(await k.s.reminders.due(k.me)).toEqual([]);
  });
  it('delivers once across two tabs', async () => {
    await k.add('Call', { dueDate: TODAY, reminder: { type: 'at-due' } });
    const tab = await k.otherTab();
    const sent: string[] = [];
    const channel = { id: 'test', ready: () => true, deliver: async (i: { title: string }) => { sent.push(i.title); } };
    await Promise.all([k.s.reminders.deliver(k.me, channel), tab.reminders.deliver(k.me, channel)]);
    expect(sent).toEqual(['Call']);
  });
  it('follows a rescheduled date and goes quiet when finished', async () => {
    const t = await k.add('Call', { dueDate: TODAY, reminder: { type: 'at-due' } });
    await k.s.tasks.reschedule(k.me, await t.occ(), '2027-01-06');
    expect(await k.s.reminders.due(k.me)).toEqual([]);
    k.clock.set('2027-01-06T15:00:00Z');
    expect(await k.s.reminders.due(k.me)).toHaveLength(1);
    await k.s.tasks.complete(k.me, await t.occ());
    expect(await k.db.count('reminders')).toBe(0);
  });
});
