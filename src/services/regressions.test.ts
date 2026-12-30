import { beforeEach, describe, expect, it } from 'vitest';
import type { CalendarRule } from '../domain/recurrence.ts';
import type { TaskDraft } from '../domain/types.ts';
import { historyRows, openRows } from '../domain/views.ts';
import { emptyDraft } from './tasks.ts';
import { kit, ZONE, type Kit } from './testKit.ts';

/** Defects found in review of the first version. Each one failed before it was fixed. */
let k: Kit;
beforeEach(async () => { k = await kit(); });

const rule = (r: Partial<CalendarRule>): CalendarRule => ({ kind: 'calendar', freq: 'day', interval: 1, shortMonth: 'last-day', start: '2027-01-05', end: { type: 'never' }, ...r });
const draft = (d: Partial<TaskDraft>): TaskDraft => ({ ...emptyDraft(ZONE), title: 'Walk', ...d });
const all = (taskId: string) => k.db.getAllFromIndex('occurrences', 'byTask', taskId);
const open = async (taskId: string) => (await all(taskId)).filter((o) => o.status === 'open');

describe('changing a schedule', () => {
  it('never writes over a finished date', async () => {
    const t = await k.add('Walk', { recurrence: rule({ start: '2027-01-01' }) });
    const first = await t.occ();
    await k.s.tasks.complete(k.me, first); // late
    const second = await t.occ();
    expect(second).toBe(`${t.taskId}@2027-01-06`);
    await k.s.tasks.complete(k.me, second); // early
    const [record, ledger] = [await k.db.get('occurrences', second), await k.db.getAll('ledger')];

    await k.s.tasks.update(k.me, t.taskId, draft({ recurrence: rule({ interval: 4, start: '2027-01-02' }) }));
    expect(await k.db.get('occurrences', second)).toEqual(record);
    expect(await k.db.getAll('ledger')).toEqual(ledger);
    expect((await open(t.taskId)).map((o) => o.dueDate)).toEqual(['2027-01-10']); // the 6th is already done
    expect((await k.s.tasks.complete(k.me, await t.occ())).changed).toBe(true);
    expect((await open(t.taskId)).map((o) => o.dueDate)).toEqual(['2027-01-14']);
  });

  it('keeps old dates finished even when the new schedule names the same next date', async () => {
    const t = await k.add('Walk', { recurrence: rule({}) });
    const first = await t.occ();
    await k.s.tasks.complete(k.me, first);
    await k.s.tasks.update(k.me, t.taskId, draft({ recurrence: rule({ freq: 'week', weekdays: ['WE'] }) }));
    const before = await all(t.taskId);
    await expect(k.s.tasks.reopen(k.me, first)).rejects.toThrow(/schedule/);
    expect(await all(t.taskId)).toEqual(before);
    expect(before.filter((o) => o.status === 'open').map((o) => o.dueDate)).toEqual(['2027-01-06']);
  });

  it('keeps old dates finished when the new schedule has no dates left', async () => {
    const t = await k.add('Walk', { recurrence: rule({}) });
    const first = await t.occ();
    await k.s.tasks.complete(k.me, first);
    await k.s.tasks.update(k.me, t.taskId, draft({ recurrence: rule({ end: { type: 'until', date: '2027-01-05' } }) }));
    expect(await open(t.taskId)).toEqual([]);
    await expect(k.s.tasks.reopen(k.me, first)).rejects.toThrow(/schedule/);
  });

  it('counts "after it is done" repeats from the schedule that set the limit', async () => {
    const t = await k.add('Walk', { recurrence: rule({ start: '2027-01-04' }) });
    await k.s.tasks.complete(k.me, await t.occ());
    await k.s.tasks.complete(k.me, await t.occ());
    await k.s.tasks.update(k.me, t.taskId, draft({ recurrence: { kind: 'after-completion', interval: 1, unit: 'day', start: '2027-01-08', end: { type: 'count', count: 3 } } }));
    let finished = 0;
    while ((await open(t.taskId)).length) { await k.s.tasks.complete(k.me, await t.occ()); finished++; }
    expect(finished).toBe(3);
  });

  it('can finish a date again after undoing back past it', async () => {
    const t = await k.add('Walk', { recurrence: rule({}) });
    const first = await t.occ();
    await k.s.tasks.complete(k.me, first);
    const second = await t.occ();
    await k.s.tasks.complete(k.me, second);
    await k.s.tasks.reopen(k.me, second);
    await k.s.tasks.reopen(k.me, first);
    await k.s.tasks.complete(k.me, first);
    expect((await k.s.tasks.complete(k.me, await t.occ())).changed).toBe(true);
    expect((await k.s.shop.belongings(k.me)).wallet).toEqual({ coins: 20, xp: 20 });
  });
});

describe('history', () => {
  it('records what was done, whatever the task says later', async () => {
    const t = await k.add('Walk', { notes: 'North loop', priority: 2, tags: ['legs'], effort: 'small', dueDate: '2027-01-05', dueTime: '21:00', subtasks: [{ id: 's1', title: 'Shoes' }] });
    await k.s.tasks.complete(k.me, await t.occ());
    await k.s.tasks.update(k.me, t.taskId, draft({ title: 'Run', notes: '', priority: 0, tags: ['new'], effort: 'large', dueDate: '2027-02-01', timezone: 'Asia/Tokyo' }));
    const [row] = historyRows(await k.s.tasks.space(k.me, k.space), '2027-01-05');
    expect(row).toMatchObject({ title: 'Walk', notes: 'North loop', priority: 2, tags: ['legs'], effort: 'small', due: { date: '2027-01-05', time: '21:00' }, subtasks: [{ id: 's1', title: 'Shoes' }] });
  });
});

describe('restoring a backup', () => {
  it('refuses a file with no people in it', async () => {
    const saved = await k.s.backup.exportAll();
    const broken = JSON.parse(saved);
    broken.stores.users = [];
    await expect(k.s.backup.importAll(JSON.stringify(broken))).rejects.toMatchObject({ code: 'invalid' });
    expect(await k.s.backup.exportAll()).toBe(saved);
  });
});

describe('shared tasks', () => {
  let home: string;
  const shared = async (d: Partial<TaskDraft>, by = 'robin') => {
    const task = await k.s.tasks.create(by, home, draft(d));
    return { taskId: task.id, id: (await open(task.id))[0]!.id };
  };
  beforeEach(async () => {
    await k.s.session.startDemo(ZONE, { replace: true });
    home = (await k.s.people.spaces('robin')).find((x) => x.kind === 'household')!.id;
  });

  it('does not let someone skip a task assigned to another person', async () => {
    const { id } = await shared({ assigneeId: 'robin', recurrence: rule({}) });
    await expect(k.s.tasks.skip('sam', id)).rejects.toMatchObject({ code: 'forbidden' });
  });
  it('leaves a finished task alone: no steps, no claiming', async () => {
    const { id } = await shared({ subtasks: [{ id: 's1', title: 'One' }] });
    await k.s.tasks.complete('robin', id);
    await expect(k.s.tasks.setStep('robin', id, 's1', true)).rejects.toMatchObject({ code: 'conflict' });
    await expect(k.s.tasks.claim('sam', id, true)).rejects.toMatchObject({ code: 'conflict' });
  });
  it('refuses steps that are not on the task', async () => {
    const { id } = await shared({ subtasks: [{ id: 's1', title: 'One' }] });
    await expect(k.s.tasks.setStep('robin', id, 'nope', true)).rejects.toMatchObject({ code: 'not-found' });
    for (const done of [true, true, false, false]) {
      await k.s.tasks.setStep('robin', id, 's1', done);
      expect((await k.db.get('occurrences', id))!.doneSubtasks).toEqual(done ? ['s1'] : []);
    }
  });
  it('does not skip an archived or deleted task', async () => {
    const { id, taskId } = await shared({ recurrence: rule({}) });
    await k.s.tasks.setState('robin', taskId, 'deleted');
    await expect(k.s.tasks.skip('robin', id)).rejects.toMatchObject({ code: 'conflict' });
  });
  it('checks the time when moving a task', async () => {
    const { id } = await shared({ dueDate: '2027-01-05' });
    await expect(k.s.tasks.reschedule('robin', id, '2027-01-06', '25:99')).rejects.toMatchObject({ code: 'invalid' });
  });
  it('moves a waiting reminder when a task is claimed, handed back, or its person leaves', async () => {
    const { id } = await shared({ dueDate: '2027-01-05', reminder: { type: 'at-due' } });
    const whose = async () => (await k.db.get('reminders', id))?.userId;
    expect(await whose()).toBe('robin');
    await k.s.tasks.claim('sam', id, true);
    expect(await whose()).toBe('sam');
    await k.s.people.removeMember('robin', home, 'sam');
    expect(await whose()).toBe('robin');
  });
});

describe('reminders', () => {
  const remind = { dueDate: '2027-01-05', dueTime: '08:30', reminder: { type: 'at-due' as const } };
  it('keeps a snooze or dismissal when only the name or notes change', async () => {
    const t = await k.add('Call', remind);
    const id = await t.occ();
    await k.s.reminders.dismiss(k.me, id);
    await k.s.tasks.update(k.me, t.taskId, draft({ ...remind, title: 'Call the bank', notes: 'Ask about fees' }));
    expect(await k.s.reminders.due(k.me)).toEqual([]);
  });
  it('tries again when a notification fails', async () => {
    await k.add('Call', remind);
    let fail = true;
    const sent: string[] = [];
    const channel = { id: 'test', ready: () => true, deliver: async (i: { title: string }) => { if (fail) throw new Error('blocked'); sent.push(i.title); } };
    await k.s.reminders.deliver(k.me, channel).catch(() => undefined);
    fail = false;
    k.clock.advance(5 * 60_000);
    await k.s.reminders.deliver(k.me, channel);
    expect(sent).toEqual(['Call']);
  });
  it('follows a change to the all-day reminder time', async () => {
    const t = await k.add('Call', { dueDate: '2027-01-06', reminder: { type: 'at-due' } });
    await k.s.people.updateSettings(k.me, { allDayReminderTime: '07:00' });
    expect((await k.db.get('reminders', await t.occ()))!.fireAt).toBe(Date.parse('2027-01-06T13:00:00Z'));
  });
  it('allows an exact reminder on a task with no due date', async () => {
    const t = await k.add('Call', { reminder: { type: 'exact', date: '2027-01-05', time: '08:00' } });
    expect((await k.s.reminders.due(k.me)).map((r) => r.reminder.id)).toEqual([await t.occ()]);
  });
});

describe('schedules in another time zone', () => {
  it('catches up on the schedule\'s own calendar, not the person\'s', async () => {
    // 9 AM Chicago on the 5th is already 4 AM on the 6th in Auckland.
    const t = await k.add('Call Auckland', { recurrence: rule({ start: '2027-01-05' }), dueTime: '09:00', timezone: 'Pacific/Auckland' });
    const { next } = await k.s.tasks.complete(k.me, await t.occ());
    expect(next!.dueDate).toBe('2027-01-07');
    expect(openRows(await k.s.tasks.space(k.me, k.space), '2027-01-05')).toHaveLength(1);
  });
});

describe('buying', () => {
  it('does not pass off a different request as a repeat', async () => {
    for (let i = 0; i < 4; i++) await k.s.tasks.complete(k.me, await (await k.add(`Big ${i}`, { effort: 'large' })).occ());
    await k.s.shop.buy(k.me, 'long-scarf', 'req', { use: false });
    expect(await k.s.shop.buy(k.me, 'long-scarf', 'req', { use: false })).toMatchObject({ replayed: true });
    await expect(k.s.shop.buy(k.me, 'long-scarf', 'req', { use: true })).rejects.toMatchObject({ code: 'conflict' });
  });
  it('checks a saved look before keeping it', async () => {
    await k.s.people.saveCharacter(k.me, { name: 'Wren', pronouns: '', appearance: (await import('../art/character/starter.ts')).STARTER_LOOK });
    await expect(k.s.people.saveLook(k.me, 'Bad', { head: 'gate-helm' })).rejects.toMatchObject({ code: 'not-owned' });
    await expect(k.s.people.saveLook(k.me, 'Bad', { head: 'nope' })).rejects.toThrow();
  });
});
