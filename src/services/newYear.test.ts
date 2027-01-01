import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatLong, formatShort, localParts, relativeDay } from '../domain/dates.ts';
import { parseQuickAdd } from '../domain/quickAdd.ts';
import type { RecurrenceRule } from '../domain/recurrence.ts';
import { dayHere } from '../ui/files.ts';
import { browserChannel } from '../ui/notify.ts';
import { kit, ZONE } from './testKit.ts';

const EVE = '2027-12-31', DAY = '2028-01-01';
const every = (freq: 'day' | 'week' | 'month' | 'year', more = {}): RecurrenceRule => ({ kind: 'calendar', freq, interval: 1, shortMonth: 'last-day', start: EVE, end: { type: 'never' }, ...more });

describe('a year that ends', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  it.each([
    ['daily', every('day'), DAY],
    ['weekly', every('week', { weekdays: ['FR'] }), '2028-01-07'],
    ['monthly on the 31st', every('month', { month: { mode: 'dates', days: [31] } }), '2028-01-31'],
    ['quarterly', every('month', { interval: 3, month: { mode: 'dates', days: [31] } }), '2028-03-31'],
    ['yearly', every('year'), '2028-12-31'],
    ['a day after it was done', { kind: 'after-completion', interval: 1, unit: 'day', start: EVE, end: { type: 'never' } } satisfies RecurrenceRule, DAY],
  ])('goes on with a task that repeats %s, whether it was done a second before midnight or is undone after', async (_, recurrence, next) => {
    const k = await kit();
    k.clock.set('2028-01-01T05:59:59Z');
    const t = await k.add('Walk', { recurrence, dueDate: EVE }), first = await t.occ();
    await k.s.tasks.complete(k.me, first);
    const open = async () => (await k.db.getAllFromIndex('occurrences', 'byTask', t.taskId)).filter((o) => o.status === 'open').map((o) => o.dueDate);
    expect(await open()).toEqual([next]);
    k.clock.set('2028-01-01T06:00:01Z');
    await k.s.tasks.reopen(k.me, first);
    expect(await open()).toEqual([EVE]);
    expect(localParts(k.clock.now(), ZONE).date).toBe(DAY);
  });

  it('names days on both sides of midnight', () => {
    expect([relativeDay(DAY, EVE), relativeDay(EVE, DAY)]).toEqual(['Tomorrow', 'Yesterday']);
    expect([formatShort('2027-12-25', DAY), formatShort('2028-01-08', EVE)]).toEqual(['Sat, Dec 25, 2027', 'Sat, Jan 8, 2028']);
    expect([formatLong(EVE, EVE), formatLong(EVE, DAY)]).toEqual(['Friday, December 31', 'Friday, December 31, 2027']);
  });

  it.each([
    ['Call tomorrow', EVE, DAY], ['Call on Jan 1', EVE, DAY], ['Call on Dec 31', EVE, EVE], ['Call on Dec 31', DAY, '2028-12-31'],
    ['Call next Saturday', EVE, DAY], ['Call in 1 month', EVE, '2028-01-31'], ['Call on Dec 31 2027', DAY, EVE],
  ])('reads "%s" typed on %s', (text, today, due) => { expect(parseQuickAdd(text, today).dueDate).toBe(due); });

  it.each([['2028-01-03', 'Due Mon, Jan 3, 2028'], [EVE, 'Due Fri, Dec 31']])('says in a notification when %s is due', async (dueDate, body) => {
    const shown: unknown[] = [];
    vi.useFakeTimers({ now: new Date(2027, 11, 31, 9) });
    vi.stubGlobal('Notification', function (_title: string, more: object) { shown.push(more); });
    await browserChannel.deliver({ title: 'Walk', dueDate, dueTime: null, reminder: { id: 'r' } } as never);
    expect(shown).toMatchObject([{ body }]);
  });

  it('names a backup after the day on the device', () => {
    const late = new Date(2027, 11, 31, 23, 59), early = new Date(2028, 0, 1, 0, 1);
    expect([dayHere(late.getTime()), dayHere(early.getTime())]).toEqual([EVE, DAY]);
  });
});
