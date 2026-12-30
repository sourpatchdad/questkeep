import { beforeEach, describe, expect, it } from 'vitest';
import type { CalendarRule, RecurrenceRule } from '../domain/recurrence.ts';
import type { TaskDraft } from '../domain/types.ts';
import { openRows, upcomingView } from '../domain/views.ts';
import { emptyDraft } from './tasks.ts';
import { kit, ZONE, type Kit } from './testKit.ts';

let k: Kit;
beforeEach(async () => { k = await kit(); });
const rule = (r: Partial<CalendarRule>): CalendarRule => ({ kind: 'calendar', freq: 'day', interval: 1, shortMonth: 'last-day', start: '2027-01-05', end: { type: 'never' }, ...r });
const draft = (d: Partial<TaskDraft>): TaskDraft => ({ ...emptyDraft(ZONE), title: 'Walk', ...d });
const after = (r: object): RecurrenceRule => ({ kind: 'after-completion', interval: 3, unit: 'day', start: '2027-01-05', end: { type: 'never' }, ...r }) as RecurrenceRule;
const opened = async (taskId: string) => (await k.db.getAllFromIndex('occurrences', 'byTask', taskId)).find((o) => o.status === 'open') ?? null;
const space = () => k.s.tasks.space(k.me, k.space);

describe('what "today" means when a date is finished', () => {
  const finishAt = async (at: string, d: Partial<TaskDraft>) => {
    const t = await k.add('Task', d);
    k.clock.set(at);
    return (await k.s.tasks.complete(k.me, await t.occ())).next?.dueDate ?? null;
  };
  it('is the schedule\'s own day for a fixed time in another zone', async () => {
    expect(await finishAt('2027-01-05T15:00:00Z', { recurrence: rule({}), dueTime: '09:00', timezone: 'Pacific/Auckland' })).toBe('2027-01-07');
    expect(await finishAt('2027-01-06T02:00:00Z', { recurrence: rule({}), dueTime: '09:00', timezone: 'Pacific/Honolulu' })).toBe('2027-01-06');
  });
  it('is the person\'s day for an all-day task, whatever zone it was made in', async () => {
    expect(await finishAt('2027-01-06T04:30:00Z', { recurrence: rule({}), timezone: 'Pacific/Auckland' })).toBe('2027-01-06');
  });
  it('is the person\'s day when counting from completion, even with a time', async () => {
    expect(await finishAt('2027-01-06T04:30:00Z', { recurrence: after({}), dueTime: '09:00', timezone: 'Pacific/Auckland' })).toBe('2027-01-08');
  });
  it('handles zones more than a day apart', async () => {
    await k.s.people.updateSettings(k.me, { timezone: 'Pacific/Pago_Pago' }); // UTC-11
    // 11:30 PM on the 4th in Pago Pago is already half past midnight on the 6th on Kiritimati, UTC+14.
    expect(await finishAt('2027-01-05T10:30:00Z', { recurrence: rule({}), dueTime: '00:15', timezone: 'Pacific/Kiritimati' })).toBe('2027-01-07');
  });
  it('covers finishing early, a date missed today, and the end date', async () => {
    expect(await finishAt('2027-01-05T15:00:00Z', { recurrence: rule({ start: '2027-01-08' }) })).toBe('2027-01-09');
    k.clock.set('2027-01-05T15:00:00Z');
    expect(await finishAt('2027-01-07T15:00:00Z', { recurrence: rule({}) })).toBe('2027-01-08');
    k.clock.set('2027-01-05T15:00:00Z');
    expect(await finishAt('2027-01-07T15:00:00Z', { recurrence: rule({ end: { type: 'until', date: '2027-01-07' } }) })).toBeNull();
  });
  it('keeps a wall-clock time across both daylight saving changes', async () => {
    k.clock.set('2027-03-13T12:00:00Z');
    const t = await k.add('Early', { recurrence: rule({ start: '2027-03-13' }), dueTime: '02:30', reminder: { type: 'at-due' } });
    const next = (await k.s.tasks.complete(k.me, await t.occ())).next!;
    expect([next.dueDate, next.dueTime]).toEqual(['2027-03-14', '02:30']);
    // 2:30 does not exist that morning, so the reminder arrives at 3:30 daylight time.
    expect((await k.db.get('reminders', next.id))!.fireAt).toBe(Date.parse('2027-03-14T08:30:00Z'));
    k.clock.set('2027-11-06T12:00:00Z');
    const f = await k.add('Late', { recurrence: rule({ start: '2027-11-06' }), dueTime: '01:30', reminder: { type: 'at-due' } });
    // 1:30 happens twice. The first one counts.
    expect((await k.db.get('reminders', (await k.s.tasks.complete(k.me, await f.occ())).next!.id))!.fireAt).toBe(Date.parse('2027-11-07T06:30:00Z'));
  });
  it('waits for the next leap day, and keeps quarters on their months', async () => {
    k.clock.set('2028-02-29T15:00:00Z');
    expect(await finishAt('2028-02-29T15:00:00Z', { recurrence: rule({ freq: 'year', start: '2028-02-29', shortMonth: 'skip' }) })).toBe('2032-02-29');
    k.clock.set('2027-01-05T15:00:00Z');
    expect(await finishAt('2027-06-20T15:00:00Z', { recurrence: rule({ freq: 'month', interval: 3, start: '2027-01-31', month: { mode: 'dates', days: [31] } }) })).toBe('2027-07-31');
  });
});

describe('changing a series part way through', () => {
  const daily = () => k.add('Walk', { recurrence: rule({}) });
  it('starts counted repeats from the last time it was done when the start date has passed', async () => {
    const t = await daily();
    await k.s.tasks.complete(k.me, await t.occ());
    const { open } = await k.s.tasks.update(k.me, t.taskId, draft({ recurrence: after({ interval: 14 }) }));
    expect(open!.dueDate).toBe('2027-01-19');
  });
  it('keeps a chosen start date that is still ahead', async () => {
    const t = await daily();
    await k.s.tasks.complete(k.me, await t.occ());
    expect((await k.s.tasks.update(k.me, t.taskId, draft({ recurrence: after({ start: '2027-01-11' }) }))).open!.dueDate).toBe('2027-01-11');
  });
  it('switches back and forth, with each schedule counting for itself', async () => {
    const t = await daily();
    await k.s.tasks.complete(k.me, await t.occ());
    await k.s.tasks.update(k.me, t.taskId, draft({ recurrence: after({ interval: 1, end: { type: 'count', count: 2 } }) }));
    await k.s.tasks.complete(k.me, await t.occ());
    await k.s.tasks.complete(k.me, await t.occ());
    expect(await opened(t.taskId)).toBeNull();
    const back = await k.s.tasks.update(k.me, t.taskId, draft({ recurrence: rule({ start: '2027-01-05' }) }));
    expect(back.task.revision).toBe(3);
    expect(back.open).toMatchObject({ revision: 3, position: 1 });
  });
  it('keeps the schedule running when only the time or zone changes, and undo still works', async () => {
    const t = await k.add('Walk', { recurrence: rule({}), dueTime: '09:00' });
    const first = await t.occ();
    await k.s.tasks.complete(k.me, first);
    const { task, open } = await k.s.tasks.update(k.me, t.taskId, draft({ recurrence: rule({}), dueTime: '10:00', timezone: 'America/New_York' }));
    expect(task.revision).toBe(1);
    expect(open).toMatchObject({ dueDate: '2027-01-06', dueTime: '10:00' });
    await k.s.tasks.reopen(k.me, first);
    expect(await opened(t.taskId)).toMatchObject({ id: first, dueTime: '10:00' }); // the task's zone changed, so its new time applies
  });
  it('keeps a one-date change and a claim when something else about the series is edited', async () => {
    const t = await k.add('Walk', { recurrence: rule({}) });
    await k.s.tasks.update(k.me, t.taskId, draft({ title: 'Walk with Sam', dueDate: '2027-01-05' }), { scope: 'one' });
    await k.s.tasks.reschedule(k.me, await t.occ(), '2027-01-07', '18:00');
    await k.s.tasks.update(k.me, t.taskId, draft({ notes: 'Bring water', recurrence: rule({}) }));
    const [row] = openRows(await space(), '2027-01-05');
    expect(row).toMatchObject({ title: 'Walk with Sam', notes: 'Bring water', due: { date: '2027-01-07', time: '18:00' } });
    await k.s.tasks.update(k.me, t.taskId, draft({ title: 'Run', notes: 'Bring water', recurrence: rule({}) }));
    expect(openRows(await space(), '2027-01-05')[0]!.title).toBe('Run');
  });
  it('puts an undone one-off back on the date the task has now', async () => {
    const t = await k.add('Call', { dueDate: '2027-01-05' });
    const id = await t.occ();
    await k.s.tasks.complete(k.me, id);
    await k.s.tasks.update(k.me, t.taskId, draft({ title: 'Call', dueDate: '2027-02-01' }));
    await k.s.tasks.reopen(k.me, id);
    expect(await opened(t.taskId)).toMatchObject({ dueDate: '2027-02-01' });
  });
  it('will not undo or finish while a task is put away', async () => {
    const t = await daily();
    const first = await t.occ();
    await k.s.tasks.complete(k.me, first);
    await k.s.tasks.setState(k.me, t.taskId, 'archived');
    await expect(k.s.tasks.reopen(k.me, first)).rejects.toMatchObject({ code: 'conflict' });
    await expect(k.s.tasks.complete(k.me, await t.occ())).rejects.toMatchObject({ code: 'conflict' });
    await k.s.tasks.setState(k.me, t.taskId, 'active');
    await k.s.tasks.reopen(k.me, first);
  });
});

describe('forms that are out of date', () => {
  it('refuses a save over someone else\'s newer edit', async () => {
    const t = await k.add('Walk', { recurrence: rule({}) });
    const seen = (await k.db.get('tasks', t.taskId))!.version;
    await k.s.tasks.update(k.me, t.taskId, draft({ title: 'Theirs', recurrence: rule({}) }), { expect: { task: seen } });
    await expect(k.s.tasks.update(k.me, t.taskId, draft({ title: 'Mine', recurrence: rule({}) }), { expect: { task: seen } })).rejects.toMatchObject({ code: 'stale' });
    expect((await k.db.get('tasks', t.taskId))!.title).toBe('Theirs');
  });
  it('never applies a one-date change to the date that came after it', async () => {
    const t = await k.add('Walk', { recurrence: rule({}) });
    const occ = (await opened(t.taskId))!, task = (await k.db.get('tasks', t.taskId))!;
    await k.s.tasks.complete(k.me, occ.id);
    await expect(k.s.tasks.update(k.me, t.taskId, draft({ title: 'Just the 5th', recurrence: rule({}) }), { scope: 'one', expect: { task: task.version, occurrence: { id: occ.id, version: occ.version } } })).rejects.toMatchObject({ code: 'stale' });
    expect((await opened(t.taskId))!.override).toBeNull();
  });
  it('refuses to finish a date that was moved or claimed since', async () => {
    const t = await k.add('Walk', { recurrence: rule({}) });
    const occ = (await opened(t.taskId))!;
    await k.s.tasks.reschedule(k.me, occ.id, '2027-01-09');
    await expect(k.s.tasks.complete(k.me, occ.id, occ.version)).rejects.toMatchObject({ code: 'stale' });
  });
  it('refuses to move a date that was moved since', async () => {
    const t = await k.add('Walk', { recurrence: rule({}) });
    const occ = (await opened(t.taskId))!;
    await k.s.tasks.reschedule(k.me, occ.id, '2027-01-09', undefined, occ.version);
    await expect(k.s.tasks.reschedule(k.me, occ.id, '2027-01-10', undefined, occ.version)).rejects.toMatchObject({ code: 'stale' });
    expect((await opened(t.taskId))!.dueDate).toBe('2027-01-09');
  });
  it('is not bothered by a step checked off meanwhile', async () => {
    const t = await k.add('Walk', { subtasks: [{ id: 's', title: 'Shoes' }] });
    const occ = (await opened(t.taskId))!;
    await k.s.tasks.setStep(k.me, occ.id, 's', true);
    expect((await k.s.tasks.complete(k.me, occ.id, occ.version)).changed).toBe(true);
  });
  it('adds a task once however many times the same save arrives', async () => {
    const tab = await k.otherTab();
    const made = await Promise.all([k.s, tab, k.s].map((s) => s.tasks.create(k.me, k.space, draft({}), 'form-1')));
    expect(new Set(made.map((t) => t.id))).toEqual(new Set(['form-1']));
    expect(await k.db.count('occurrences')).toBe(1);
  });
});

describe('looking ahead and behind', () => {
  it('shows every daily date in a long stretch', async () => {
    await k.add('Walk', { recurrence: rule({}) });
    const v = upcomingView(await space(), '2027-01-05', 84);
    expect(v.days).toHaveLength(84);
    expect(v.days.at(-1)!.date).toBe('2027-03-30');
  });
  it('places far-off zones on the viewer\'s calendar at both ends', async () => {
    await k.add('Call', { recurrence: rule({}), dueTime: '09:00', timezone: 'Pacific/Auckland' }); // 2 PM the day before in Chicago
    const v = upcomingView(await space(), '2027-01-04', 7);
    expect(v.days.map((d) => d.date)).toEqual(['2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09', '2027-01-10', '2027-01-11']);
    expect(v.days[0]!.projected[0]).toMatchObject({ time: '14:00' });
  });
  it('counts missed dates on the viewer\'s calendar and stops at a limit', async () => {
    await k.add('Call', { recurrence: rule({ start: '2027-01-05' }), dueTime: '09:00', timezone: 'Pacific/Auckland' });
    expect(openRows(await space(), '2027-01-05')[0]).toMatchObject({ due: { date: '2027-01-04', time: '14:00' }, missed: 1 });
    await k.add('Old', { recurrence: rule({ start: '2020-01-01' }) });
    expect(openRows(await space(), '2027-01-05')[0]).toMatchObject({ title: 'Old', missed: 400 });
  });
});
