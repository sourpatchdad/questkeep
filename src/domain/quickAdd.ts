import { addDays, addUnits, isDate, weekdayOf, type ISODate, type ISOTime, type Unit } from './dates.ts';
import { firstDate, WEEKDAYS, type MonthPattern, type Ordinal, type RecurrenceRule, type Weekday } from './recurrence.ts';
import type { Priority } from './types.ts';

export interface QuickAddResult {
  title: string;
  dueDate: ISODate | null;
  dueTime: ISOTime | null;
  recurrence: RecurrenceRule | null;
  tags: string[];
  priority: Priority;
  /** True when any words were read as details, so the form can show a preview. */
  understood: boolean;
  /** Phrases that look like a date, time, or repeat but cannot be one. They stay in the title, and the form says why. */
  problems: { phrase: string; why: string }[];
}

const WD = '(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)s?';
const LIST = `${WD}(?:(?:\\s*,\\s*and\\s+|\\s*,\\s*|\\s+and\\s+|\\s*&\\s*)${WD})*`;
const ORD = '(?:first|1st|second|2nd|third|3rd|fourth|4th|last)';
const EVERY_UNIT = '(?:every|each)\\s+(?:(\\d{1,3}|other)\\s+)?(day|week|month|year)s?|(daily|weekly|monthly|quarterly|yearly|annually)';
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MON = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

const WEEKDAY_FULL = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

const toWeekday = (w: string): Weekday => WEEKDAYS.find((d) => w.toUpperCase().startsWith(d))!;
const toWeekdays = (s: string): Weekday[] => {
  const found = (s.match(new RegExp(WD, 'gi')) ?? []).map(toWeekday);
  return WEEKDAYS.filter((d) => found.includes(d));
};
const toOrdinal = (s: string): Ordinal => ({ f: 1, '1': 1, s: 2, '2': 2, t: 3, '3': 3, '4': 4, l: -1 } as Record<string, Ordinal>)[s.toLowerCase() === 'fourth' ? '4' : s[0]!.toLowerCase()]!;
const dayPattern = (ord: string, day: string): MonthPattern => {
  const d = day.toLowerCase();
  if (d === 'day') return { mode: 'dates', days: [toOrdinal(ord)] };
  return { mode: 'ordinal', ordinal: toOrdinal(ord), day: d === 'weekday' ? 'weekday' : toWeekday(d) };
};

/**
 * Read a short list of exact phrases out of a typed line. Anything it does not
 * recognize stays in the title, and the form previews the result before saving.
 */
export function parseQuickAdd(input: string, today: ISODate): QuickAddResult {
  let text = ` ${input.trim().replace(/[\uE000-\uF8FF]/g, '')} `;
  const out: QuickAddResult = { title: '', dueDate: null, dueTime: null, recurrence: null, tags: [], priority: 0, understood: false, problems: [] };

  /**
   * Match a phrase standing on its own and cut it from the title, but only once
   * `wrong` finds nothing wrong with it. A phrase that fails is hidden behind a
   * marker, so no shorter pattern can use part of it, and goes back at the end.
   */
  const take = (pattern: string, wrong: (m: RegExpMatchArray) => string | null | false = () => null): RegExpMatchArray | null => {
    const m = text.match(new RegExp(`(?<=[\\s,])(?:${pattern})(?=[\\s,.;!?])`, 'i'));
    if (!m) return null;
    const why = wrong(m);
    if (why) {
      text = `${text.slice(0, m.index)}${String.fromCharCode(0xE000 + out.problems.length)}${text.slice(m.index! + m[0].length)}`;
      out.problems.push({ phrase: m[0].trim(), why });
      return null;
    }
    text = `${text.slice(0, m.index)} ${text.slice(m.index! + m[0].length)}`;
    out.understood = true;
    return m;
  };

  // A tag has a letter in it. "#42" is more likely a ticket or a house number.
  const TAG = '#([\\d_-]*[A-Za-z][A-Za-z\\d_-]*)';
  for (let m = take(TAG); m; m = take(TAG)) out.tags.push(m[1]!.toLowerCase());
  const pri = take('!(high|medium|low)');
  if (pri) out.priority = ({ high: 3, medium: 2, low: 1 } as const)[pri[1]!.toLowerCase() as 'high'];

  const base = { shortMonth: 'last-day', start: today, end: { type: 'never' } } as const;
  const calendar = (freq: Unit, interval = 1, extra: object = {}): RecurrenceRule => ({ kind: 'calendar', freq, interval, ...base, ...extra });
  const never = (at: number) => (m: RegExpMatchArray) => m[at] !== undefined && /^0+$/.test(m[at]) && 'A repeat needs to be at least 1 apart.';
  let m: RegExpMatchArray | null;

  if ((m = take('(?:every\\s+)?(\\d{1,3})\\s+(day|week|month|year)s?\\s+after\\s+(?:completion|completing|(?:it\'?s|it is|the last (?:one|time) is|the previous (?:one|task) is)\\s+(?:done|finished|completed?))', never(1)))) {
    out.recurrence = { kind: 'after-completion', interval: Number(m[1]), unit: m[2]!.toLowerCase() as Unit, start: today, end: { type: 'never' } };
  } else if ((m = take(`(?:on\\s+)?the\\s+(${ORD})\\s+(${WD}|weekday|day)\\s+of\\s+(?:every|each)\\s+(month|quarter)`))) {
    out.recurrence = calendar('month', m[3]!.toLowerCase() === 'quarter' ? 3 : 1, { month: dayPattern(m[1]!, m[2]!) });
  } else if ((m = take(`every\\s+(${ORD})\\s+(${WD}|weekday)(?:\\s+of\\s+the\\s+(month|quarter))?(?:\\s*,?\\s*(quarterly|monthly))?`))) {
    const quarterly = m[3]?.toLowerCase() === 'quarter' || m[4]?.toLowerCase() === 'quarterly';
    out.recurrence = calendar('month', quarterly ? 3 : 1, { month: dayPattern(m[1]!, m[2]!) });
  } else if ((m = take(`(?:${EVERY_UNIT})\\s+on\\s+the\\s+(${ORD})\\s+(${WD}|weekday|day)`, (x) => never(1)(x) || (unitOf(x).unit !== 'month' && 'Only months have a first or last one.')))) {
    const { unit, n } = unitOf(m);
    out.recurrence = calendar(unit, n, { month: dayPattern(m[4]!, m[5]!) });
  } else if ((m = take(`(?:${EVERY_UNIT})\\s+on\\s+the\\s+(\\d{1,2})(?:st|nd|rd|th)`, (x) => never(1)(x) || (unitOf(x).unit !== 'month' ? 'Only months have a day by number.' : (Number(x[4]) < 1 || Number(x[4]) > 31) && 'No month has that day.')))) {
    const { unit, n } = unitOf(m);
    out.recurrence = calendar(unit, n, { month: { mode: 'dates', days: [Number(m[4])] } });
  } else if ((m = take(`(?:${EVERY_UNIT})\\s+on\\s+(${LIST})`, (x) => never(1)(x) || (unitOf(x).unit !== 'week' && 'Weekdays go with weeks, like “every 2 weeks on Monday”.')))) {
    const { n } = unitOf(m);
    out.recurrence = calendar('week', n, { weekdays: toWeekdays(m[4]!) });
  } else if (take('(?:every|each)\\s+(?:weekday|workday)')) {
    out.recurrence = calendar('week', 1, { weekdays: WEEKDAYS.slice(0, 5) });
  } else if ((m = take(`every\\s+other\\s+(${WD})`))) {
    out.recurrence = calendar('week', 2, { weekdays: toWeekdays(m[1]!) });
  } else if ((m = take(`(?:every|each)\\s+(${LIST})`))) {
    out.recurrence = calendar('week', 1, { weekdays: toWeekdays(m[1]!) });
  } else if ((m = take(EVERY_UNIT, never(1)))) {
    const { unit, n } = unitOf(m);
    out.recurrence = calendar(unit, n);
  }

  const clock = 'That is not a time of day.';
  if ((m = take('(?:at\\s+)?(\\d{1,2})(?::(\\d{2}))?\\s?(am|pm)', (x) => (Number(x[1]) < 1 || Number(x[1]) > 12 || Number(x[2] ?? 0) > 59) && clock))) {
    const h = (Number(m[1]) % 12) + (m[3]!.toLowerCase() === 'pm' ? 12 : 0);
    out.dueTime = `${String(h).padStart(2, '0')}:${m[2] ?? '00'}`;
  } else if ((m = take('at\\s+(\\d{1,2}):(\\d{2})', (x) => (Number(x[1]) > 23 || Number(x[2]) > 59) && clock))) {
    out.dueTime = `${m[1]!.padStart(2, '0')}:${m[2]}`;
  } else if (take('at\\s+noon')) out.dueTime = '12:00';

  let date: ISODate | null = null;
  if (take('(?:by\\s+|due\\s+)?today')) date = today;
  else if (take('(?:by\\s+|due\\s+)?tomorrow')) date = addDays(today, 1);
  else if ((m = take('in\\s+(\\d{1,3})\\s+(day|week|month)s?', (x) => /^0+$/.test(x[1]!) && 'That is not a date ahead. Try “today”.'))) date = addUnits(today, Number(m[1]), m[2]!.toLowerCase() as Unit);
  else if ((m = take(`(?:on\\s+|by\\s+|due\\s+)(${MON})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?`, (x) => !namedDate(x, today) && 'That date does not exist.'))) date = namedDate(m, today);
  else if (take(`this\\s+${WEEKDAY_FULL[weekdayOf(today) - 1]}`)) date = today;
  else if ((m = take(`(?:on|by|due|next|this)\\s+(${WD})`))) {
    const want = WEEKDAYS.indexOf(toWeekday(m[1]!)) + 1;
    date = addDays(today, ((want - weekdayOf(today) + 6) % 7) + 1);
  }

  if (out.recurrence) {
    if (date) out.recurrence.start = date;
    out.dueDate = firstDate(out.recurrence);
  } else {
    out.dueDate = date ?? (out.dueTime ? today : null);
  }
  text = text.replace(/[\uE000-\uF8FF]/g, (c) => out.problems[c.charCodeAt(0) - 0xE000]!.phrase);
  out.title = text.replace(/\s+/g, ' ').replace(/\s+([,.;!?])/g, '$1').replace(/^[\s,;]+|[\s,;]+$/g, '');
  return out;
}

/** "April 15" is the next one to come. A year makes it exact. Null when the calendar has no such day. */
function namedDate(m: RegExpMatchArray, today: ISODate): ISODate | null {
  const at = (y: number) => `${y}-${String(MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase()) + 1).padStart(2, '0')}-${m[2]!.padStart(2, '0')}`;
  if (m[3]) return isDate(at(Number(m[3]))) ? at(Number(m[3])) : null;
  const year = Number(today.slice(0, 4));
  // February 29 may be up to eight years off.
  for (let y = year; y <= year + 8; y++) if (isDate(at(y)) && at(y) >= today) return at(y);
  return null;
}

function unitOf(m: RegExpMatchArray): { unit: Unit; n: number } {
  const word = m[3]?.toLowerCase();
  if (word) {
    return word === 'quarterly' ? { unit: 'month', n: 3 } : { unit: ({ daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year', annually: 'year' } as Record<string, Unit>)[word]!, n: 1 };
  }
  return { unit: m[2]!.toLowerCase() as Unit, n: m[1] === undefined ? 1 : /other/i.test(m[1]) ? 2 : Math.max(1, Number(m[1])) };
}
