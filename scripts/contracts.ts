import { readFileSync } from 'node:fs';
import { OPTIONS } from '../src/domain/appearance.ts';
import { ITEMS, SLOTS } from '../src/domain/catalog.ts';
import { addDays, addUnits, localParts, toInstant, type ISODate } from '../src/domain/dates.ts';
import { DomainError, STATUS } from '../src/domain/errors.ts';
import { refusal, type TaskAction } from '../src/domain/permissions.ts';
import { calendarDates, dateAfter, firstDate, sameRule, toRRules, validateRule, WEEKDAYS, type CalendarRule, type RecurrenceEnd, type RecurrenceRule } from '../src/domain/recurrence.ts';
import { levelFor, REWARDS } from '../src/domain/rewards.ts';
import { copyOccurrence, firstOccurrence, nextOccurrence, openingDate, reminderTime, settlingDay } from '../src/domain/schedule.ts';
import { LIST_COLORS, LIST_ICONS, type ReminderSpec, type Role, type Task, type TaskDraft, type TaskOccurrence, type User } from '../src/domain/types.ts';
import { DEFAULT_SETTINGS } from '../src/data/seed.ts';
import { checkDraft, DRAFT, emptyDraft } from '../src/services/tasks.ts';

/*
 * Writes contracts/: the facts and worked examples the server shares with the
 * app. The app's own code is the source. `npm run contracts` rewrites them, and
 * the ordinary tests fail when one is out of date.
 */

/** Every answer `refusal` can give, so the server looks answers up and cannot disagree. */
function permissions() {
  const rows = [];
  for (const action of ['finish', 'claim', 'release', 'edit', 'reopen'] as const satisfies readonly TaskAction[]) {
    for (const role of ['member', 'admin', 'owner'] as const satisfies readonly Role[]) for (const holder of ['nobody', 'me', 'other'] as const) for (const created of [true, false]) for (const settled of [true, false]) {
      const who = { nobody: null, me: 'me', other: 'other' }[holder];
      rows.push({ action, role, holder, created, settled, refusal: refusal(action, { me: 'me', role, assigneeId: who, createdBy: created ? 'me' : 'other', settledBy: settled ? 'me' : 'other' }) });
    }
  }
  return rows;
}

const titles = () => {
  const out: { level: number; title: string }[] = [];
  for (let level = 1; level <= 100; level++) {
    const { title } = levelFor(25 * level * (level - 1));
    if (out.at(-1)?.title !== title) out.push({ level, title });
  }
  return out;
};

/** A repeatable random source, so the file only changes when the rules do. */
function dice(seed: number) {
  const roll = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
  return { roll, pick: <T>(list: readonly T[]): T => list[roll(list.length)]! };
}
type Dice = ReturnType<typeof dice>;

/**
 * Two zones a day apart, half-hour and 45-minute offsets, a half-hour clock
 * change, and both hemispheres. None changed its rules lately, because each
 * browser and each Node brings its own copy of them and some copies are old.
 */
const ZONES = ['America/Chicago', 'Europe/Paris', 'Europe/Dublin', 'Australia/Lord_Howe', 'Pacific/Auckland', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Kathmandu', 'America/St_Johns', 'America/Santiago', 'UTC'];

const cal = (r: Partial<CalendarRule> & Pick<CalendarRule, 'freq' | 'start'>): CalendarRule => ({ kind: 'calendar', interval: 1, shortMonth: 'last-day', end: { type: 'never' }, ...r });

/** The schedules people ask for by name, and the ones that have gone wrong elsewhere. */
const NAMED: CalendarRule[] = [
  cal({ freq: 'week', start: '2027-01-05', weekdays: ['MO', 'WE', 'FR'] }),
  cal({ freq: 'week', start: '2027-01-05' }),
  cal({ freq: 'week', start: '2027-01-06', interval: 2, weekdays: ['SU', 'MO'] }),
  cal({ freq: 'week', start: '2027-01-04', weekdays: ['MO'], end: { type: 'until', date: '2027-01-18' } }),
  cal({ freq: 'month', interval: 3, start: '2027-01-01', month: { mode: 'ordinal', ordinal: 1, day: 'SA' } }),
  cal({ freq: 'month', interval: 3, start: '2027-01-01', month: { mode: 'ordinal', ordinal: 3, day: 'TU' } }),
  cal({ freq: 'month', start: '2027-01-01', month: { mode: 'ordinal', ordinal: -1, day: 'weekday' } }),
  cal({ freq: 'month', start: '2027-01-01', month: { mode: 'ordinal', ordinal: 2, day: 'weekend' } }),
  cal({ freq: 'month', start: '2027-01-31', month: { mode: 'dates', days: [31] } }),
  cal({ freq: 'month', start: '2028-01-30', month: { mode: 'dates', days: [30] } }),
  cal({ freq: 'month', start: '2027-01-31', shortMonth: 'skip', month: { mode: 'dates', days: [31] } }),
  cal({ freq: 'month', start: '2027-02-01', month: { mode: 'dates', days: [15, 30, 31] } }),
  cal({ freq: 'month', start: '2028-02-01', month: { mode: 'dates', days: [-1] } }),
  cal({ freq: 'month', start: '2027-01-31' }),
  cal({ freq: 'year', start: '2028-02-29' }),
  cal({ freq: 'year', start: '2028-02-29', shortMonth: 'skip' }),
  cal({ freq: 'year', start: '2027-11-01', month: { mode: 'ordinal', ordinal: 4, day: 'TH' } }),
  cal({ freq: 'day', interval: 2, start: '2027-01-01', end: { type: 'count', count: 3 } }),
  cal({ freq: 'day', start: '2027-03-12' }),
  cal({ freq: 'day', start: '1990-01-01' }),
  cal({ freq: 'day', start: '9999-12-29' }),
  cal({ freq: 'year', interval: 999, start: '2027-01-01' }),
];

function anyRule({ roll, pick }: Dice): CalendarRule {
  const freq = pick(['day', 'week', 'month', 'year'] as const), start = addDays('2024-01-31', roll(1500));
  const end: RecurrenceEnd = pick([{ type: 'never' }, { type: 'never' }, { type: 'count', count: 1 + roll(40) }, { type: 'until', date: addDays(start, roll(1200)) }]);
  const days = [...new Set([1 + roll(31), pick([28, 29, 30, 31, -1, 5])])].slice(0, 1 + roll(2));
  const chosen = WEEKDAYS.filter(() => roll(3) === 0);
  return cal({
    freq, start, end, interval: pick([1, 1, 2, 3, 5, 13]), shortMonth: pick(['last-day', 'skip'] as const),
    ...(freq === 'week' && roll(4) ? { weekdays: chosen.length ? chosen : [pick(WEEKDAYS)] } : {}),
    ...((freq === 'month' || freq === 'year') && roll(5) ? { month: roll(2) ? { mode: 'dates' as const, days } : { mode: 'ordinal' as const, ordinal: pick([1, 2, 3, 4, -1] as const), day: pick([...WEEKDAYS, 'weekday', 'weekend'] as const) } } : {}),
  });
}

const problemOf = (work: () => unknown): string | null => { try { work(); return null; } catch (e) { if (e instanceof DomainError) return e.message; throw e; } };

function schedule() {
  const d = dice(20270105), { roll, pick } = d;
  const valid = () => { for (;;) { const r = anyRule(d); if (!validateRule(r)) return r; } };
  const dates = [...NAMED, ...Array.from({ length: 2000 }, valid)].map((rule, i) => {
    const from = i < NAMED.length || roll(3) === 0 ? rule.start : addDays(rule.start, roll(2500) - 20), limit = 1 + roll(8);
    const through = roll(4) ? null : addDays(from, roll(400));
    return { rule, rrules: toRRules(rule), limit, from, through, dates: calendarDates(rule, limit, from, through ?? undefined) };
  });
  // An end count covers all of a month's days together, however many lines they expand from.
  for (const [days, count] of [[[15, 31], 3], [[31, 30, 29], 4], [[1, -1], 5]] as const) {
    const rule = cal({ freq: 'month', start: '2027-01-01', month: { mode: 'dates', days: [...days] }, end: { type: 'count', count } });
    dates.push({ rule, rrules: toRRules(rule), limit: 10, from: rule.start, through: null, dates: calendarDates(rule, 10) });
  }

  /** One task lived through: finished late, early, or skipped, then given a new schedule. */
  const lives = Array.from({ length: 600 }, () => {
    const any = (): RecurrenceRule => {
      if (roll(4)) return valid();
      const start = addDays('2024-01-31', roll(1500));
      return { kind: 'after-completion', interval: pick([1, 2, 3, 14]), unit: pick(['day', 'week', 'month', 'year'] as const), start, end: pick<RecurrenceEnd>([{ type: 'never' }, { type: 'count', count: 1 + roll(6) }, { type: 'until', date: addDays(start, roll(500)) }]) };
    };
    const rule = any(), zone = pick(ZONES), task = { ...emptyDraft(zone), id: 't', workspaceId: 's', recurrence: rule, revision: 1 } as Task;
    const settled: TaskOccurrence[] = [], steps = [];
    let occ: TaskOccurrence | null = firstOccurrence(task);
    const first = { id: occ.id, date: occ.scheduledDate };
    for (let i = 0; occ && i < 6; i++) {
      const on = addDays(occ.scheduledDate!, pick([0, 0, 0, -2, 1, 3, 9, 40])), how = pick(['done', 'done', 'skipped'] as const);
      settled.push({ ...occ, status: how, settledAt: toInstant(on, pick(['00:10', '12:00', '23:50']), zone) });
      const next: TaskOccurrence | null = nextOccurrence(task, occ, on, how);
      steps.push({ on, how, settledAt: settled.at(-1)!.settledAt, next: next && { id: next.id, date: next.scheduledDate, position: next.position } });
      occ = next;
    }
    const later = { ...task, revision: 2, recurrence: any() }, last = localParts(settled.at(-1)!.settledAt!, zone).date;
    const today = addDays(last, pick([0, 0, 1, 5, 60])), opens = openingDate(later.recurrence, settled, today, zone);
    const taken = new Set(settled.map((o) => o.scheduledDate));
    const after = opens && nextOccurrence(later, { ...settled[0]!, scheduledDate: opens, position: 1 }, addDays(opens, -9), 'done', taken);
    return { rule, zone, first, steps, change: { rule: later.recurrence, today, opens, after: after && { id: after.id, date: after.scheduledDate }, copyOpens: copyOccurrence(later, today).scheduledDate } };
  });

  const edges: ISODate[] = ['2027-01-31', '2028-02-29', '2027-02-28', '2027-12-31', '2028-01-30', '2100-02-28'];
  const adds = Array.from({ length: 300 }, () => { const date = roll(2) ? pick(edges) : addDays('2024-01-01', roll(3000)), n = roll(60) - 20, unit = pick(['day', 'week', 'month', 'year'] as const); return { date, n, unit, to: addUnits(date, n, unit) }; });
  const same = Array.from({ length: 200 }, () => {
    const a = valid(), b = pick<RecurrenceRule>([{ ...a, shortMonth: a.shortMonth === 'skip' ? 'last-day' : 'skip' }, { ...a, interval: a.interval + 1 }, { ...a, weekdays: [...(a.weekdays ?? ['MO'])].reverse() }, { ...a, end: { type: 'never' } }, a]);
    return { a, b, same: sameRule(a, b) };
  });

  const refused = ([
    cal({ freq: 'day', start: '2027-02-30' }), cal({ freq: 'day', start: '0000-01-01' }), cal({ freq: 'day', start: '27-1-1' }),
    ...[0, -1, 1000, 999].map((interval) => cal({ freq: 'day', start: '2027-01-01', interval })),
    ...[0, 1, 999, 1000].map((count) => cal({ freq: 'day', start: '2027-01-01', end: { type: 'count', count } })),
    ...['2026-12-31', '2027-01-01', 'soon'].map((date) => cal({ freq: 'day', start: '2027-01-01', end: { type: 'until', date } })),
    cal({ freq: 'week', start: '2027-01-01', weekdays: [] }),
    ...[[], [0], [32], [-2], [-1], [31]].map((days) => cal({ freq: 'month', start: '2027-01-01', month: { mode: 'dates', days } })),
    cal({ freq: 'month', start: '2027-01-20', month: { mode: 'dates', days: [5] }, end: { type: 'until', date: '2027-01-31' } }),
    cal({ freq: 'year', start: '2027-02-01', shortMonth: 'skip', month: { mode: 'dates', days: [30] } }),
    { kind: 'after-completion', interval: 0, unit: 'day', start: '2027-01-01', end: { type: 'never' } },
    { kind: 'after-completion', interval: 1, unit: 'day', start: '2027-01-01', end: { type: 'until', date: '2026-01-01' } },
    { kind: 'after-completion', interval: 1, unit: 'day', start: '2027-01-01', end: { type: 'never' } },
  ] satisfies RecurrenceRule[]).map((rule) => ({ rule, problem: validateRule(rule) }));

  const lastDay = [cal({ freq: 'day', start: '9999-12-30' }), cal({ freq: 'year', interval: 999, start: '9500-01-01' }),
    cal({ freq: 'week', start: '9999-12-28', weekdays: ['SU'] }), cal({ freq: 'week', start: '9999-12-28', weekdays: ['FR'] }), cal({ freq: 'month', start: '9999-12-20', month: { mode: 'dates', days: [15] } }), cal({ freq: 'month', start: '9999-12-01', month: { mode: 'ordinal', ordinal: -1, day: 'weekday' } }),
  ].map((rule) => ({ rule, problem: validateRule(rule), first: firstDate(rule), after: dateAfter(rule, '9999-12-31') }));
  return { dates, lives, adds, same, refused, lastDay };
}

function clock() {
  const d = dice(20270314), { roll, pick } = d;
  // Every half hour across the nights clocks change, and the day Samoa skipped.
  const nights: [string, ISODate][] = [
    ['America/Chicago', '2027-03-14'], ['America/Chicago', '2027-11-07'], ['Europe/Paris', '2027-03-28'], ['Europe/Paris', '2027-10-31'], ['Europe/Dublin', '2027-03-28'], ['Europe/Dublin', '2027-10-31'],
    ['Australia/Lord_Howe', '2027-04-04'], ['Australia/Lord_Howe', '2027-10-03'], ['America/St_Johns', '2027-03-14'], ['America/Santiago', '2027-04-03'], ['America/Santiago', '2027-09-05'], ['Pacific/Auckland', '2027-04-04'], ['Pacific/Apia', '2011-12-30'],
  ];
  const instants = [
    ...nights.flatMap(([zone, date]) => ['00:00', '00:30', '01:00', '01:30', '01:45', '02:00', '02:15', '02:30', '03:00', '03:30', '23:30'].map((time) => ({ date, time, zone }))),
    ...Array.from({ length: 200 }, () => ({ date: addDays('2024-01-01', roll(4000)), time: `${String(roll(24)).padStart(2, '0')}:${pick(['00', '07', '30', '59'])}`, zone: pick(ZONES) })),
  ].map((x) => { const ms = toInstant(x.date, x.time, x.zone); return { ...x, ms, back: localParts(ms, x.zone) }; });

  const reminders = Array.from({ length: 400 }, () => {
    const spec: ReminderSpec = pick<() => ReminderSpec>([() => ({ type: 'at-due' }), () => ({ type: 'before', minutes: pick([1, 10, 60, 1440, 86400]) }), () => ({ type: 'exact', date: addDays('2027-03-10', roll(10)), time: pick(['02:30', '08:00']) })])();
    const x = { reminder: roll(12) ? spec : null, dueDate: roll(12) ? addDays(pick(['2027-03-10', '2027-11-03']), roll(10)) : null, dueTime: roll(2) ? pick(['00:15', '01:30', '02:30', '18:00']) : null, taskZone: pick(ZONES), zone: pick(ZONES), allDayTime: pick(['08:00', '02:30', '23:45']) };
    const at = reminderTime({ reminder: x.reminder, timezone: x.taskZone } as Task, { dueDate: x.dueDate, dueTime: x.dueDate && x.dueTime } as TaskOccurrence, { timezone: x.zone, settings: { allDayReminderTime: x.allDayTime } } as User);
    return { ...x, at };
  });
  const settling = Array.from({ length: 150 }, () => {
    const x = { repeats: pick(['calendar', 'after-completion', null]), dueTime: roll(2) ? '09:00' : null, taskZone: pick(ZONES), zone: pick(ZONES), now: Date.UTC(2027, roll(12), 1 + roll(28), roll(24), roll(60)) };
    return { ...x, day: settlingDay({ recurrence: x.repeats && { kind: x.repeats }, dueTime: x.dueTime, timezone: x.taskZone } as Task, { timezone: x.zone }, x.now) };
  });
  return { instants, reminders, settling };
}

function drafts() {
  const base = emptyDraft('America/Chicago'), rule = cal({ freq: 'week', start: '2027-01-05', weekdays: ['TU'] });
  const steps = (n: number, title = 'x') => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, title }));
  const list: Partial<TaskDraft>[] = [
    { title: 'Water the plants' }, { title: '' }, { title: '   \n ' }, { title: '  Two\t\n  words\u00a0here \ufeff' }, { title: '\u001cnot a space\u0085' },
    { title: 'x'.repeat(300) }, { title: 'x'.repeat(301) }, { title: '🌱'.repeat(150) }, { title: `${'🌱'.repeat(150)}x` }, { title: 'e\u0301te\u0301' },
    { title: 'n', notes: '  kept\n\n  inside  ' }, { title: 'n', notes: 'x'.repeat(10_000) }, { title: 'n', notes: 'x'.repeat(10_001) },
    { title: 's', subtasks: steps(200) }, { title: 's', subtasks: steps(201) }, { title: 's', subtasks: steps(201, ' ') }, { title: 's', subtasks: steps(1, 'x'.repeat(500)) }, { title: 's', subtasks: steps(1, 'x'.repeat(501)) }, { title: 's', subtasks: [...steps(1, ' a  b '), ...steps(1, '')] },
    { title: 't', tags: ['#Home', 'home', ' Yard  Work ', '', '#', '##x', 'ÉTÉ', 'İ'] }, { title: 't', tags: Array.from({ length: 12 }, (_, i) => `t${i}`) }, { title: 't', tags: Array.from({ length: 13 }, (_, i) => `t${i}`) }, { title: 't', tags: ['x'.repeat(60)] }, { title: 't', tags: ['x'.repeat(61)] },
    { title: 'z', timezone: 'Mars/Olympus' }, { title: 'z', timezone: '' }, { title: 'z', timezone: 'Asia/Calcutta' }, { title: 'z', timezone: 'UTC' },
    { title: 'd', dueDate: '2027-02-29' }, { title: 'd', dueDate: '2028-02-29' }, { title: 'd', dueDate: '2027-1-5' }, { title: 'd', dueDate: '0027-01-05' }, { title: 'd', dueDate: '0100-01-01' }, { title: 'd', recurrence: { ...rule, start: '0027-01-05' } }, { title: 'd', dueDate: '' }, { title: 'd', dueDate: '2027-01-05', dueTime: '24:00' }, { title: 'd', dueDate: '2027-01-05', dueTime: '09:30' }, { title: 'd', dueTime: '09:30' }, { title: 'd', dueDate: '2027-01-05', dueTime: '9:30' },
    { title: 'p', priority: 4 as 3 }, { title: 'p', priority: -1 as 0 }, { title: 'p', effort: 'huge' as 'large' },
    { title: 'r', recurrence: rule }, { title: 'r', recurrence: rule, dueDate: '2030-01-01', dueTime: '08:00' }, { title: 'r', recurrence: { ...rule, interval: 0 } },
    { title: 'm', reminder: { type: 'at-due' } }, { title: 'm', dueDate: '2027-01-05', reminder: { type: 'at-due' } }, { title: 'm', reminder: { type: 'exact', date: '2027-01-05', time: '08:00' } }, { title: 'm', reminder: { type: 'exact', date: '2027-13-05', time: '08:00' } }, { title: 'm', reminder: { type: 'exact', date: '2027-01-05', time: '8' } }, { title: 'm', recurrence: rule, reminder: { type: 'exact', date: '2027-01-05', time: '08:00' } }, { title: 'm', recurrence: rule, reminder: { type: 'before', minutes: 30 } },
    ...[0, 1, 86_400, 86_401].map((minutes) => ({ title: 'm', dueDate: '2027-01-05', reminder: { type: 'before' as const, minutes } })),
    { title: '', timezone: 'Mars/Olympus' },
  ];
  return list.map((change) => {
    const draft = { ...base, ...change }, problem = problemOf(() => checkDraft(draft));
    return { draft, problem, saved: problem ? null : checkDraft(draft) };
  });
}

/** One entry per line, so a change to one rule reads as a change to one line. */
const lines = (value: Record<string, unknown> | unknown[], indent = ''): string => {
  const inner = `${indent}  `;
  if (Array.isArray(value)) return value.length ? `[\n${value.map((v) => inner + JSON.stringify(v)).join(',\n')}\n${indent}]` : '[]';
  return `{\n${Object.entries(value).map(([k, v]) => `${inner}${JSON.stringify(k)}: ${Array.isArray(v) ? lines(v, inner) : JSON.stringify(v)}`).join(',\n')}\n${indent}}`;
};

interface Schema { $ref?: string; type?: string; enum?: unknown[]; const?: unknown; anyOf?: Schema[]; oneOf?: Schema[]; items?: Schema; properties?: Record<string, Schema>; required?: string[]; additionalProperties?: Schema | boolean; description?: string }

/** The shapes the server's API speaks, written out as TypeScript. `contract` on the server makes the file they come from. */
function wire(): string {
  const { components } = JSON.parse(readFileSync(new URL('../contracts/openapi.json', import.meta.url), 'utf8')) as { components: { schemas: Record<string, Schema> } };
  const say = (s: Schema): string => {
    if (s.$ref) return s.$ref.split('/').at(-1)!;
    if (s.const !== undefined) return JSON.stringify(s.const);
    if (s.enum) return s.enum.map((v) => JSON.stringify(v)).join(' | ');
    const any = s.anyOf ?? s.oneOf;
    if (any) return [...new Set(any.map(say))].join(' | ');
    if (s.type === 'array') { const of = s.items ? say(s.items) : 'unknown'; return of.includes('|') ? `(${of})[]` : `${of}[]`; }
    if (s.type === 'object') return typeof s.additionalProperties === 'object' ? `{ [key: string]: ${say(s.additionalProperties)} }` : '{ [key: string]: unknown }';
    return ({ string: 'string', integer: 'number', number: 'number', boolean: 'boolean', null: 'null' } as Record<string, string>)[s.type ?? ''] ?? 'unknown';
  };
  const shapes = Object.entries(components.schemas).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, s]) => s.properties
    ? `export interface ${name} {\n${Object.entries(s.properties).map(([k, v]) => `${v.description ? `  /** ${v.description} */\n` : ''}  ${k}${s.required?.includes(k) ? '' : '?'}: ${say(v)};`).join('\n')}\n}`
    : `export type ${name} = ${say(s)};`);
  return `// Made by \`npm run contracts\` from contracts/openapi.json. Do not edit.\n\n${shapes.join('\n\n')}\n`;
}

const files = (): Record<string, string> => Object.fromEntries(Object.entries({
  'rules.json': { errors: STATUS, limits: DRAFT, settings: DEFAULT_SETTINGS, rewards: REWARDS, levelStep: 50, titles: titles(), listColors: LIST_COLORS, listIcons: LIST_ICONS, appearance: Object.fromEntries(Object.entries(OPTIONS).map(([part, ids]) => [part, [...ids]])), permissions: permissions() },
  'catalog.json': { slots: SLOTS, items: ITEMS.map(({ id, category, slot, alsoUses, price, minLevel, name, coats, upcoming }) => ({ id, name, category, slot, alsoUses: alsoUses ?? null, price, minLevel, coats: coats?.map((c) => c.id) ?? [], upcoming: !!upcoming })) },
  'cases/schedule.json': schedule(),
  'cases/clock.json': clock(),
  'cases/drafts.json': { drafts: drafts() },
}).map(([name, value]) => [name, `${lines(value)}\n`]));

export const contracts = (): Record<string, string> => ({ ...files(), '../src/remote/wire.ts': wire() });
