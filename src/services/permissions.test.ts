import { beforeEach, describe, expect, it } from 'vitest';
import { refusal, type TaskAction } from '../domain/permissions.ts';
import type { Role } from '../domain/types.ts';
import { toRow } from '../domain/views.ts';
import { emptyDraft } from './tasks.ts';
import { kit, ZONE, type Kit } from './testKit.ts';

/** The table in docs/PERMISSIONS.md, line for line. */
describe('the permission table', () => {
  const who = (role: Role, p: { assignee?: boolean; creator?: boolean; finisher?: boolean }, taken: boolean) =>
    ({ me: 'me', role, assigneeId: p.assignee ? 'me' : taken ? 'other' : null, createdBy: p.creator ? 'me' : 'other', settledBy: p.finisher ? 'me' : 'other' });
  it.each<[TaskAction, string, boolean, Parameters<typeof who>]>([
    ['finish', 'member, unassigned', true, ['member', {}, false]], ['finish', 'assignee', true, ['member', { assignee: true }, true]],
    ['finish', 'member, taken', false, ['member', {}, true]], ['finish', 'creator, taken', false, ['member', { creator: true }, true]], ['finish', 'admin, taken', false, ['admin', {}, true]], ['finish', 'owner, taken', false, ['owner', {}, true]],
    ['claim', 'member, unassigned', true, ['member', {}, false]], ['claim', 'member, taken', false, ['member', {}, true]], ['claim', 'owner, taken', false, ['owner', {}, true]],
    ['release', 'assignee', true, ['member', { assignee: true }, true]], ['release', 'admin', false, ['admin', {}, true]],
    ['edit', 'member, unassigned', true, ['member', {}, false]], ['edit', 'member, taken', false, ['member', {}, true]], ['edit', 'assignee', true, ['member', { assignee: true }, true]], ['edit', 'creator', true, ['member', { creator: true }, true]], ['edit', 'admin', true, ['admin', {}, true]], ['edit', 'owner', true, ['owner', {}, true]],
    ['reopen', 'finisher', true, ['member', { finisher: true }, false]], ['reopen', 'other member', false, ['member', { creator: true }, false]], ['reopen', 'admin', true, ['admin', {}, false]],
  ])('%s by %s: %s', (action, _who, allowed, args) => expect(refusal(action, who(...args)) === null).toBe(allowed));
});

describe('services follow the table', () => {
  let k: Kit;
  let home: string;
  beforeEach(async () => {
    k = await kit();
    await k.s.session.startDemo(ZONE, { replace: true });
    home = (await k.s.people.spaces('robin')).find((x) => x.kind === 'household')!.id;
    await k.s.people.addMember('robin', home, 'jo');
  });
  /** Added by Sam for Sam. Robin owns the space, Jo is a plain member. */
  const sams = async () => {
    const t = await k.s.tasks.create('sam', home, { ...emptyDraft(ZONE), title: 'Mow', assigneeId: 'sam', dueDate: '2027-01-05', recurrence: { kind: 'calendar', freq: 'day', interval: 1, shortMonth: 'last-day', start: '2027-01-05', end: { type: 'never' } }, subtasks: [{ id: 's', title: 'Fuel' }] });
    return { t, id: (await k.db.getAllFromIndex('occurrences', 'byTask', t.id))[0]!.id };
  };
  it.each(['jo', 'robin'])('keeps %s from doing Sam\'s work for them', async (who) => {
    const { id } = await sams();
    for (const act of [() => k.s.tasks.complete(who, id), () => k.s.tasks.skip(who, id), () => k.s.tasks.setStep(who, id, 's', true), () => k.s.tasks.claim(who, id, false)]) await expect(act()).rejects.toMatchObject({ code: 'forbidden' });
  });
  it('lets an owner, but not another member, change or remove it', async () => {
    const { t, id } = await sams();
    const edit = { ...t, title: 'Mow the back' };
    for (const act of [() => k.s.tasks.update('jo', t.id, edit), () => k.s.tasks.reschedule('jo', id, '2027-01-09'), () => k.s.tasks.setState('jo', t.id, 'deleted')]) await expect(act()).rejects.toMatchObject({ code: 'forbidden' });
    await k.s.tasks.update('robin', t.id, { ...edit, assigneeId: 'robin' });
    expect((await k.s.tasks.complete('robin', id)).changed).toBe(true);
    await expect(k.s.tasks.reopen('sam', id)).rejects.toMatchObject({ code: 'forbidden' });
  });
  it('lets only an owner or admin remove a shared list, and history keeps its name', async () => {
    const space = await k.s.tasks.space('sam', home);
    const list = space.lists.find((l) => l.name === 'Chores')!;
    await expect(k.s.people.removeList('sam', list.id)).rejects.toMatchObject({ code: 'forbidden' });
    await k.s.people.removeList('robin', list.id);
    const after = await k.s.tasks.space('sam', home);
    const done = after.occurrences.find((o) => o.status === 'done' && o.record?.listName === 'Chores')!;
    expect(toRow(after, after.tasks.find((t) => t.id === done.taskId)!, done, '2027-01-05')).toMatchObject({ list: null, listName: 'Chores' });
  });
});

describe('reminders in a shared space', () => {
  let k: Kit;
  beforeEach(async () => { k = await kit(); });
  const wait = { dueDate: '2027-01-05', dueTime: '08:00', reminder: { type: 'at-due' as const } };
  const channel = (fn: () => void | Promise<void> = () => undefined, ready = true) => { const sent: string[] = []; return { sent, id: 't', ready: () => ready, deliver: async (i: { title: string }) => { await fn(); sent.push(i.title); } }; };

  it('marks nothing when notifications are not allowed, and the list still shows it', async () => {
    const t = await k.add('Call', wait);
    expect(await k.s.reminders.deliver(k.me, channel(undefined, false))).toEqual({ shown: 0, failed: 0 });
    expect(await k.db.get('reminders', await t.occ())).toMatchObject({ deliveredAt: null, attempts: 0 });
    expect(await k.s.reminders.due(k.me)).toHaveLength(1);
  });
  it('backs off after failures, then gives up and stays in the list', async () => {
    await k.add('Call', wait);
    const c = channel(() => { throw new Error('no'); });
    let tries = 0;
    for (let minute = 0; minute < 60; minute++) { tries += (await k.s.reminders.deliver(k.me, c)).failed; k.clock.advance(60_000); }
    expect(tries).toBe(5);
    expect(await k.s.reminders.due(k.me)).toHaveLength(1);
  });
  it('lets another tab take over after a tab dies in the middle', async () => {
    await k.add('Call', wait);
    void k.s.reminders.deliver(k.me, channel(() => new Promise(() => undefined)));
    await new Promise((r) => setTimeout(r, 20));
    const tab = await k.otherTab(), c = channel();
    await tab.reminders.deliver(k.me, c);
    expect(c.sent).toEqual([]);
    k.clock.advance(61_000);
    await tab.reminders.deliver(k.me, c);
    expect(c.sent).toEqual(['Call']);
  });
  it('drops a reminder that was dismissed just before it would have shown', async () => {
    const first = await (await k.add('First', wait)).occ(), second = await (await k.add('Second', wait)).occ();
    const c = channel(async () => { await k.s.reminders.dismiss(k.me, first); await k.s.reminders.dismiss(k.me, second); });
    await k.s.reminders.deliver(k.me, c);
    expect(c.sent).toHaveLength(1);
  });
  it('keeps a snooze made while it was being shown', async () => {
    const id = await (await k.add('Call', wait)).occ();
    await k.s.reminders.deliver(k.me, channel(() => k.s.reminders.snooze(k.me, id, 'hour')));
    expect(await k.db.get('reminders', id)).toMatchObject({ deliveredAt: null, attempts: 0 });
    k.clock.advance(3_600_000);
    const c = channel();
    await k.s.reminders.deliver(k.me, c);
    expect(c.sent).toEqual(['Call']);
  });
  it('does not repeat after an unrelated edit, and does after a real change', async () => {
    const t = await k.add('Call', wait);
    const c = channel();
    const save = (d: object) => k.s.tasks.update(k.me, t.taskId, { ...emptyDraft(ZONE), title: 'Call', ...wait, ...d });
    await k.s.reminders.deliver(k.me, c);
    await save({ notes: 'New notes', tags: ['x'] });
    await k.s.reminders.deliver(k.me, c);
    expect(c.sent).toHaveLength(1);
    await save({ dueTime: '08:30' });
    await k.s.reminders.deliver(k.me, c);
    expect(c.sent).toHaveLength(2);
  });
  it('keeps a snooze through archive and restore, and comes back quietly after an undo', async () => {
    const t = await k.add('Call', wait);
    const id = await t.occ();
    await k.s.reminders.snooze(k.me, id, 'hour');
    await k.s.tasks.setState(k.me, t.taskId, 'archived');
    await k.s.tasks.setState(k.me, t.taskId, 'active');
    expect(await k.s.reminders.due(k.me)).toEqual([]);
    k.clock.advance(3_600_000);
    await k.s.tasks.complete(k.me, id);
    await k.s.tasks.reopen(k.me, id);
    const c = channel();
    await k.s.reminders.deliver(k.me, c);
    expect(c.sent).toEqual([]);
    expect(await k.s.reminders.due(k.me)).toHaveLength(1);
  });
  it('moves an all-day reminder with the person\'s zone, but not one with a time', async () => {
    const allDay = await (await k.add('All day', { dueDate: '2027-01-06', reminder: { type: 'at-due' } })).occ();
    const timed = await (await k.add('Timed', { dueDate: '2027-01-06', dueTime: '09:00', reminder: { type: 'at-due' } })).occ();
    await k.s.people.updateSettings(k.me, { timezone: 'Europe/London' });
    expect((await k.db.get('reminders', allDay))!.fireAt).toBe(Date.parse('2027-01-06T09:00:00Z'));
    expect((await k.db.get('reminders', timed))!.fireAt).toBe(Date.parse('2027-01-06T15:00:00Z'));
  });
  it('opens a fresh reminder for the next date of a series', async () => {
    const t = await k.add('Call', { ...wait, recurrence: { kind: 'calendar', freq: 'day', interval: 1, shortMonth: 'last-day', start: '2027-01-05', end: { type: 'never' } } });
    const first = await t.occ();
    await k.s.reminders.deliver(k.me, channel());
    await k.s.tasks.complete(k.me, first);
    expect(await k.db.getAll('reminders')).toMatchObject([{ id: await t.occ(), dueAt: Date.parse('2027-01-06T14:00:00Z'), deliveredAt: null }]);
  });
});
