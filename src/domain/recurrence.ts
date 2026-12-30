import { RRule } from 'rrule';
import { addUnits, addWithin, dayOf, daysBetween, isDate, monthOf, weekdayOf, type ISODate, type Unit } from './dates.ts';

export type Weekday = 'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU';
export const WEEKDAYS: readonly Weekday[] = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
export const WEEKDAY_NAMES: Record<Weekday, string> = {
  MO: 'Monday', TU: 'Tuesday', WE: 'Wednesday', TH: 'Thursday', FR: 'Friday', SA: 'Saturday', SU: 'Sunday',
};
export type Ordinal = 1 | 2 | 3 | 4 | -1;
export const ORDINAL_NAMES: Record<Ordinal, string> = { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth', [-1]: 'last' };

/** Which day inside a month. `weekday` means Monday to Friday. Day -1 is the last day of the month. */
export type MonthPattern =
  | { mode: 'dates'; days: number[] }
  | { mode: 'ordinal'; ordinal: Ordinal; day: Weekday | 'weekday' | 'weekend' };

export type RecurrenceEnd = { type: 'never' } | { type: 'until'; date: ISODate } | { type: 'count'; count: number };

/** Fixed to the calendar. Finishing late never moves later dates. */
export interface CalendarRule {
  kind: 'calendar';
  freq: Unit;
  interval: number;
  /** Used when freq is week. */
  weekdays?: Weekday[];
  /** Used when freq is month or year. A yearly rule repeats in the start date's month. */
  month?: MonthPattern;
  /** What to do when a month has no 29th, 30th, or 31st. */
  shortMonth: 'last-day' | 'skip';
  start: ISODate;
  end: RecurrenceEnd;
}

/** Counted from the day the previous one was finished. */
export interface CompletionRule {
  kind: 'after-completion';
  interval: number;
  unit: Unit;
  start: ISODate;
  end: RecurrenceEnd;
}

export type RecurrenceRule = CalendarRule | CompletionRule;

const FREQ: Record<Unit, string> = { day: 'DAILY', week: 'WEEKLY', month: 'MONTHLY', year: 'YEARLY' };
const DAY_SETS = { weekday: 'MO,TU,WE,TH,FR', weekend: 'SA,SU' } as const;

/**
 * The rule as RFC 5545 RRULE values. Usually one. A rule naming several month
 * days including the 29th to 31st needs one line per clamped day, because
 * "the 31st or the last day" is written with BYSETPOS.
 */
export function toRRules(rule: CalendarRule): string[] {
  const parts = [`FREQ=${FREQ[rule.freq]}`, `INTERVAL=${rule.interval}`];
  if (rule.freq === 'day') return [parts.join(';')];
  if (rule.freq === 'week') {
    const days = rule.weekdays?.length ? rule.weekdays : [WEEKDAYS[weekdayOf(rule.start) - 1]!];
    return [[...parts, 'WKST=MO', `BYDAY=${WEEKDAYS.filter((d) => days.includes(d)).join(',')}`].join(';')];
  }
  if (rule.freq === 'year') parts.push(`BYMONTH=${monthOf(rule.start)}`);
  const pattern = rule.month ?? { mode: 'dates', days: [dayOf(rule.start)] };
  if (pattern.mode === 'ordinal') {
    if (pattern.day === 'weekday' || pattern.day === 'weekend') {
      return [[...parts, `BYDAY=${DAY_SETS[pattern.day]}`, `BYSETPOS=${pattern.ordinal}`].join(';')];
    }
    return [[...parts, `BYDAY=${pattern.ordinal > 0 ? '+' : ''}${pattern.ordinal}${pattern.day}`].join(';')];
  }
  const clamp = rule.shortMonth === 'last-day';
  const plain = pattern.days.filter((d) => !(clamp && d > 28));
  const out: string[] = [];
  if (plain.length) out.push([...parts, `BYMONTHDAY=${[...plain].sort((a, b) => a - b).join(',')}`].join(';'));
  for (const d of pattern.days.filter((x) => clamp && x > 28)) {
    const upTo = Array.from({ length: d - 27 }, (_, i) => 28 + i);
    out.push([...parts, `BYMONTHDAY=${upTo.join(',')}`, 'BYSETPOS=-1'].join(';'));
  }
  return out;
}

const iso = (d: Date): ISODate => d.toISOString().slice(0, 10);

/**
 * A later date to begin expanding from that lands on the same dates. It moves
 * by whole intervals, so a daily task from ten years ago costs no more than one
 * from last week. Rules with an end count start at the beginning, because the
 * count does, and 999 is the most a count can be.
 */
function anchorNear(rule: CalendarRule, from: ISODate): ISODate {
  if (rule.end.type === 'count' || from <= rule.start) return rule.start;
  const { start, interval, freq } = rule;
  const months = (Number(from.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + monthOf(from) - monthOf(start);
  const periods = freq === 'day' ? daysBetween(start, from) : freq === 'week' ? Math.floor(daysBetween(start, from) / 7) - 1 : freq === 'month' ? months - 1 : Math.floor(months / 12) - 1;
  const steps = Math.floor(periods / interval);
  if (steps < 1) return start;
  const at = addUnits(start, steps * interval, freq);
  // Begin on the first of the period, since the pattern may name an earlier day than the start date.
  return freq === 'month' ? `${at.slice(0, 7)}-01` : freq === 'year' ? `${at.slice(0, 4)}-01-01` : at;
}

/**
 * Dates the calendar rule names, on or after `from`. Expansion runs on plain
 * dates pinned to UTC, so no time zone or daylight saving shift can touch it.
 */
export function calendarDates(rule: CalendarRule, limit: number, from: ISODate = rule.start, through?: ISODate): ISODate[] {
  const count = rule.end.type === 'count' ? rule.end.count : Infinity;
  const last = rule.end.type === 'until' && (!through || rule.end.date < through) ? rule.end.date : through;
  const found = new Set<ISODate>();
  const anchor = anchorNear(rule, from);
  for (const line of toRRules(rule)) {
    const rr = new RRule({ ...RRule.parseString(line), dtstart: new Date(`${anchor}T00:00:00Z`) });
    let seen = 0, kept = 0;
    rr.all((d) => {
      const date = iso(d);
      if (last && date > last) return false;
      if (++seen > count) return false;
      found.add(date);
      if (date >= from) kept++;
      return kept < limit;
    });
  }
  const sorted = [...found].sort();
  return (count === Infinity ? sorted : sorted.slice(0, count)).filter((d) => d >= from).slice(0, limit);
}

export const firstDate = (rule: RecurrenceRule): ISODate | null =>
  rule.kind === 'after-completion' ? rule.start : (calendarDates(rule, 1)[0] ?? null);

export function dateAfter(rule: CalendarRule, date: ISODate): ISODate | null {
  const from = addWithin(date, 1, 'day');
  return from && (calendarDates(rule, 1, from)[0] ?? null);
}

/** True when two rules name the same dates and end the same way, however they were written. */
export function sameRule(a: RecurrenceRule | null, b: RecurrenceRule | null): boolean {
  const key = (r: RecurrenceRule | null) => r && JSON.stringify([r.kind, r.interval, r.start, r.end.type, r.end.type === 'until' ? r.end.date : r.end.type === 'count' ? r.end.count : 0,
    r.kind === 'calendar' ? [r.freq, toRRules(r)] : r.unit]);
  return key(a) === key(b);
}

/** The next few dates, from `first` when the series is already under way. For after-completion rules this assumes each one is finished on its due date. */
export function previewDates(rule: RecurrenceRule, n = 5, first: ISODate = rule.start): ISODate[] {
  if (rule.kind === 'calendar') return calendarDates(rule, n, first);
  const out: ISODate[] = [];
  const max = rule.end.type === 'count' ? Math.min(n, rule.end.count) : n;
  for (let d: ISODate | null = first; d && out.length < max; d = addWithin(d, rule.interval, rule.unit)) {
    if (rule.end.type === 'until' && d > rule.end.date) break;
    out.push(d);
  }
  return out;
}

/**
 * The date that follows a settled occurrence, or null when the series is over.
 *
 * Calendar rules: finishing one catches you up through that day, so the next
 * is the first scheduled date after both the occurrence and the day it was
 * finished. Skipping only passes over the one date, so a date that falls today
 * still stands. Dates missed in between never pile up as separate tasks.
 */
export function followingDate(
  rule: RecurrenceRule,
  settled: { scheduled: ISODate; on: ISODate; how: 'done' | 'skipped'; position: number },
): ISODate | null {
  if (rule.kind === 'after-completion') {
    if (rule.end.type === 'count' && settled.position >= rule.end.count) return null;
    const next = addWithin(settled.on, rule.interval, rule.unit);
    return next && rule.end.type === 'until' && next > rule.end.date ? null : next;
  }
  const floor = settled.how === 'done' ? settled.on : addUnits(settled.on, -1, 'day');
  return dateAfter(rule, settled.scheduled > floor ? settled.scheduled : floor);
}

export function validateRule(rule: RecurrenceRule): string | null {
  if (!isDate(rule.start)) return 'Choose a start date.';
  if (!Number.isInteger(rule.interval) || rule.interval < 1 || rule.interval > 999) return 'Repeat every 1 to 999.';
  if (rule.end.type === 'count' && (!Number.isInteger(rule.end.count) || rule.end.count < 1 || rule.end.count > 999)) return 'End after 1 to 999 times.';
  if (rule.end.type === 'until' && (!isDate(rule.end.date) || rule.end.date < rule.start)) return 'The end date must be on or after the start date.';
  if (rule.kind === 'calendar') {
    if (rule.freq === 'week' && rule.weekdays?.length === 0) return 'Choose at least one weekday.';
    if (rule.month?.mode === 'dates' && (rule.month.days.length === 0 || rule.month.days.some((d) => d !== -1 && (d < 1 || d > 31)))) return 'Choose at least one day of the month.';
    if (!firstDate(rule)) return 'This schedule has no dates. Check the end date.';
  }
  return null;
}

const list = (items: string[]) =>
  items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')}${items.length > 2 ? ',' : ''} and ${items.at(-1)}`;
const nth = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function describeRule(rule: RecurrenceRule, opts: { short?: boolean } = {}): string {
  const every = (n: number, u: Unit) => (n === 1 ? `Every ${u}` : `Every ${n} ${u}s`);
  let text: string;
  if (rule.kind === 'after-completion') {
    text = `${rule.interval} ${rule.unit}${rule.interval === 1 ? '' : 's'} after it is done`;
  } else if (rule.freq === 'week') {
    const days = WEEKDAYS.filter((d) => (rule.weekdays ?? [WEEKDAYS[weekdayOf(rule.start) - 1]!]).includes(d));
    if (rule.interval === 1 && days.length === 7) text = 'Every day';
    else if (rule.interval === 1 && days.join() === DAY_SETS.weekday) text = 'Every weekday';
    else {
      const names = days.map((d) => (opts.short && days.length > 1 ? WEEKDAY_NAMES[d].slice(0, 3) : WEEKDAY_NAMES[d]));
      text = rule.interval === 1 ? `Every ${list(names)}` : `Every ${rule.interval} weeks on ${list(names)}`;
    }
  } else if (rule.freq === 'day') {
    text = every(rule.interval, 'day');
  } else {
    const p = rule.month ?? { mode: 'dates' as const, days: [dayOf(rule.start)] };
    const on = p.mode === 'ordinal'
      ? `the ${ORDINAL_NAMES[p.ordinal]} ${p.day === 'weekday' ? 'weekday' : p.day === 'weekend' ? 'weekend day' : WEEKDAY_NAMES[p.day]}`
      : list([...p.days].sort((a, b) => (a === -1 ? 99 : a) - (b === -1 ? 99 : b)).map((d) => (d === -1 ? 'the last day' : `the ${nth(d)}`)));
    text = rule.freq === 'year'
      ? `${every(rule.interval, 'year')} on ${on} of ${MONTHS[monthOf(rule.start) - 1]}`
      : `${every(rule.interval, 'month')} on ${on}`;
  }
  if (opts.short) return text;
  if (rule.end.type === 'until') text += `, until ${rule.end.date}`;
  if (rule.end.type === 'count') text += `, ${rule.end.count} ${rule.end.count === 1 ? 'time' : 'times'}`;
  return text;
}
