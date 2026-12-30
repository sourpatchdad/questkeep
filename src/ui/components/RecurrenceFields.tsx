import { dayOf, daysInMonthOf, formatWithYear, monthOf, weekdayOf, type ISODate, type Unit } from '../../domain/dates.ts';
import { describeRule, ORDINAL_NAMES, previewDates, validateRule, WEEKDAY_NAMES, WEEKDAYS, type CalendarRule, type MonthPattern, type Ordinal, type RecurrenceRule, type Weekday } from '../../domain/recurrence.ts';
import { Choice, NumberBox } from './kit.tsx';

type Mode = 'none' | 'calendar' | 'after-completion';
const UNITS: readonly Unit[] = ['day', 'week', 'month', 'year'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const weekdayName = (d: ISODate): Weekday => WEEKDAYS[weekdayOf(d) - 1]!;

/** Which "nth weekday" a date is. The fifth one counts as last. */
function ordinalOf(d: ISODate): Extract<MonthPattern, { mode: 'ordinal' }> {
  const n = Math.ceil(dayOf(d) / 7);
  return { mode: 'ordinal', ordinal: (n > 4 || dayOf(d) + 7 > daysInMonthOf(d) && n === 4 ? -1 : n) as Ordinal, day: weekdayName(d) };
}

export function starterRule(mode: Exclude<Mode, 'none'>, start: ISODate): RecurrenceRule {
  return mode === 'calendar'
    ? { kind: 'calendar', freq: 'week', interval: 1, weekdays: [weekdayName(start)], shortMonth: 'last-day', start, end: { type: 'never' } }
    : { kind: 'after-completion', interval: 14, unit: 'day', start, end: { type: 'never' } };
}

export function RecurrenceFields({ value, today, base, first, restarts, stops, onChange }: {
  value: RecurrenceRule | null;
  today: ISODate;
  /** Date to begin from when repeating is first switched on. */
  base: ISODate;
  /** The date the series would have open once saved, or null when it has none left. */
  first: ISODate | null;
  /** True when saving would start a new schedule over an old one. */
  restarts: boolean;
  /** True when saving would turn a series with finished dates into a one-off. */
  stops: boolean;
  onChange: (r: RecurrenceRule | null) => void;
}) {
  const mode: Mode = value?.kind ?? 'none';
  const set = (patch: Partial<CalendarRule>) => onChange({ ...(value as CalendarRule), ...patch });
  const rule = value?.kind === 'calendar' ? value : null;
  const month = rule?.month ?? { mode: 'dates' as const, days: [rule ? dayOf(rule.start) : 1] };

  const setFreq = (freq: Unit) => {
    if (!rule) return;
    const next: CalendarRule = { ...rule, freq };
    if (freq === 'week') next.weekdays = rule.weekdays?.length ? rule.weekdays : [weekdayName(rule.start)];
    if (freq === 'month' || freq === 'year') next.month = rule.month ?? { mode: 'dates', days: [dayOf(rule.start)] };
    onChange(next);
  };
  const problem = value ? validateRule(value) : null;
  const dates = value && !problem && first ? previewDates(value, 5, first) : [];
  const clamps = rule && (rule.freq === 'month' || rule.freq === 'year') && month.mode === 'dates' && month.days.some((d) => d > 28);

  return (
    <div className="repeat">
      <Choice<Mode> label="Repeat" value={mode} options={[{ id: 'none', name: 'Never' }, { id: 'calendar', name: 'On a schedule' }, { id: 'after-completion', name: 'After I finish it' }]}
        onChange={(m) => onChange(m === 'none' ? null : starterRule(m, value?.start ?? base))} />

      {!value && stops && <p className="hint">This stops the series. Dates you already finished stay in your history as they were and can no longer be reopened.</p>}
      {value && (
        <div className="repeat-body">
          <div className="inline-fields">
            {rule ? <span>Every</span> : null}
            <NumberBox label="How many" value={value.interval} min={1} max={999} onChange={(interval) => onChange({ ...value, interval })} />
            <select aria-label="Unit" value={rule ? rule.freq : (value as { unit: Unit }).unit} onChange={(e) => (rule ? setFreq(e.target.value as Unit) : onChange({ ...value, unit: e.target.value as Unit } as RecurrenceRule))}>
              {UNITS.map((u) => <option key={u} value={u}>{value.interval === 1 ? u : `${u}s`}</option>)}
            </select>
            {!rule && <span>after I finish the last one</span>}
          </div>

          {rule?.freq === 'week' && (
            <fieldset className="days">
              <legend className="sr">On these days</legend>
              {WEEKDAYS.map((d) => (
                <label key={d}><input type="checkbox" aria-label={WEEKDAY_NAMES[d]} checked={rule.weekdays?.includes(d) ?? false} onChange={(e) => set({ weekdays: WEEKDAYS.filter((x) => (x === d ? e.target.checked : rule.weekdays?.includes(x))) })} /><span aria-hidden="true">{WEEKDAY_NAMES[d].slice(0, 2)}</span></label>
              ))}
            </fieldset>
          )}

          {rule && (rule.freq === 'month' || rule.freq === 'year') && (
            <>
              <Choice label="Which day" hideLabel value={month.mode} options={[{ id: 'dates', name: 'By date' }, { id: 'ordinal', name: 'By weekday' }]}
                onChange={(m) => set({ month: m === 'dates' ? { mode: 'dates', days: [dayOf(rule.start)] } : ordinalOf(rule.start) })} />
              {month.mode === 'ordinal' ? (
                <div className="inline-fields">
                  <span>On the</span>
                  <select aria-label="Which one" value={month.ordinal} onChange={(e) => set({ month: { ...month, ordinal: Number(e.target.value) as Ordinal } })}>
                    {([1, 2, 3, 4, -1] as const).map((o) => <option key={o} value={o}>{ORDINAL_NAMES[o]}</option>)}
                  </select>
                  <select aria-label="Weekday" value={month.day} onChange={(e) => set({ month: { ...month, day: e.target.value as Weekday } })}>
                    {WEEKDAYS.map((d) => <option key={d} value={d}>{WEEKDAY_NAMES[d]}</option>)}
                    <option value="weekday">weekday (Mon to Fri)</option>
                    <option value="weekend">weekend day</option>
                  </select>
                  {rule.freq === 'year' && <span>of {MONTH_NAMES[monthOf(rule.start) - 1]}</span>}
                </div>
              ) : rule.freq === 'month' ? (
                <fieldset className="month-days">
                  <legend className="sr">On these days of the month</legend>
                  {[...Array.from({ length: 31 }, (_, i) => i + 1), -1].map((d) => (
                    <label key={d} className={d === -1 ? 'last' : ''}><input type="checkbox" aria-label={d === -1 ? 'Last day of the month' : `Day ${d}`} checked={month.days.includes(d)} onChange={(e) => set({ month: { mode: 'dates', days: e.target.checked ? [...month.days, d].sort((a, b) => a - b) : month.days.filter((x) => x !== d) } })} /><span aria-hidden="true">{d === -1 ? 'Last day' : d}</span></label>
                  ))}
                </fieldset>
              ) : <p className="hint">On {MONTH_NAMES[monthOf(rule.start) - 1]} {dayOf(rule.start)}. Change the start date to move it.</p>}
              {clamps && (
                <Choice label="When a month is too short" value={rule.shortMonth} options={[{ id: 'last-day', name: 'Use its last day' }, { id: 'skip', name: 'Skip that month' }]} onChange={(shortMonth) => set({ shortMonth })} />
              )}
            </>
          )}

          <div className="inline-fields">
            <label className="with-label">Starts <input type="date" value={value.start} onChange={(e) => {
              const start = e.target.value;
              if (!start) return;
              const next = { ...value, start } as RecurrenceRule;
              if (next.kind === 'calendar' && next.freq === 'year' && next.month?.mode !== 'ordinal') next.month = { mode: 'dates', days: [dayOf(start)] };
              onChange(next);
            }} /></label>
            <label className="with-label">Ends
              <select value={value.end.type} onChange={(e) => onChange({ ...value, end: e.target.value === 'until' ? { type: 'until', date: value.start > today ? value.start : today } : e.target.value === 'count' ? { type: 'count', count: 10 } : { type: 'never' } })}>
                <option value="never">never</option><option value="until">on a date</option><option value="count">after a number</option>
              </select>
            </label>
            {value.end.type === 'until' && <input type="date" aria-label="End date" min={value.start} value={value.end.date} onChange={(e) => e.target.value && onChange({ ...value, end: { type: 'until', date: e.target.value } })} />}
            {value.end.type === 'count' && <><NumberBox label="Number of times" value={value.end.count} min={1} max={999} onChange={(count) => onChange({ ...value, end: { type: 'count', count } })} /><span>times</span></>}
          </div>

          <div className="preview" role="status">
            {problem ? <p className="problem">{problem}</p> : (
              <>
                <p><b>{describeRule(value)}</b></p>
                {dates.length ? <ol aria-label="Next dates">{dates.map((d) => <li key={d}>{formatWithYear(d)}</li>)}</ol> : <p>No dates are left on this schedule. Saving it closes the task and keeps its history.</p>}
                <p className="hint">{rule
                  ? 'These dates are fixed. Finishing one late does not move the rest, and missed dates never stack up.'
                  : 'Each new date is counted from the day you finish. These assume you finish on time.'}{value.end.type === 'count' && (rule ? ` The ${value.end.count} times include every date since the start, finished or not.` : ` The ${value.end.count} times are counted from this schedule, not earlier ones.`)}</p>
                {restarts && <p className="hint">This starts a new schedule. Dates you already finished stay in your history as they were and can no longer be reopened.</p>}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
