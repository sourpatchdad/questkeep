import { describe, expect, it } from 'vitest';
import { addDays, addUnits, dayOf, localParts, monthOf, toInstant, weekdayOf } from './dates.ts';
import { calendarDates, describeRule, followingDate, previewDates, sameRule, toRRules, validateRule, WEEKDAYS, type CalendarRule, type CompletionRule } from './recurrence.ts';

const cal = (r: Partial<CalendarRule> & Pick<CalendarRule, 'freq' | 'start'>): CalendarRule => ({ kind: 'calendar', interval: 1, shortMonth: 'last-day', end: { type: 'never' }, ...r });

describe('the schedules the brief asks for', () => {
  it('waters plants every Monday, Wednesday, and Friday', () => {
    const r = cal({ freq: 'week', start: '2027-01-05', weekdays: ['MO', 'WE', 'FR'] });
    expect(previewDates(r)).toEqual(['2027-01-06', '2027-01-08', '2027-01-11', '2027-01-13', '2027-01-15']);
    expect(describeRule(r)).toBe('Every Monday, Wednesday, and Friday');
  });
  it('replaces the filter every three months on the first Saturday', () => {
    const r = cal({ freq: 'month', interval: 3, start: '2027-01-01', month: { mode: 'ordinal', ordinal: 1, day: 'SA' } });
    expect(previewDates(r)).toEqual(['2027-01-02', '2027-04-03', '2027-07-03', '2027-10-02', '2028-01-01']);
  });
  it('reviews finances quarterly on the third Tuesday', () => {
    const r = cal({ freq: 'month', interval: 3, start: '2027-01-01', month: { mode: 'ordinal', ordinal: 3, day: 'TU' } });
    expect(previewDates(r)).toEqual(['2027-01-19', '2027-04-20', '2027-07-20', '2027-10-19', '2028-01-18']);
    expect(toRRules(r)).toEqual(['FREQ=MONTHLY;INTERVAL=3;BYDAY=+3TU']);
    expect(describeRule(r)).toBe('Every 3 months on the third Tuesday');
  });
  it('submits a report on the last weekday of every month', () => {
    const r = cal({ freq: 'month', start: '2027-01-01', month: { mode: 'ordinal', ordinal: -1, day: 'weekday' } });
    expect(previewDates(r)).toEqual(['2027-01-29', '2027-02-26', '2027-03-31', '2027-04-30', '2027-05-31']);
  });
  it('follows up 14 days after the previous one is done', () => {
    const r: CompletionRule = { kind: 'after-completion', interval: 14, unit: 'day', start: '2027-01-04', end: { type: 'never' } };
    expect(followingDate(r, { scheduled: '2027-01-04', on: '2027-01-09', how: 'done', position: 1 })).toBe('2027-01-23');
    expect(previewDates(r, 3)).toEqual(['2027-01-04', '2027-01-18', '2027-02-01']);
  });
});

describe('month ends and leap years', () => {
  it('uses the last day when a month has no 31st', () => {
    const r = cal({ freq: 'month', start: '2027-01-31', month: { mode: 'dates', days: [31] } });
    expect(previewDates(r)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
  });
  it('reaches February 29 in a leap year', () => {
    const r = cal({ freq: 'month', start: '2028-01-30', month: { mode: 'dates', days: [30] } });
    expect(previewDates(r, 3)).toEqual(['2028-01-30', '2028-02-29', '2028-03-30']);
  });
  it('can skip short months instead', () => {
    const r = cal({ freq: 'month', start: '2027-01-31', shortMonth: 'skip', month: { mode: 'dates', days: [31] } });
    expect(previewDates(r, 4)).toEqual(['2027-01-31', '2027-03-31', '2027-05-31', '2027-07-31']);
  });
  it('merges several month days without repeating a clamped one', () => {
    const r = cal({ freq: 'month', start: '2027-02-01', month: { mode: 'dates', days: [15, 30, 31] } });
    expect(previewDates(r, 5)).toEqual(['2027-02-15', '2027-02-28', '2027-03-15', '2027-03-30', '2027-03-31']);
  });
  it('supports the last day of the month directly', () => {
    const r = cal({ freq: 'month', start: '2028-02-01', month: { mode: 'dates', days: [-1] } });
    expect(previewDates(r, 3)).toEqual(['2028-02-29', '2028-03-31', '2028-04-30']);
  });
  it('keeps a February 29 birthday every year, or only in leap years', () => {
    expect(previewDates(cal({ freq: 'year', start: '2028-02-29' }), 5)).toEqual(['2028-02-29', '2029-02-28', '2030-02-28', '2031-02-28', '2032-02-29']);
    expect(previewDates(cal({ freq: 'year', start: '2028-02-29', shortMonth: 'skip' }), 3)).toEqual(['2028-02-29', '2032-02-29', '2036-02-29']);
  });
  it('finds a yearly ordinal weekday', () => {
    const r = cal({ freq: 'year', start: '2027-11-01', month: { mode: 'ordinal', ordinal: 4, day: 'TH' } });
    expect(previewDates(r, 3)).toEqual(['2027-11-25', '2028-11-23', '2029-11-22']);
  });
  it('clamps after-completion months', () => {
    expect(addUnits('2027-01-31', 1, 'month')).toBe('2027-02-28');
    expect(addUnits('2028-02-29', 1, 'year')).toBe('2029-02-28');
  });
  it('matches a day-by-day check of quarterly ordinals across a decade', () => {
    const r = cal({ freq: 'month', interval: 3, start: '2027-02-01', month: { mode: 'ordinal', ordinal: 3, day: 'TU' } });
    const expected: string[] = [];
    for (let d = '2027-02-01'; d < '2037-02-01'; d = addUnits(d, 1, 'day')) {
      if (weekdayOf(d) === 2 && Math.ceil(dayOf(d) / 7) === 3 && [2, 5, 8, 11].includes(monthOf(d))) expected.push(d);
    }
    expect(calendarDates(r, 500, r.start, '2037-01-31')).toEqual(expected);
  });
});

describe('ends', () => {
  it('stops after a count, counted from the start', () => {
    const r = cal({ freq: 'day', interval: 2, start: '2027-01-01', end: { type: 'count', count: 3 } });
    expect(previewDates(r)).toEqual(['2027-01-01', '2027-01-03', '2027-01-05']);
    expect(followingDate(r, { scheduled: '2027-01-05', on: '2027-01-05', how: 'done', position: 3 })).toBeNull();
  });
  it('includes the end date itself', () => {
    expect(previewDates(cal({ freq: 'week', start: '2027-01-04', weekdays: ['MO'], end: { type: 'until', date: '2027-01-18' } }))).toEqual(['2027-01-04', '2027-01-11', '2027-01-18']);
  });
  it('ends an after-completion series on its count', () => {
    const r: CompletionRule = { kind: 'after-completion', interval: 1, unit: 'month', start: '2027-01-31', end: { type: 'count', count: 2 } };
    expect(followingDate(r, { scheduled: '2027-01-31', on: '2027-01-31', how: 'done', position: 1 })).toBe('2027-02-28');
    expect(followingDate(r, { scheduled: '2027-02-28', on: '2027-02-28', how: 'done', position: 2 })).toBeNull();
  });
  it('rejects rules that cannot produce a date', () => {
    expect(validateRule(cal({ freq: 'week', start: '2027-01-01', weekdays: [] }))).toMatch(/weekday/);
    expect(validateRule(cal({ freq: 'day', start: '2027-01-01', interval: 0 }))).toMatch(/1 to 999/);
    expect(validateRule(cal({ freq: 'month', start: '2027-01-20', month: { mode: 'dates', days: [5] }, end: { type: 'until', date: '2027-01-31' } }))).toMatch(/no dates/);
  });
});

describe('what comes next', () => {
  const mwf = cal({ freq: 'week', start: '2027-01-04', weekdays: ['MO', 'WE', 'FR'] });
  it('catches up through today when an overdue one is finished', () => {
    expect(followingDate(mwf, { scheduled: '2027-01-04', on: '2027-01-08', how: 'done', position: 1 })).toBe('2027-01-11');
  });
  it('keeps the following date when finished early', () => {
    expect(followingDate(mwf, { scheduled: '2027-01-08', on: '2027-01-06', how: 'done', position: 1 })).toBe('2027-01-11');
  });
  it('leaves today standing when an old one is skipped', () => {
    expect(followingDate(mwf, { scheduled: '2027-01-04', on: '2027-01-08', how: 'skipped', position: 1 })).toBe('2027-01-08');
  });
});

describe('daylight saving time', () => {
  const zone = 'America/Chicago';
  it('keeps the wall-clock time on both sides of a change', () => {
    for (const d of ['2027-03-13', '2027-03-14', '2027-03-15', '2027-11-06', '2027-11-07', '2027-11-08']) {
      expect(localParts(toInstant(d, '09:00', zone), zone)).toEqual({ date: d, time: '09:00' });
    }
    expect(toInstant('2027-03-14', '09:00', zone) - toInstant('2027-03-13', '09:00', zone)).toBe(23 * 3_600_000);
  });
  it('moves a time that does not exist forward by the gap', () => {
    expect(localParts(toInstant('2027-03-14', '02:30', zone), zone)).toEqual({ date: '2027-03-14', time: '03:30' });
  });
  it('uses the first of two identical times in the fall', () => {
    expect(toInstant('2027-11-07', '01:30', zone)).toBe(Date.parse('2027-11-07T06:30:00Z'));
  });
  it('gives the same dates in any time zone, because dates have no zone', () => {
    const r = cal({ freq: 'day', start: '2027-03-12' });
    expect(previewDates(r, 4)).toEqual(['2027-03-12', '2027-03-13', '2027-03-14', '2027-03-15']);
  });
});

describe('expanding only the dates that are needed', () => {
  /** Every date from the start, the slow way, to compare against. */
  const slowly = (r: CalendarRule, from: string, through: string) => calendarDates(r, 5000, r.start, through).filter((d) => d >= from);
  let seed = 11;
  const roll = (n: number) => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed % n; };
  const random = (): CalendarRule => {
    const freq = (['day', 'week', 'month', 'year'] as const)[roll(4)]!;
    const days = [1 + roll(31), [28, 29, 30, 31, -1, 5][roll(6)]!];
    return {
      kind: 'calendar', freq, interval: 1 + roll(5), shortMonth: roll(2) ? 'last-day' : 'skip', start: addDays('2024-01-31', roll(400)), end: roll(3) ? { type: 'never' } : { type: 'count', count: 1 + roll(40) },
      ...(freq === 'week' ? { weekdays: WEEKDAYS.filter((_, i) => i === roll(7) || roll(3) === 0).concat('SU').filter((d, i, a) => a.indexOf(d) === i) } : {}),
      ...(freq === 'month' || freq === 'year' ? { month: roll(2) ? { mode: 'dates' as const, days: [...new Set(days)] } : { mode: 'ordinal' as const, ordinal: ([1, 2, 3, 4, -1] as const)[roll(5)]!, day: (['MO', 'FR', 'weekday', 'weekend'] as const)[roll(4)]! } } : {}),
    };
  };
  it('gives the same dates as expanding everything, for 400 random rules', () => {
    for (let i = 0; i < 400; i++) {
      const r = random(), from = addDays(r.start, roll(1500)), through = addDays(from, r.freq === 'day' ? 30 : 1500);
      if (validateRule(r)) continue;
      expect(calendarDates(r, 5000, from, through), JSON.stringify({ r, from })).toEqual(slowly(r, from, through));
    }
  });
  it('is quick for a daily task that began long ago', () => {
    const r: CalendarRule = { kind: 'calendar', freq: 'day', interval: 1, shortMonth: 'last-day', start: '1990-01-01', end: { type: 'never' } };
    const t = performance.now();
    for (let i = 0; i < 200; i++) calendarDates(r, 1, '2027-01-05');
    expect(performance.now() - t).toBeLessThan(400);
  });
  it('treats two ways of writing one schedule as the same', () => {
    const r: CalendarRule = { kind: 'calendar', freq: 'week', interval: 1, weekdays: ['TU', 'MO'], shortMonth: 'last-day', start: '2027-01-05', end: { type: 'never' } };
    expect(sameRule(r, { ...r, weekdays: ['MO', 'TU'], shortMonth: 'skip', month: { mode: 'dates', days: [3] } })).toBe(true);
    expect(sameRule(r, { ...r, interval: 2 })).toBe(false);
    expect(sameRule(r, null)).toBe(false);
  });
});
