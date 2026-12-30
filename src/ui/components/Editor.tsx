import { useMemo, useState } from 'react';
import { formatShort, formatWithYear } from '../../domain/dates.ts';
import { REWARDS, type Effort } from '../../domain/rewards.ts';
import type { Priority, ReminderSpec, TaskDraft } from '../../domain/types.ts';
import { toRow } from '../../domain/views.ts';
import { emptyDraft } from '../../services/tasks.ts';
import { useApp, type EditTarget } from '../state.tsx';
import { Icon } from './Icon.tsx';
import { Choice, Dialog, Field } from './kit.tsx';
import { RecurrenceFields } from './RecurrenceFields.tsx';
import { useGameHere } from './Shell.tsx';

const REMINDERS: { id: string; name: string; spec: ReminderSpec | null }[] = [
  { id: 'none', name: 'None', spec: null }, { id: 'at-due', name: 'When it is due', spec: { type: 'at-due' } },
  ...([[10, '10 minutes before'], [30, '30 minutes before'], [60, '1 hour before'], [1440, '1 day before'], [2880, '2 days before'], [10080, '1 week before']] as const).map(([m, name]) => ({ id: String(m), name, spec: { type: 'before', minutes: m } as ReminderSpec })),
];
const reminderId = (r: ReminderSpec | null) => (!r ? 'none' : r.type === 'at-due' ? 'at-due' : r.type === 'exact' ? 'exact' : REMINDERS.some((x) => x.id === String(r.minutes)) ? String(r.minutes) : 'custom');

export function Editor({ target, onClose }: { target: EditTarget; onClose: () => void }) {
  const app = useApp();
  const { s, me, space, today, user, attempt, toast } = app;
  const game = useGameHere();

  // Read the task once when the editor opens, so a refresh in the background never wipes what is being typed.
  const start = useMemo(() => {
    if (target.kind === 'new') return { task: null, row: null, series: { ...emptyDraft(user.timezone), ...target.draft }, one: null };
    const occ = target.kind === 'row' ? space.occurrences.find((o) => o.id === target.key) : space.occurrences.find((o) => o.taskId === target.taskId && o.status === 'open');
    const task = space.tasks.find((t) => t.id === (occ?.taskId ?? (target.kind === 'task' ? target.taskId : null))) ?? null;
    if (!task) return null;
    const row = occ ? toRow(space, task, occ, today) : null;
    const { id: _i, workspaceId: _w, createdBy: _c, createdAt: _a, updatedAt: _u, archivedAt: _r, deletedAt: _d, ...series } = task;
    const one: TaskDraft | null = task.recurrence && row ? { ...series, title: row.title, notes: row.notes, priority: row.priority, tags: row.tags, effort: row.effort, assigneeId: row.assigneeId, subtasks: row.subtasks, dueDate: row.occ.dueDate, dueTime: row.occ.dueTime } : null;
    return { task, row, series: series as TaskDraft, one };
  }, []);

  const [scope, setScope] = useState<'series' | 'one'>('series');
  const [series, setSeries] = useState<TaskDraft>(start?.series ?? emptyDraft(user.timezone));
  const [one, setOne] = useState<TaskDraft | null>(start?.one ?? null);
  const [tags, setTags] = useState({ series: (start?.series.tags ?? []).join(', '), one: (start?.one?.tags ?? []).join(', ') });
  const [step, setStep] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [saving, setSaving] = useState(false);
  if (!start) return null;

  const single = scope === 'one' && one !== null;
  const d = single ? one : series;
  const set = (patch: Partial<TaskDraft>) => { setError(null); (single ? setOne : setSeries)({ ...d, ...patch } as TaskDraft); };
  const dirty = JSON.stringify([series, one, tags]) !== JSON.stringify([start.series, start.one, { series: start.series.tags.join(', '), one: (start.one?.tags ?? []).join(', ') }]) || !!step.trim();
  const close = () => (dirty && !leaving && target.kind !== 'new' ? setLeaving(true) : onClose());
  const history = start.task ? space.occurrences.some((o) => o.taskId === start.task!.id && o.status !== 'open') : false;
  const dated = !!(d.recurrence ? d.recurrence.start : d.dueDate);

  const save = async () => {
    const draft: TaskDraft = {
      ...d, tags: tags[single ? 'one' : 'series'].split(/[,\s]+/),
      subtasks: step.trim() ? [...d.subtasks, { id: crypto.randomUUID(), title: step.trim() }] : d.subtasks,
    };
    setSaving(true);
    try {
      if (start.task) await s.tasks.update(me, start.task.id, draft, single ? 'one' : 'series');
      else await s.tasks.create(me, space.space.id, draft);
      toast(start.task ? 'Saved.' : `Added “${draft.title.trim()}”.`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not save. Try again.');
      setSaving(false);
    }
  };

  const zoneNote = d.dueTime && d.timezone !== user.timezone;
  return (
    <Dialog side title={start.task ? 'Edit task' : 'New task'} onClose={close}>
      <form className="editor" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="editor-scroll">
          {one && (
            <Choice label="Change" value={scope} options={[{ id: 'series', name: 'Every date' }, { id: 'one', name: `Only ${formatShort(start.row!.occ.scheduledDate!, today)}` }]} onChange={setScope} />
          )}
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
              previewFrom={start.task?.recurrence && start.row && JSON.stringify(d.recurrence) === JSON.stringify(start.task.recurrence) ? start.row.occ.scheduledDate ?? undefined : history ? today : undefined}
              onChange={(recurrence) => set({ recurrence, dueDate: recurrence?.start ?? d.dueDate, reminder: recurrence && d.reminder?.type === 'exact' ? null : d.reminder })} />
          )}

          {!single && (
            <>
              <Field label="Reminder" hint={dated && !d.dueTime && d.reminder && d.reminder.type !== 'exact' ? `All-day tasks count from ${user.settings.allDayReminderTime}. Change that in Settings.` : undefined}>
                <select value={reminderId(d.reminder)} onChange={(e) => set({ reminder: e.target.value === 'exact' ? { type: 'exact', date: d.dueDate ?? today, time: '09:00' } : (REMINDERS.find((r) => r.id === e.target.value)?.spec ?? null) })}>
                  {REMINDERS.filter((r) => dated || r.id === 'none').map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  {!d.recurrence && <option value="exact">On a date and time</option>}
                  {reminderId(d.reminder) === 'custom' && <option value="custom">{(d.reminder as { minutes: number }).minutes / 60} hours before</option>}
                </select>
              </Field>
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
              <select value={d.assigneeId ?? ''} onChange={(e) => set({ assigneeId: e.target.value || null })}>
                <option value="">Anyone</option>
                {space.members.map((m) => <option key={m.userId} value={m.userId}>{m.userId === me ? `${m.name} (you)` : m.name}</option>)}
              </select>
            </Field>
          )}

          <fieldset className="editor-steps">
            <legend>Steps</legend>
            {d.subtasks.map((x, i) => (
              <div key={x.id} className="step-edit">
                <input aria-label={`Step ${i + 1}`} value={x.title} onChange={(e) => set({ subtasks: d.subtasks.map((y) => (y.id === x.id ? { ...y, title: e.target.value } : y)) })} />
                <button type="button" className="icon-button" aria-label={`Remove step ${i + 1}`} onClick={() => set({ subtasks: d.subtasks.filter((y) => y.id !== x.id) })}><Icon name="close" size={16} /></button>
              </div>
            ))}
            <div className="step-edit">
              <input aria-label="Add a step" placeholder="Add a step" value={step} onChange={(e) => setStep(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && step.trim()) { e.preventDefault(); set({ subtasks: [...d.subtasks, { id: crypto.randomUUID(), title: step.trim() }] }); setStep(''); } }} />
              <button type="button" className="icon-button" aria-label="Add this step" disabled={!step.trim()} onClick={() => { set({ subtasks: [...d.subtasks, { id: crypto.randomUUID(), title: step.trim() }] }); setStep(''); }}><Icon name="plus" size={16} /></button>
            </div>
          </fieldset>

          <Field label="Notes"><textarea rows={3} value={d.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
          <Choice<Priority> label="Priority" value={d.priority} options={[{ id: 0, name: 'None' }, { id: 1, name: 'Low' }, { id: 2, name: 'Medium' }, { id: 3, name: 'High' }]} onChange={(priority) => set({ priority })} />
          <Choice<Effort> label="Effort" value={d.effort} options={(['small', 'medium', 'large'] as const).map((e) => ({ id: e, name: e[0]!.toUpperCase() + e.slice(1), hint: game ? `${REWARDS[e].coins} coins` : undefined }))} onChange={(effort) => set({ effort })} />
          <Field label="Tags" hint="Separate tags with commas."><input value={tags[single ? 'one' : 'series']} onChange={(e) => setTags({ ...tags, [single ? 'one' : 'series']: e.target.value })} autoCapitalize="none" /></Field>
          {start.task && !start.row && start.task.recurrence && <p className="hint">This series has no more dates. Saving a new schedule starts it again.</p>}
          {start.row?.occ.dueDate !== start.row?.occ.scheduledDate && start.row?.occ.scheduledDate && start.task?.recurrence && <p className="hint">Moved from {formatWithYear(start.row.occ.scheduledDate)}.</p>}
        </div>
        <footer className="editor-foot">
          {error && <p className="problem" role="alert">{error}</p>}
          {leaving ? (
            <><p>Discard your changes?</p><button type="button" className="button" onClick={() => setLeaving(false)}>Keep editing</button><button type="button" className="button danger" onClick={onClose}>Discard</button></>
          ) : (
            <>
              {start.task && <button type="button" className="button quiet danger" onClick={() => void attempt(async () => {
                const id = start.task!.id;
                await s.tasks.setState(me, id, 'deleted');
                toast(`Deleted “${start.task!.title}”.`, { action: { label: 'Undo', run: () => void attempt(() => s.tasks.setState(me, id, 'active')) } });
                onClose();
              })}>{start.task.recurrence ? 'Delete series' : 'Delete'}</button>}
              <span className="spacer" />
              <button type="button" className="button" onClick={close}>Cancel</button>
              <button type="submit" className="button primary" disabled={saving}>{start.task ? 'Save' : 'Add task'}</button>
            </>
          )}
        </footer>
      </form>
    </Dialog>
  );
}
