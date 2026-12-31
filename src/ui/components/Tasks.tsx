import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { addDays, daysBetween, formatShort, formatTime, formatWithYear, relativeDay, weekdayOf } from '../../domain/dates.ts';
import { DomainError } from '../../domain/errors.ts';
import { refusal } from '../../domain/permissions.ts';
import { parseQuickAdd } from '../../domain/quickAdd.ts';
import { describeRule, previewDates } from '../../domain/recurrence.ts';
import { MISSED_LIMIT } from '../../domain/schedule.ts';
import type { TaskDraft } from '../../domain/types.ts';
import type { ProjectedDate, TaskRow as Row } from '../../domain/views.ts';
import { emptyDraft } from '../../services/tasks.ts';
import { decided, holdScreen, useApp, type EditTarget } from '../state.tsx';
import { Icon, type IconName } from './Icon.tsx';
import { Menu, type MenuItem } from './kit.tsx';

const PRIORITY = ['', 'Low priority', 'Medium priority', 'High priority'];
const UNSETTLED = 'Checking whether your last change was saved';
export const nextMonday = (today: string) => addDays(today, 8 - weekdayOf(today));

function rowMenu(row: Row, app: ReturnType<typeof useApp>): (MenuItem | 'line')[] {
  const { s, me, today, attempt, toast, edit, space } = app;
  const open = row.occ.status === 'open', may = (what: Parameters<typeof refusal>[0]) => !refusal(what, row.standing), mayAll = !refusal('edit', row.whole);
  const move = (date: string) => void attempt(async () => { await s.tasks.reschedule(me, row.key, date, undefined, row.occ.version); toast(`Moved to ${relativeDay(date, today).toLowerCase() === 'tomorrow' ? 'tomorrow' : formatShort(date, today)}.`); });
  const state = (to: 'archived' | 'deleted', word: string) => void attempt(async () => {
    await s.tasks.setState(me, row.task.id, to);
    toast(`${word} “${row.title}”.`, { action: { label: 'Undo', run: () => void attempt(() => s.tasks.setState(me, row.task.id, 'active')) } });
  });
  const items: (MenuItem | 'line')[] = [];
  if (row.task.archivedAt || row.task.deletedAt) {
    if (!row.task.deletedAt) items.push({ label: 'View details', icon: 'settings', onSelect: () => edit(open ? { kind: 'row', key: row.key } : { kind: 'task', taskId: row.task.id }) });
    if (mayAll) items.push({ label: 'Restore', icon: 'inbox', onSelect: () => void attempt(async () => { await s.tasks.setState(me, row.task.id, 'active'); toast(`Restored “${row.title}”.`); }) });
    if (row.task.archivedAt && !row.task.deletedAt && mayAll) items.push({ label: 'Delete', icon: 'close', danger: true, onSelect: () => state('deleted', 'Deleted') });
    return items;
  }
  if (open) {
    items.push({ label: may('edit') || mayAll ? 'Edit' : 'View details', icon: 'settings', onSelect: () => edit({ kind: 'row', key: row.key }) });
    if (may('edit') && row.due?.date !== today) items.push({ label: 'Move to today', icon: 'today', onSelect: () => move(today) });
    if (may('edit')) items.push({ label: 'Move to tomorrow', icon: 'chevron', onSelect: () => move(addDays(today, 1)) }, { label: 'Move to next Monday', icon: 'upcoming', onSelect: () => move(nextMonday(today)) });
    if (row.task.recurrence && may('finish')) items.push({ label: 'Skip this date', icon: 'repeat', onSelect: () => void attempt(async () => {
      const next = await s.tasks.skip(me, row.key, row.occ.version);
      toast(next?.dueDate ? `Skipped. Next: ${formatShort(next.dueDate, today)}.` : 'Skipped. That was the last date.', { action: { label: 'Undo', run: () => void app.reopen(row) } });
    }) });
    if (space.members.length > 1 && !row.locked) items.push(row.assigneeId === me
      ? { label: 'Hand back', icon: 'people', onSelect: () => void attempt(() => s.tasks.claim(me, row.key, false)) }
      : { label: 'Take this on', icon: 'people', onSelect: () => void attempt(() => s.tasks.claim(me, row.key, true)) });
  } else if (!row.sealed) items.push({ label: 'Reopen', icon: 'repeat', onSelect: () => void app.reopen(row) });
  if (items.length) items.push('line');
  items.push({ label: 'Duplicate', icon: 'plus', onSelect: () => void attempt(async () => { await s.tasks.duplicate(me, row.task.id); toast(`Duplicated “${row.title}”.`); }) });
  if (!mayAll) return items;
  items.push({ label: 'Archive', icon: 'inbox', onSelect: () => state('archived', 'Archived') });
  items.push({ label: row.task.recurrence ? 'Delete series' : 'Delete', icon: 'close', danger: true, onSelect: () => state('deleted', 'Deleted') });
  return items;
}

export function When({ row }: { row: Row }) {
  const { today } = useApp();
  if (!row.due) return null;
  const { date, time } = row.due;
  const text = row.overdue ? `Due ${relativeDay(date, today).toLowerCase() === 'yesterday' ? 'yesterday' : formatShort(date, today)}` : date === today && time ? formatTime(time) : `${relativeDay(date, today)}${time ? ` ${formatTime(time)}` : ''}`;
  return <span className={row.overdue ? 'late' : ''}>{text}</span>;
}

/** A named day with its date, so "Friday" is never a guess about which one. */
const exactDay = (d: string, today: string) => (daysBetween(today, d) > 1 && daysBetween(today, d) < 7 ? `${relativeDay(d, today)}, ${formatShort(d, today).replace(/^\w+, /, '')}` : relativeDay(d, today));

/** A finished row leaves its place, so pass keyboard focus to its neighbor instead of losing it. */
function keepPlace(box: HTMLInputElement): void {
  if (!box.matches(':focus-visible')) return;
  const all = [...document.querySelectorAll<HTMLInputElement>('.task:not(.task-done) .check input')];
  const at = all.indexOf(box);
  const near = [...all.slice(at + 1), ...all.slice(0, at).reverse()];
  const until = performance.now() + 1500;
  const look = () => {
    if (box.isConnected && performance.now() < until) return void requestAnimationFrame(look);
    if (document.activeElement !== document.body) return;
    (near.find((x) => x.isConnected) ?? document.getElementById('main'))?.focus();
  };
  look();
}

export function TaskRow({ row, showList = false, showDate = true, history = false }: { row: Row; showList?: boolean; showDate?: boolean; history?: boolean }) {
  const app = useApp();
  const { space, me, s, attempt, edit, still, now, link } = app;
  // Which version of this row is being checked off. Any reload with a newer one ends it.
  const [finishingAt, setFinishing] = useState<number | null>(null);
  const finishing = finishingAt === row.occ.version && row.occ.status === 'open';
  const [steps, setSteps] = useState(false);
  // A change to this task has no answer yet, so the row says neither that it is finished nor that it is not.
  const unsettled = !!link?.unsettled.has(`task:${row.task.id}`);
  const settled = row.occ.status !== 'open';
  const who = settled ? row.occ.settledBy : row.assigneeId;
  const shared = space.space.kind !== 'personal';
  const name = who && (space.members.find((m) => m.userId === who)?.name ?? row.occ.record?.settledByName);
  const away = !!(row.task.archivedAt || row.task.deletedAt);
  const stepsDone = row.subtasks.filter((x) => row.occ.doneSubtasks.includes(x.id)).length;

  const check = async (box: HTMLInputElement) => {
    if (finishing) return;
    keepPlace(box);
    if (settled) return app.reopen(row);
    setFinishing(row.occ.version);
    if (!still) holdScreen(220);
    if (!(await app.complete(row))) setFinishing(null);
  };

  return (
    <li className={`task ${settled ? 'task-done' : ''} ${finishing && !unsettled ? 'task-finishing' : ''}`}>
      <div className="task-line">
        {unsettled ? <span className="check check-locked" title={UNSETTLED}><Icon name="clock" size={16} /><span className="sr">{UNSETTLED}</span></span>
          : away ? <span className="check check-locked" title={row.task.deletedAt ? 'Deleted' : 'Archived'}><Icon name="inbox" size={16} /><span className="sr">{row.task.deletedAt ? 'Deleted' : 'Archived'}</span></span>
          : row.locked && !settled
          ? <span className="check check-locked" title={row.locked}><Icon name="lock" size={16} /><span className="sr">{row.locked}</span></span>
          : row.occ.status === 'skipped' ? <span className="check check-locked" title="Skipped"><Icon name="repeat" size={16} /><span className="sr">Skipped</span></span>
            : settled && row.sealed ? <span className="check check-sealed" title={row.sealed}><Icon name="check" size={16} /><span className="sr">Finished. {row.sealed}</span></span>
            : <label className="check"><input type="checkbox" checked={settled || finishing} onChange={(e) => void check(e.currentTarget)} aria-label={settled ? `Reopen ${row.title}` : `Finish ${row.title}`} /><span><Icon name="check" size={16} /></span></label>}
        <button type="button" className="task-main" onClick={() => edit(settled ? { kind: 'task', taskId: row.task.id } : { kind: 'row', key: row.key })} disabled={!!row.task.deletedAt}>
          <span className="task-title">{row.priority > 0 && <span className={`flag flag-${row.priority}`} title={PRIORITY[row.priority]}><Icon name="flag" size={15} /><span className="sr">{PRIORITY[row.priority]}. </span></span>}{row.title}</span>
          <span className="task-meta">
            {showDate && !history && <When row={row} />}
            {row.missed > 0 && <span>{row.missed >= MISSED_LIMIT ? `${MISSED_LIMIT}+` : row.missed} more {row.missed === 1 ? 'date' : 'dates'} since</span>}
            {row.task.recurrence && !history && <span className="with-icon"><Icon name="repeat" size={14} />{describeRule(row.task.recurrence, { short: true })}</span>}
            {history && <span>{row.occ.status === 'skipped' ? 'Skipped' : 'Finished'} {new Date(row.occ.settledAt ?? now).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: space.zone })}</span>}
            {showList && row.list ? <span className={`with-icon tone-${row.list.color}`}><Icon name={row.list.icon} size={14} />{row.list.name}</span> : showList && row.listName && <span>{row.listName}</span>}
            {row.tags.map((t) => <span key={t}>#{t}</span>)}
          </span>
        </button>
        {row.subtasks.length > 0 && !settled && <button type="button" className="steps-button" aria-expanded={steps} onClick={() => setSteps(!steps)}><Icon name="steps" size={16} />{stepsDone}/{row.subtasks.length}<span className="sr"> steps done. {steps ? 'Hide' : 'Show'} steps</span></button>}
        {shared && name && <span className={`person ${who === me ? 'person-me' : ''}`} title={settled ? `Finished by ${name}` : `Assigned to ${name}`}>{name.slice(0, 2)}<span className="sr">, {settled ? 'finished by' : 'assigned to'} {name}</span></span>}
        {(!row.task.deletedAt || !refusal('edit', row.whole)) && <Menu label={`Actions for ${row.title}`} items={rowMenu(row, app)}><Icon name="more" /></Menu>}
      </div>
      {steps && !settled && (
        <ul className="steps">
          {row.subtasks.map((x) => <li key={x.id}><label><input type="checkbox" checked={row.occ.doneSubtasks.includes(x.id)} disabled={!!row.locked || unsettled} onChange={(e) => { const done = e.target.checked; void attempt(() => s.tasks.setStep(me, row.key, x.id, done)); }} /><span>{x.title}</span></label></li>)}
        </ul>
      )}
    </li>
  );
}

export function ProjectedRow({ p }: { p: ProjectedDate }) {
  const { edit } = useApp();
  return (
    <li className="task task-projected">
      <div className="task-line">
        <span className="check check-locked"><Icon name="repeat" size={16} /></span>
        <button type="button" className="task-main" onClick={() => edit({ kind: 'task', taskId: p.task.id })}>
          <span className="task-title">{p.task.title}</span>
          <span className="task-meta">{p.time && <span>{formatTime(p.time)}</span>}<span>{describeRule(p.task.recurrence!, { short: true })}</span></span>
        </button>
      </div>
    </li>
  );
}

export function Section({ title, icon, count, tone = 'forest', children, collapsible = false, open = true }: { title: string; icon?: IconName; count?: number; tone?: string; children: ReactNode; collapsible?: boolean; open?: boolean }) {
  // Starts open or closed, then stays however the person leaves it.
  const [first] = useState(open);
  const head = <>{icon && <Icon name={icon} size={18} />}<h2>{title}</h2>{count !== undefined && <span className="count">{count}</span>}</>;
  if (collapsible) return <details className={`section tone-${tone}`} open={first}><summary className="section-head">{head}<Icon name="down" size={18} /></summary><ul className="tasks">{children}</ul></details>;
  return <section className={`section tone-${tone}`}><div className="section-head">{head}</div><ul className="tasks">{children}</ul></section>;
}

/**
 * One-line task entry. It reads dates, times, and repeats from the text, and
 * shows exactly what it understood before anything is saved.
 */
export function QuickAdd({ defaults = {}, where }: { defaults?: Partial<TaskDraft>; where: string }) {
  const { s, me, space, today, user, attempt, toast, edit, setSpace, link } = useApp();
  const [text, setText] = useState(() => (link?.typed.get(`quick:${where}`) as string | undefined) ?? '');
  const [literal, setLiteral] = useState(false);
  const [saving, setSaving] = useState(false);
  // Set while the box shows a task that is being saved. Typing starts the next task and lets go of it.
  const sent = useRef<object | null>(null);
  const [sentId, setSentId] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();
  // Kept in this tab until it is on its way. From then on it is among the waiting changes.
  useEffect(() => { link?.typed.set(`quick:${where}`, (!saving && text) || null); }, [link, where, text, saving]);
  const read = useMemo(() => parseQuickAdd(text, today), [text, today]);
  const smart = read.understood && !literal;
  const draft: TaskDraft = useMemo(() => {
    const base = { ...emptyDraft(user.timezone), ...defaults };
    if (!smart) return { ...base, title: text.trim() };
    return { ...base, title: read.title, tags: read.tags, priority: read.priority, recurrence: read.recurrence, dueDate: read.dueDate ?? base.dueDate, dueTime: read.dueTime };
  }, [text, read, smart, defaults, user.timezone]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      if (e.key !== 'n' || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]') || el?.matches('input:not([type=checkbox]):not([type=radio]), textarea, select')) return;
      e.preventDefault();
      input.current?.focus();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);

  const clear = useCallback(() => { setText(''); setLiteral(false); }, []);
  const letGo = useCallback(() => {
    if (!sent.current) return;
    sent.current = null;
    flushSync(() => { setSaving(false); clear(); });
  }, [clear]);
  // Without an answer the change moves to the top of the page, and the box is free for the next one.
  const adrift = saving && !!link?.unsettled.has(`task:${sentId}`);
  useEffect(() => { if (adrift) { sent.current = null; setSaving(false); clear(); } }, [adrift, clear]);
  useEffect(() => {
    const box = input.current!;
    // This runs before the browser changes the box, so what is typed or pasted starts afresh wherever the cursor was.
    const before = (e: InputEvent) => {
      if (!sent.current || e.inputType === 'insertLineBreak') return;
      if (!e.inputType.startsWith('insert')) return e.preventDefault();
      letGo();
      // Safari drops the letter when the box changes under it, so put it in here, as typing that Undo can take back.
      if (!e.cancelable || !e.data) return;
      e.preventDefault();
      const next = e.data.replace(/[\r\n]+/g, ' ').slice(0, box.maxLength);
      if (!document.execCommand('insertText', false, next)) setText(next);
    };
    // An input method must find the box empty before it starts to compose. 229 is the key code it sends.
    const compose = (e: KeyboardEvent) => { if (e.keyCode === 229) letGo(); };
    box.addEventListener('beforeinput', before);
    box.addEventListener('keydown', compose);
    return () => { box.removeEventListener('beforeinput', before); box.removeEventListener('keydown', compose); };
  }, [letGo]);
  const submit = async () => {
    if (!text.trim() || sent.current) return;
    // The text stays until the task is stored. A failed save leaves it ready to try again.
    const mine = {};
    sent.current = mine;
    setSaving(true);
    const id = crypto.randomUUID();
    setSentId(id);
    let known = false;
    const saved = await attempt(() => s.tasks.create(me, space.space.id, draft, id).catch((e: unknown) => {
      known = decided(e);
      // Only a server says this: it worked out another date. The editor shows it and saves with it.
      if (e instanceof DomainError && e.code === 'stale' && e.details.shown) edit({ kind: 'new', draft, onSaved: clear, shown: e.details.shown as EditTarget['shown'] });
      throw e;
    }));
    const here = sent.current === mine && !!input.current;
    // The box empties before the next key can reach it. Otherwise a fast second Enter would add the task again.
    if (here) { flushSync(() => { setSaving(false); if (saved || known) clear(); }); sent.current = null; }
    if (known) return;
    if (!saved) {
      // The box is gone or holds the next task, so hand the text back another way.
      if (!here) toast(`“${draft.title}” was not added.`, { tone: 'error', stay: true, action: { label: 'Open it', run: () => { setSpace(space.space.id); edit({ kind: 'new', draft, only: true, spaceId: space.space.id }); } } });
      return;
    }
    const date = draft.recurrence ? previewDates(draft.recurrence, 1)[0] : draft.dueDate;
    if ((date ?? null) !== (defaults.dueDate ?? null)) toast(date ? `Added for ${relativeDay(date, today) === 'Today' ? 'today' : formatShort(date, today)}.` : 'Added to your inbox.');
  };

  return (
    <form className="quick" aria-busy={saving} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <div className="quick-line">
        <Icon name="plus" />
        <input ref={input} value={text} onChange={(e) => { sent.current = null; setSaving(false); setText(e.target.value); }} onKeyDown={(e) => { if (e.key === 'Escape' && !sent.current) { clear(); input.current?.blur(); } }} placeholder={`Add a task ${where}`} aria-label={`Add a task ${where}`} aria-describedby={text ? hintId : undefined} maxLength={400} enterKeyHint="done" autoComplete="off" />
        {text.trim() && <><button type="button" className="button quiet quick-details" aria-label="Add details" onClick={() => { if (!sent.current) edit({ kind: 'new', draft, onSaved: clear }); }}><Icon name="settings" size={18} /><span>Details</span></button><button type="submit" className="button primary">Add</button></>}
      </div>
      {text.trim() && (
        <div className="quick-read" id={hintId}>
          {smart && <span className="quick-title">{draft.title || 'Add a name for this task'}</span>}
          {draft.recurrence
            ? <span className="with-icon"><Icon name="repeat" size={15} />{describeRule(draft.recurrence)}</span>
            : <span className="with-icon"><Icon name="today" size={15} />{draft.dueDate ? exactDay(draft.dueDate, today) : 'No date'}</span>}
          {draft.dueTime && <span className="with-icon"><Icon name="clock" size={15} />{formatTime(draft.dueTime)}</span>}
          {draft.priority > 0 && <span>{PRIORITY[draft.priority]}</span>}
          {draft.tags.map((t) => <span key={t}>#{t}</span>)}
          {draft.recurrence && <span className="quick-dates">Next: {previewDates(draft.recurrence, 3).map((d) => formatWithYear(d).replace(/^\w+, /, '')).join('; ')}</span>}
          {!literal && read.problems.map((p) => <span key={p.phrase} className="quick-problem">“{p.phrase}” stays in the name. {p.why}</span>)}
          {read.understood && <button type="button" className="text-button" onClick={() => setLiteral(!literal)}>{literal ? 'Read dates from the text' : 'Keep the text as typed'}</button>}
        </div>
      )}
    </form>
  );
}
