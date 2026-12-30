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
}

const WD = '(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)s?';
const LIST = `${WD}(?:(?:\\s*,\\s*and\\s+|\\s*,\\s*|\\s+and\\s+|\\s*&\\s*)${WD})*`;
const ORD = '(?:first|1st|second|2nd|third|3rd|fourth|4th|last)';
const EVERY_UNIT = '(?:every|each)\\s+(?:(\\d{1,3}|other)\\s+)?(day|week|month|year)s?|(daily|weekly|monthly|quarterly|yearly|annually)';
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MON = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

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
  let text = ` ${input.trim()} `;
  const out: QuickAddResult = { title: '', dueDate: null, dueTime: null, recurrence: null, tags: [], priority: 0, understood: false };

  /** Match a phrase standing on its own and cut it from the title. */
  const take = (pattern: string): RegExpMatchArray | null => {
    const m = text.match(new RegExp(`(?<=[\\s,])(?:${pattern})(?=[\\s,.;!?])`, 'i'));
    if (!m) return null;
    text = `${text.slice(0, m.index)} ${text.slice(m.index! + m[0].length)}`;
    out.understood = true;
    return m;
  };

  for (let m = take('#([A-Za-z\\d][A-Za-z\\d_-]*)'); m; m = take('#([A-Za-z\\d][A-Za-z\\d_-]*)')) out.tags.push(m[1]!.toLowerCase());
  const pri = take('!(high|medium|low)');
  if (pri) out.priority = ({ high: 3, medium: 2, low: 1 } as const)[pri[1]!.toLowerCase() as 'high'];

  const base = { shortMonth: 'last-day', start: today, end: { type: 'never' } } as const;
  const calendar = (freq: Unit, interval = 1, extra: object = {}): RecurrenceRule => ({ kind: 'calendar', freq, interval, ...base, ...extra });
  let m: RegExpMatchArray | null;

  if ((m = take('(?:every\\s+)?(\\d{1,3})\\s+(day|week|month|year)s?\\s+after\\s+(?:completion|completing|(?:it\'?s|it is|the last (?:one|time) is|the previous (?:one|task) is)\\s+(?:done|finished|completed?))'))) {
    out.recurrence = { kind: 'after-completion', interval: Number(m[1]), unit: m[2]!.toLowerCase() as Unit, start: today, end: { type: 'never' } };
  } else if ((m = take(`(?:on\\s+)?the\\s+(${ORD})\\s+(${WD}|weekday|day)\\s+of\\s+(?:every|each)\\s+(month|quarter)`))) {
    out.recurrence = calendar('month', m[3]!.toLowerCase() === 'quarter' ? 3 : 1, { month: dayPattern(m[1]!, m[2]!) });
  } else if ((m = take(`every\\s+(${ORD})\\s+(${WD}|weekday)(?:\\s+of\\s+the\\s+(month|quarter))?(?:\\s*,?\\s*(quarterly|monthly))?`))) {
    const quarterly = m[3]?.toLowerCase() === 'quarter' || m[4]?.toLowerCase() === 'quarterly';
    out.recurrence = calendar('month', quarterly ? 3 : 1, { month: dayPattern(m[1]!, m[2]!) });
  } else if ((m = take(`(?:${EVERY_UNIT})\\s+on\\s+the\\s+(${ORD})\\s+(${WD}|weekday|day)`))) {
    const { unit, n } = unitOf(m);
    if (unit === 'month') out.recurrence = calendar('month', n, { month: dayPattern(m[4]!, m[5]!) });
  } else if ((m = take(`(?:${EVERY_UNIT})\\s+on\\s+the\\s+(\\d{1,2})(?:st|nd|rd|th)`))) {
    const { unit, n } = unitOf(m);
    const day = Number(m[4]);
    if (unit === 'month' && day >= 1 && day <= 31) out.recurrence = calendar('month', n, { month: { mode: 'dates', days: [day] } });
  } else if ((m = take(`(?:${EVERY_UNIT})\\s+on\\s+(${LIST})`))) {
    const { unit, n } = unitOf(m);
    if (unit === 'week') out.recurrence = calendar('week', n, { weekdays: toWeekdays(m[4]!) });
  } else if (take('(?:every|each)\\s+(?:weekday|workday)')) {
    out.recurrence = calendar('week', 1, { weekdays: WEEKDAYS.slice(0, 5) });
  } else if ((m = take(`every\\s+other\\s+(${WD})`))) {
    out.recurrence = calendar('week', 2, { weekdays: toWeekdays(m[1]!) });
  } else if ((m = take(`(?:every|each)\\s+(${LIST})`))) {
    out.recurrence = calendar('week', 1, { weekdays: toWeekdays(m[1]!) });
  } else if ((m = take(EVERY_UNIT))) {
    const { unit, n } = unitOf(m);
    out.recurrence = calendar(unit, n);
  }
  // A phrase that parsed into something impossible is left as typed.
  if (m && !out.recurrence) return { ...parseQuickAdd('', today), title: input.trim() };

  if ((m = take('(?:at\\s+)?(\\d{1,2})(?::([0-5]\\d))?\\s?(am|pm)')) && Number(m[1]) >= 1 && Number(m[1]) <= 12) {
    const h = (Number(m[1]) % 12) + (m[3]!.toLowerCase() === 'pm' ? 12 : 0);
    out.dueTime = `${String(h).padStart(2, '0')}:${m[2] ?? '00'}`;
  } else if ((m = take('at\\s+([01]?\\d|2[0-3]):([0-5]\\d)'))) {
    out.dueTime = `${m[1]!.padStart(2, '0')}:${m[2]}`;
  } else if (take('at\\s+noon')) out.dueTime = '12:00';

  let date: ISODate | null = null;
  if (take('(?:by\\s+|due\\s+)?today')) date = today;
  else if (take('(?:by\\s+|due\\s+)?tomorrow')) date = addDays(today, 1);
  else if ((m = take('in\\s+(\\d{1,3})\\s+(day|week|month)s?'))) date = addUnits(today, Number(m[1]), m[2]!.toLowerCase() as Unit);
  else if ((m = take(`(?:on\\s+|by\\s+|due\\s+)(${MON})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?`))) {
    const at = (y: number) => `${y}-${String(MONTHS.indexOf(m![1]!.slice(0, 3).toLowerCase()) + 1).padStart(2, '0')}-${m![2]!.padStart(2, '0')}`;
    const year = Number(today.slice(0, 4));
    const guess = m[3] ? at(Number(m[3])) : at(year) >= today ? at(year) : at(year + 1);
    if (!isDate(guess)) return { ...parseQuickAdd('', today), title: input.trim() };
    date = guess;
  } else if ((m = take(`(?:on|by|due|next|this)\\s+(${WD})`))) {
    const want = WEEKDAYS.indexOf(toWeekday(m[1]!)) + 1;
    date = addDays(today, ((want - weekdayOf(today) + 6) % 7) + 1);
  }

  if (out.recurrence) {
    if (date) out.recurrence.start = date;
    out.dueDate = firstDate(out.recurrence);
  } else {
    out.dueDate = date ?? (out.dueTime ? today : null);
  }
  out.title = text.replace(/\s+/g, ' ').replace(/\s+([,.;!?])/g, '$1').replace(/^[\s,;]+|[\s,;]+$/g, '');
  return out;
}

function unitOf(m: RegExpMatchArray): { unit: Unit; n: number } {
  const word = m[3]?.toLowerCase();
  if (word) {
    return word === 'quarterly' ? { unit: 'month', n: 3 } : { unit: ({ daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year', annually: 'year' } as Record<string, Unit>)[word]!, n: 1 };
  }
  return { unit: m[2]!.toLowerCase() as Unit, n: m[1] === undefined ? 1 : /other/i.test(m[1]) ? 2 : Math.max(1, Number(m[1])) };
}
