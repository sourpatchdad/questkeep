import { Temporal } from 'temporal-polyfill';

/** A calendar date with no time and no zone: YYYY-MM-DD. All-day tasks use these end to end. */
export type ISODate = string;
/** A wall-clock time: HH:MM, 24-hour. */
export type ISOTime = string;

export type Unit = 'day' | 'week' | 'month' | 'year';

const plain = (d: ISODate) => Temporal.PlainDate.from(d);

/** The last day four digits can hold. A schedule that would pass it is over, here and on a server. */
export const LAST_DATE: ISODate = '9999-12-31';

export function isDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || v < '0001') return false;
  try { plain(v); return true; } catch { return false; }
}
export const isTime = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const zones = new Set<string>();
export function isZone(v: string): boolean {
  if (zones.has(v)) return true;
  // Asking the browser is slow, and a backup asks about every record.
  try { new Intl.DateTimeFormat('en-US', { timeZone: v }); zones.add(v); return true; } catch { return false; }
}

/** The local calendar date and wall time at an instant in a zone. */
export function localParts(ms: number, zone: string): { date: ISODate; time: ISOTime } {
  const z = Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone);
  return { date: z.toPlainDate().toString(), time: z.toPlainTime().toString({ smallestUnit: 'minute' }) };
}

/**
 * The instant a wall-clock time names in a zone. When clocks jump forward and
 * the time does not exist, it lands the same distance after the jump. When
 * clocks fall back and the time happens twice, the first one is used.
 */
export function toInstant(date: ISODate, time: ISOTime, zone: string): number {
  return plain(date)
    .toPlainDateTime(Temporal.PlainTime.from(time))
    .toZonedDateTime(zone, { disambiguation: 'compatible' }).epochMilliseconds;
}

/** Add calendar units. Month ends clamp: January 31 plus one month is the last day of February. */
export function addUnits(date: ISODate, n: number, unit: Unit): ISODate {
  return plain(date).add({ [`${unit}s`]: n }).toString();
}
/** The same, or null past the last date there is. */
export function addWithin(date: ISODate, n: number, unit: Unit): ISODate | null {
  const to = plain(date).add({ [`${unit}s`]: n });
  return to.year > 9999 ? null : to.toString();
}
export const addDays = (date: ISODate, n: number) => addUnits(date, n, 'day');

export const daysBetween = (a: ISODate, b: ISODate) => plain(a).until(plain(b)).days;

/** Monday is 1, Sunday is 7. */
export const weekdayOf = (d: ISODate) => plain(d).dayOfWeek;
export const dayOf = (d: ISODate) => plain(d).day;
export const monthOf = (d: ISODate) => plain(d).month;
export const daysInMonthOf = (d: ISODate) => plain(d).daysInMonth;

const utc = (d: ISODate) => new Date(`${d}T00:00:00Z`);
const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...o });
const LONG = fmt({ weekday: 'long', month: 'long', day: 'numeric' });
const SHORT = fmt({ weekday: 'short', month: 'short', day: 'numeric' });
const YEAR = fmt({ weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const LONG_YEAR = fmt({ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const DAY = fmt({ weekday: 'long' });

/** With the year when it is not this one. */
export const formatLong = (d: ISODate, today: ISODate) => (d.slice(0, 4) === today.slice(0, 4) ? LONG : LONG_YEAR).format(utc(d));
export const formatWithYear = (d: ISODate) => YEAR.format(utc(d));
export const formatShort = (d: ISODate, today?: ISODate) =>
  today && d.slice(0, 4) !== today.slice(0, 4) ? YEAR.format(utc(d)) : SHORT.format(utc(d));

export function formatTime(t: ISOTime): string {
  const [h, m] = t.split(':').map(Number) as [number, number];
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

export function relativeDay(d: ISODate, today: ISODate): string {
  const n = daysBetween(today, d);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  if (n > 1 && n < 7) return DAY.format(utc(d));
  return formatShort(d, today);
}
