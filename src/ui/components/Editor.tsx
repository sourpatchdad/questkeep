import { useEffect, useMemo, useRef, useState } from 'react';
import { formatShort, formatTime, formatWithYear } from '../../domain/dates.ts';
import { DomainError } from '../../domain/errors.ts';
import { sameRule } from '../../domain/recurrence.ts';
import { holderOf, refusal } from '../../domain/permissions.ts';
import { REWARDS, type Effort } from '../../domain/rewards.ts';
import type { Priority, ReminderSpec, Task, TaskDraft } from '../../domain/types.ts';
import { assigneeOf, openingDate, settlingDay } from '../../domain/schedule.ts';
import { toRow } from '../../domain/views.ts';
import { changedSince } from '../../services/changedSince.ts';
import { DRAFT, emptyDraft, type Expected } from '../../services/tasks.ts';
import { clip, decided, useApp, type EditTarget, type KeptForm } from '../state.tsx';
import { Icon } from './Icon.tsx';
import { Choice, Dialog, Field, NumberBox } from './kit.tsx';
import { RecurrenceFields } from './RecurrenceFields.tsx';
import { useGameHere } from './Shell.tsx';

const REMINDERS: { id: string; name: string; spec: ReminderSpec | null }[] = [
  { id: 'none', name: 'None', spec: null }, { id: 'at-due', name: 'When it is due', spec: { type: 'at-due' } },
  ...([[10, '10 minutes before'], [30, '30 minutes before'], [60, '1 hour before'], [1440, '1 day before'], [2880, '2 days before'], [10080, '1 week before']] as const).map(([m, name]) => ({ id: String(m), name, spec: { type: 'before', minutes: m } as ReminderSpec })),
];
const UNITS = [{ id: 1, name: 'minutes' }, { id: 60, name: 'hours' }, { id: 1440, name: 'days' }] as const;
const LONGEST = 60 * 1440;

/** Any lead time, in the largest unit that fits it evenly. */
function CustomReminder({ minutes, onChange }: { minutes: number; onChange: (minutes: number) => void }) {
  const [unit, setUnit] = useState<number>(() => UNITS.findLast((u) => minutes % u.id === 0)!.id);
  const most = Math.floor(LONGEST / unit);
  return (
    <div className="inline-fields">
      <NumberBox label="How long before" value={Math.max(1, Math.round(minutes / unit))} min={1} max={Math.min(9999, most)} onChange={(n) => onChange(n * unit)} />
      <select aria-label="Unit of time before" value={unit} onChange={(e) => { const next = Number(e.target.value); const n = Math.min(Math.floor(LONGEST / next), Math.max(1, Math.round(minutes / unit))); setUnit(next); onChange(n * next); }}>{UNITS.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
      <span>before it is due</span>
    </div>
  );
}

const reminderId = (r: ReminderSpec | null) => (!r ? 'none' : r.type === 'at-due' ? 'at-due' : r.type === 'exact' ? 'exact' : REMINDERS.some((x) => x.id === String(r.minutes)) ? String(r.minutes) : 'custom');

const DATE_GONE = 'This date was finished or replaced since you opened it. What you typed is still here to copy.';

interface Start { series: TaskDraft; one: TaskDraft | null }
const isDirty = (start: Start, series: TaskDraft, one: TaskDraft | null, tags: { series: string; one: string }, step: string, target: EditTarget) =>
  JSON.stringify([series, one, tags]) !== JSON.stringify([start.series, start.one, { series: start.series.tags.join(', '), one: (start.one?.tags ?? []).join(', ') }]) || !!step.trim() || (target.kind === 'new' && !!target.only);

/** Where forms wait whose save was refused when they were gone. */
export const UNSAVED = 'unsaved';

/** How to open a form that was kept. When its task is gone, the text becomes a new one, so nobody loses it. Null when its space is not loaded, which says nothing about the task. */
export function reopened(kept: KeptForm, tasks: readonly Task[] | null): EditTarget {
  if (kept.taskId && (!tasks || tasks.some((t) => t.id === kept.taskId))) return { kind: 'task', taskId: kept.taskId, spaceId: kept.spaceId, kept };
  const series = kept.scope === 'one' && kept.one ? kept.one : kept.series;
  return { kind: 'new', draft: series, only: true, spaceId: kept.spaceId, kept: { ...kept, taskId: null, scope: 'series', series, one: null, tags: { series: kept.tags?.[kept.scope] ?? '', one: '' }, by: { series: true, one: false } } };
}

/** In place of a form that could not be drawn. What was typed is here to copy, and only Discard discards it. */
export function FormStopped({ had, onClose }: { /** What the form was opened with, for when the browser could not keep it. */ had?: KeptForm; onClose: () => void }) {
  const { link, edit } = useApp();
  // Read once. It may have been kept in a shape this version cannot draw, so nothing here relies on that.
  const [kept] = useState(() => { const k = (link!.typed.get('editor') as KeptForm | undefined) ?? had; return k?.sent && link!.knows(k.sent) ? undefined : k; });
  const [leaving, setLeaving] = useState(false);
  const d = kept && ((kept.scope === 'one' && kept.one) || kept.series);
  const words = [d?.title, d?.notes, ...(Array.isArray(d?.subtasks) ? d.subtasks.map((x) => x?.title) : []), kept?.step].filter((x) => typeof x === 'string' && x.trim()).join('\n');
  const discard = () => { link!.typed.set('editor', null); onClose(); };
  return (
    <Dialog title="This form stopped working" onClose={() => (kept ? setLeaving(true) : onClose())}>
      <div className="stack">
        <p>The rest of the app still works. {!kept ? 'No unsaved text was found.' : words ? 'This is the text you had typed. Copy it, or open the form again, which also brings back dates and tags.' : 'What you changed is kept. Open the form again to go on.'}</p>
        {words && <Field label="What you typed"><textarea rows={6} readOnly value={words} onFocus={(e) => e.target.select()} /></Field>}
        <div className="actions">
          {!kept ? <button type="button" className="button primary" onClick={onClose}>Close</button>
            : leaving ? <><p role="alert">Discard what you typed?</p><button type="button" className="button" key="keep" autoFocus onClick={() => setLeaving(false)}>Keep it</button><button type="button" className="button danger" onClick={discard}>Discard</button></>
              : <><button type="button" className="button" onClick={() => setLeaving(true)}>Discard</button><button type="button" className="button primary" key="open" autoFocus onClick={() => edit({ kind: 'new', spaceId: kept.spaceId, kept })}>Open it again</button></>}
        </div>
      </div>
    </Dialog>
  );
}

export function Editor({ target, onClose: shut }: { target: EditTarget; onClose: () => void }) {
  const app = useApp();
  const { link, s, me, space, today, now, user, attempt, toast, edit, setSpace } = app;
  const game = useGameHere();

  // Read the task once when the editor opens, so a refresh in the background never wipes what is being typed.
  const start = useMemo(() => {
    if (target.kind === 'new') return { task: null, row: null, series: { ...emptyDraft(user.timezone), ...target.draft }, one: null };
    const occ = target.kind === 'row' ? space.occurrences.find((o) => o.id === target.key) : space.occurrences.find((o) => o.taskId === target.taskId && o.status === 'open');
    const task = space.tasks.find((t) => t.id === (occ?.taskId ?? (target.kind === 'task' ? target.taskId : null))) ?? null;
    if (!task) return null;
    const row = occ ? toRow(space, task, occ, today) : null;
    const { id: _i, workspaceId: _w, createdBy: _c, createdAt: _a, updatedAt: _u, archivedAt: _r, deletedAt: _d, version: _v, revision: _n, ...series } = task;
    const one: TaskDraft | null = task.recurrence && row ? { ...series, title: row.title, notes: row.notes, priority: row.priority, tags: row.tags, effort: row.effort, assigneeId: row.assigneeId, subtasks: row.subtasks, dueDate: row.occ.dueDate, dueTime: row.occ.dueTime } : null;
    return { task, row, series: series as TaskDraft, one };
  }, []);

  const kept = target.kept;
  // Someone holding one date of a series they may not change starts on that date.
  const whole = start?.task ? refusal('edit', { me, role: space.me.role, createdBy: start.task.createdBy, assigneeId: holderOf(start.task, start.row?.assigneeId ?? null) }) : null;
  const [scope, setScope] = useState<'series' | 'one'>(kept ? kept.scope : whole && start?.one && !refusal('edit', start.row!.standing) ? 'one' : 'series');
  const [series, setSeries] = useState<TaskDraft>(kept?.series ?? start?.series ?? emptyDraft(user.timezone));
  const [one, setOne] = useState<TaskDraft | null>(kept ? kept.one : start?.one ?? null);
  const [tags, setTags] = useState(kept?.tags ?? { series: (start?.series.tags ?? []).join(', '), one: (start?.one?.tags ?? []).join(', ') });
  const [step, setStep] = useState(kept?.step ?? '');
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  /** The dates a server worked out when they differ from what this screen showed. */
  const [dates, setDates] = useState(target.shown ?? null);
  const [customReminder, setCustomReminder] = useState(false);
  // One id for the life of this form, so pressing Add twice adds one task.
  const [newId] = useState(() => kept?.newId ?? crypto.randomUUID());
  const [expect, setExpect] = useState<Expected | null>(() => {
    if (kept) return kept.expect;
    const occ = start?.task && space.occurrences.find((o) => o.taskId === start.task!.id && o.status === 'open'), open = occ ? { id: occ.id, version: occ.version } : null;
    return start?.task ? { task: start.task.version, ...(start.row?.occ.status === 'open' && open ? { occurrence: open } : {}), ...(link ? { open, epoch: link.epoch() } : {}) } : null;
  });
  const [named, setNamed] = useState(kept?.named ?? false);
  const [namedOne, setNamedOne] = useState(kept?.namedOne ?? false);
  const [was] = useState(() => kept?.was ?? { series: start?.series ?? emptyDraft(user.timezone), one: start?.one ?? null });
  const [leaving, setLeaving] = useState(false);
  const [saving, setSaving] = useState(false);
  /** The request that carries this form, once it is written down on this device. */
  const [request, setRequest] = useState<string | null>(null);
  // What was typed for one date can come back after that date was finished. Then there is no such date to save it on, only text to copy.
  const settledDate = !!kept && one !== null && (!start?.row || start.row.occ.id !== kept.expect?.occurrence?.id);
  // Typed text stays in this tab until it is saved or given up. This runs before the form can disappear with an expired session.
  const typed = !!link && !!start && isDirty(start, series, one, tags, step, target);
  /** Whether the person changed this part. A form that comes back remembers, because the task may be different by now. */
  const changed = (part: 'series' | 'one') => {
    const now = JSON.stringify([part === 'one' ? one : series, tags[part]]), first = start?.[part] ?? null;
    return kept ? kept.by?.[part] || now !== JSON.stringify([kept[part], kept.tags[part]]) : now !== JSON.stringify([first, (first?.tags ?? []).join(', ')]);
  };
  const by = { series: changed('series'), one: changed('one') };
  const form = (sent: string | null): KeptForm => ({ taskId: start?.task?.id ?? null, spaceId: space.space.id, newId, scope, series, one, tags, step, expect, named, namedOne, was, sent, by });
  const keep = (sent: string | null) => link?.typed.set('editor', typed ? form(sent) : null);
  useEffect(() => { if (link && start) keep(request); }, [link, start, space.space.id, newId, scope, series, one, tags, step, expect, named, namedOne, was, request, typed, by.series, by.one]);
  // An answer can take minutes. By then this form may be closed and another one open, which is not this one's to close.
  const open = useRef(false);
  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);
  const onClose = () => { if (!open.current) return; link?.typed.set('editor', null); shut(); };
  // The change is on its way without an answer, so nothing here may say that it was saved or was not.
  // Another change to the same task may be waiting too, and says nothing about this one.
  const unsettled = saving && request ? link?.waiting.get(request) : undefined;
  // Now it is for the person to decide, at the top of the page behind this form.
  useEffect(() => { if (unsettled === 'choose') onClose(); }, [unsettled]);
  if (!start) return null;

  const single = scope === 'one' && one !== null;
  const cannot = start.task?.archivedAt ? 'Restore this task to change it.' : single ? (settledDate || !start.row ? DATE_GONE : refusal('edit', start.row.standing)) : whole;
  const d = single ? one : series;
  const set = (patch: Partial<TaskDraft>) => { setError(null); setDates(null); (single ? setOne : setSeries)({ ...d, ...patch } as TaskDraft); };
  const asking = !!unsettled;
  const dirty = isDirty(start, series, one, tags, step, target);
  // Only the Discard button discards, so pressing Escape twice loses nothing.
  // Seconds, while it is sent or stands in line. Closing then would leave nothing to say how it ended.
  const sending = !!link && saving && !asking;
  const close = () => (sending ? undefined : dirty && !asking ? setLeaving(true) : onClose());
  const other = by[single ? 'series' : 'one'];
  const held = start.task?.recurrence && start.row?.occ.status === 'open' ? start.row : null;
  const dated = !!(d.recurrence ? d.recurrence.start : d.dueDate);

  // The first dates to preview: what is open now for an unchanged schedule, or where a changed one would begin.
  const settled = start.task ? space.occurrences.filter((o) => o.taskId === start.task!.id && o.status !== 'open') : [];
  const firstDate = !d.recurrence || single ? null
    : start.row?.occ.status === 'open' && start.task?.recurrence && sameRule(d.recurrence, start.task.recurrence) ? start.row.occ.scheduledDate
      : openingDate(d.recurrence, settled, settlingDay(d, user, now), user.timezone);

  // What the task looks like now, for saving on top of it after a warning.
  const current = start.task ? space.tasks.find((t) => t.id === start.task!.id) : undefined;
  const openNow = start.task ? space.occurrences.find((o) => o.taskId === start.task!.id && o.status === 'open') : undefined;
  // Someone may have taken or handed back the date since. The warning is the moment to show it, unless a person was picked here.
  const first = single ? was.one : was.series;
  // Turning off repeats puts the holder of the open date here, which is not a choice that the person made.
  const whoThen = (!single && was.one && !d.recurrence ? was.one : first)?.assigneeId ?? null;
  const whoNow = !current ? null : openNow && (single || !start.task?.recurrence || (held && !d.recurrence)) ? assigneeOf(current, openNow) : current.assigneeId;
  const assigneeId = stale && current && !(single ? namedOne : named) ? whoNow : d.assigneeId;
  // Named, so nobody saves over something they have not heard of.
  const theirChange = stale && current && first ? changedSince({ ...first, assigneeId: whoThen }, {
    ...current, ...(single ? openNow?.override : {}), ...(single && openNow ? { dueDate: openNow.dueDate, dueTime: openNow.dueTime } : {}), assigneeId: whoNow,
  }) : '';

  const save = async (over = expect, shown = dates) => {
    const draft: TaskDraft = {
      ...d, assigneeId, tags: tags[single ? 'one' : 'series'].split(/[,\s]+/),
      subtasks: step.trim() ? [...d.subtasks, { id: crypto.randomUUID(), title: step.trim() }] : d.subtasks,
    };
    setSaving(true);
    setError(null);
    const sent = (id: string) => {
      setRequest(id);
      // The screen may have stopped working while this stood in line. The text is back in another form then, and may say more by now.
      const now = open.current ? null : link?.typed.get('editor');
      if (open.current || JSON.stringify(now) === JSON.stringify(form(null))) keep(id);
    };
    const stay = () => { setSaving(false); setRequest(null); };
    try {
      if (start.task) {
        const saved = await s.tasks.update(me, start.task.id, draft, { sent, scope: single ? 'one' : 'series', ...(over ? { expect: { ...over, ...(shown ? { shown } : {}), ...(single || (start.task.recurrence && !draft.recurrence) ? {} : { occurrence: undefined }) } } : {}) });
        toast(!saved.open && saved.task.recurrence && start.row?.occ.status === 'open' ? 'Saved. This schedule has no dates left, so nothing is open now.' : 'Saved.');
      } else {
        await s.tasks.create(me, space.space.id, draft, newId, shown ?? undefined, sent);
        if (target.kind === 'new') target.onSaved?.();
        toast(`Added “${draft.title.trim()}”.`);
      }
      onClose();
    } catch (e) {
      if (e instanceof DomainError && e.code === 'elsewhere') { onClose(); return; }
      if (link && !open.current) {
        // The screen stopped working while this was on its way, so there is no form left to say it. Unless the text came back by itself, hand it over.
        if (decided(e) || (link.typed.get('editor') as KeptForm | undefined)?.newId === newId) return;
        const typed = link.typed, mine = form(null), all = () => (typed.get(UNSAVED) as KeptForm[] | undefined) ?? [], found = () => all().find((k) => k.newId === newId);
        const put = (forms: KeptForm[]) => typed.set(UNSAVED, forms.length ? forms : null), others = all().filter((k) => k.newId !== newId);
        // Kept like any typed text, so a reload offers it too. When the browser has no room, this message holds the only copy.
        put([...others, mine]);
        const stored = !!found();
        if (!stored) put(others);
        toast(`“${clip(draft.title.trim(), 80)}” was not saved. ${e instanceof DomainError ? e.message : ''}`.trim(), { tone: 'error', stay: true, action: { label: 'Open it', run: () => {
          // What is kept now may say more than this message knew. When it is gone, the form came back by itself.
          const now = found() ?? (stored ? null : mine);
          if (!now) return;
          put(all().filter((k) => k.newId !== newId));
          typed.set('editor', now);
          setSpace(space.space.id);
          edit({ kind: 'new', spaceId: space.space.id, kept: now });
        } } });
        return;
      }
      const theirs = e instanceof DomainError && e.code === 'stale' ? e.details.shown as typeof dates : null;
      if (theirs) { setDates(theirs); stay(); return; }
      if (e instanceof DomainError && (e.code === 'stale' || (e.code === 'restored' && start.task))) { setStale(true); stay(); return; }
      if (!(e instanceof DomainError)) console.error(e);
      setError(e instanceof DomainError ? e.message : 'That did not save. Try again.');
      stay();
    }
  };

  const canOverwrite = !!current && !current.deletedAt && (!single || openNow?.id === expect?.occurrence?.id);
  // What made the form out of date may still be on its way here. Saving over it has to wait until it can be seen.
  const behind = !!link && expect?.epoch === link.epoch() && current?.version === expect?.task && (openNow?.id ?? null) === (expect?.open?.id ?? null) && openNow?.version === expect?.open?.version;
  const overwrite = () => {
    const open = openNow ? { id: openNow.id, version: openNow.version } : null;
    const next: Expected = { task: current!.version, ...(open ? { occurrence: open } : {}), ...(link ? { open, epoch: link.epoch() } : {}) };
    if (assigneeId !== d.assigneeId) set({ assigneeId });
    setExpect(next); setStale(false); void save(next);
  };

  const zoneNote = d.dueTime && d.timezone !== user.timezone;
  return (
    <Dialog side title={start.task ? 'Edit task' : 'New task'} onClose={close}>
      <form className="editor" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="editor-scroll" inert={asking}>
          {kept && !saving && <p className="hint" role="status">This was not saved yet. It is what you had typed before.</p>}
          {cannot && <p className="hint with-icon"><Icon name="lock" size={16} />{cannot}</p>}
          {one && (
            <Choice label="Change" value={scope} options={[{ id: 'series', name: 'Every date' }, { id: 'one', name: settledDate || !start.row ? 'Only one date' : `Only ${formatShort(start.row.occ.scheduledDate!, today)}` }]} onChange={setScope} />
          )}
          {other && <p className="hint" role="status">You also changed {single ? 'every date' : 'only this date'}. Saving here does not save that.</p>}
          <Field label="Name"><input value={d.title} onChange={(e) => set({ title: e.target.value })} maxLength={300} required autoFocus={target.kind === 'new' && !d.title} /></Field>

          <div className="editor-pair">
            {!d.recurrence || single
              ? <Field label="Due date"><span className="clearable"><input type="date" value={d.dueDate ?? ''} onChange={(e) => set({ dueDate: e.target.value || null, ...(e.target.value ? {} : { dueTime: null, reminder: d.reminder?.type === 'exact' ? d.reminder : null }) })} />{d.dueDate && !single && <button type="button" className="icon-button" aria-label="Clear due date" onClick={() => set({ dueDate: null, dueTime: null, reminder: d.reminder?.type === 'exact' ? d.reminder : null })}><Icon name="close" size={16} /></button>}</span></Field>
              : null}
            {dated && <Field label="Time (optional)"><span className="clearable"><input type="time" value={d.dueTime ?? ''} onChange={(e) => set({ dueTime: e.target.value || null, timezone: d.dueTime ? d.timezone : user.timezone })} />{d.dueTime && <button type="button" className="icon-button" aria-label="Clear time" onClick={() => set({ dueTime: null })}><Icon name="close" size={16} /></button>}</span></Field>}
          </div>
          {zoneNote && <p className="hint">This time is in {d.timezone.replaceAll('_', ' ')}. <button type="button" className="text-button" onClick={() => set({ timezone: user.timezone })}>Use {user.timezone.replaceAll('_', ' ')}</button></p>}

          {!single && (
            <RecurrenceFields value={d.recurrence} today={today} base={d.dueDate ?? today}
              first={firstDate} restarts={!!start.task?.recurrence && !sameRule(d.recurrence, start.task.recurrence)} stops={!!start.task?.recurrence && settled.length > 0}
              onChange={(recurrence) => set({ recurrence, /* A one-off belongs to whoever holds the open date, unless someone was picked here. */ ...(held && !named ? { assigneeId: recurrence ? start.series.assigneeId : held.assigneeId } : {}), dueDate: recurrence ? recurrence.start : (start.task?.recurrence && start.row?.occ.dueDate) || d.dueDate, reminder: recurrence && d.reminder?.type === 'exact' ? null : d.reminder })} />
          )}

          {!single && (
            <>
              <Field label="Reminder" hint={d.reminder?.type === 'exact' ? 'This keeps its own date. Moving the due date does not move it.' : dated && !d.dueTime && d.reminder ? `All-day tasks count from ${formatTime(user.settings.allDayReminderTime)}. Change that in Settings.` : undefined}>
                <select value={customReminder && d.reminder?.type === 'before' ? 'custom' : reminderId(d.reminder)} onChange={(e) => { setCustomReminder(e.target.value === 'custom'); set({ reminder: e.target.value === 'custom' ? { type: 'before', minutes: d.reminder?.type === 'before' ? d.reminder.minutes : 120 } : e.target.value === 'exact' ? { type: 'exact', date: d.dueDate ?? today, time: '09:00' } : (REMINDERS.find((r) => r.id === e.target.value)?.spec ?? null) }); }}>
                  {REMINDERS.filter((r) => dated || r.id === 'none').map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  {dated && <option value="custom">Another time before</option>}
                  {!d.recurrence && <option value="exact">On a date and time</option>}
                </select>
              </Field>
              {d.reminder?.type === 'before' && (customReminder || reminderId(d.reminder) === 'custom') && <CustomReminder minutes={d.reminder.minutes} onChange={(minutes) => { setCustomReminder(true); set({ reminder: { type: 'before', minutes } }); }} />}
              {d.reminder?.type === 'exact' && (
                <div className="editor-pair">
                  <Field label="Remind on"><input type="date" value={d.reminder.date} onChange={(e) => e.target.value && set({ reminder: { ...(d.reminder as { type: 'exact'; date: string; time: string }), date: e.target.value } })} /></Field>
                  <Field label="Remind at"><input type="time" value={d.reminder.time} onChange={(e) => e.target.value && set({ reminder: { ...(d.reminder as { type: 'exact'; date: string; time: string }), time: e.target.value } })} /></Field>
                </div>
              )}
              <Field label="List">
                <select value={d.listId ?? ''} onChange={(e) => set({ listId: e.target.value || null })}>
                  <option value="">Inbox</option>
                  {space.lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </Field>
            </>
          )}
          {space.members.length > 1 && (
            <Field label="Assigned to">
              <select value={assigneeId ?? ''} onChange={(e) => { (single ? setNamedOne : setNamed)(true); set({ assigneeId: e.target.value || null }); }}>
                <option value="">Anyone</option>
                {space.members.filter((m) => !m.off).map((m) => <option key={m.userId} value={m.userId}>{m.userId === me ? `${m.name} (you)` : m.name}</option>)}
              </select>
            </Field>
          )}

          <fieldset className="editor-steps">
            <legend>Steps</legend>
            {d.subtasks.map((x, i) => (
              <div key={x.id} className="step-edit">
                <input maxLength={DRAFT.step} aria-label={`Step ${i + 1}`} value={x.title} onChange={(e) => set({ subtasks: d.subtasks.map((y) => (y.id === x.id ? { ...y, title: e.target.value } : y)) })} />
                <button type="button" className="icon-button" aria-label={`Remove step ${i + 1}`} onClick={() => set({ subtasks: d.subtasks.filter((y) => y.id !== x.id) })}><Icon name="close" size={16} /></button>
              </div>
            ))}
            <div className="step-edit">
              <input maxLength={DRAFT.step} aria-label="Add a step" placeholder="Add a step" value={step} onChange={(e) => setStep(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && step.trim()) { e.preventDefault(); set({ subtasks: [...d.subtasks, { id: crypto.randomUUID(), title: step.trim() }] }); setStep(''); } }} />
              <button type="button" className="icon-button" aria-label="Add this step" disabled={!step.trim()} onClick={() => { set({ subtasks: [...d.subtasks, { id: crypto.randomUUID(), title: step.trim() }] }); setStep(''); }}><Icon name="plus" size={16} /></button>
            </div>
          </fieldset>

          <Field label="Notes"><textarea rows={3} maxLength={DRAFT.notes} value={d.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
          <Choice<Priority> label="Priority" value={d.priority} options={[{ id: 0, name: 'None' }, { id: 1, name: 'Low' }, { id: 2, name: 'Medium' }, { id: 3, name: 'High' }]} onChange={(priority) => set({ priority })} />
          <Choice<Effort> label="Effort" value={d.effort} options={(['small', 'medium', 'large'] as const).map((e) => ({ id: e, name: e[0]!.toUpperCase() + e.slice(1), hint: game ? `${REWARDS[e].coins} coins` : undefined }))} onChange={(effort) => set({ effort })} />
          <Field label="Tags" hint="Separate tags with commas."><input value={tags[single ? 'one' : 'series']} onChange={(e) => setTags({ ...tags, [single ? 'one' : 'series']: e.target.value })} autoCapitalize="none" /></Field>
          {start.task && !start.row && start.task.recurrence && <p className="hint">This series has no more dates. Saving a new schedule starts it again.</p>}
          {start.row?.occ.dueDate !== start.row?.occ.scheduledDate && start.row?.occ.scheduledDate && start.task?.recurrence && <p className="hint">Moved from {formatWithYear(start.row.occ.scheduledDate)}.</p>}
        </div>
        <footer className="editor-foot">
          {error && <p className="problem" role="alert">{error}</p>}
          {asking ? (
            <><p role="status">Questkeep is checking whether this was saved. You can close this. It stays at the top of the page until it is settled.</p><button type="button" className="button" onClick={onClose}>Close</button></>
          ) : leaving ? (
            <><p>{start.task ? 'Discard your changes?' : 'Discard this task?'}</p><button type="button" className="button" onClick={() => setLeaving(false)}>Keep editing</button><button type="button" className="button danger" onClick={onClose}>Discard</button></>
          ) : dates && !saving ? (
            <>
              <p role="alert">{dates.date ? `The server puts this on ${formatWithYear(dates.date)}${dates.here ? `, which is ${formatWithYear(dates.here.date)} at ${formatTime(dates.here.time)} for you` : ''}. That is not what this screen showed.` : 'The server found no date left in this schedule. That is not what this screen showed.'}</p>
              <button type="button" className="button" onClick={() => setDates(null)}>Keep editing</button>
              <button type="submit" className="button primary">Save with {dates.date ? 'that date' : 'no date'}</button>
            </>
          ) : stale ? (
            <>
              <p role="alert">{canOverwrite ? `This task changed since you opened it${theirChange && `: ${theirChange}`}. What you typed is still here.` : single ? DATE_GONE : 'This task is gone. What you typed is still here to copy.'}</p>
              <button type="button" className="button" onClick={() => (current && !current.deletedAt ? edit({ kind: 'task', taskId: current.id }) : onClose())}>{current && !current.deletedAt ? 'Discard mine' : 'Close'}</button>
              {canOverwrite && <button type="button" className="button primary" disabled={behind} onClick={overwrite}>Save mine instead</button>}
            </>
          ) : (
            <>
              {start.task && !whole && !start.task.archivedAt && <button type="button" className="button quiet danger" onClick={() => void attempt(async () => {
                const id = start.task!.id;
                await s.tasks.setState(me, id, 'deleted');
                toast(`Deleted “${start.task!.title}”.`, { action: { label: 'Undo', run: () => void attempt(() => s.tasks.setState(me, id, 'active')) } });
                onClose();
              })}>{start.task.recurrence ? 'Delete series' : 'Delete'}</button>}
              <span className="spacer" />
              {sending && <span role="status">Saving</span>}
              <button type="button" className="button" disabled={sending} onClick={close}>Cancel</button>
              <button type="submit" className="button primary" disabled={saving || !!cannot}>{start.task ? 'Save' : 'Add task'}</button>
            </>
          )}
        </footer>
      </form>
    </Dialog>
  );
}
