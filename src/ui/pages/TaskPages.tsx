import { useMemo, useRef, useEffect, useState, type ReactNode } from 'react';
import { addDays, formatLong, relativeDay } from '../../domain/dates.ts';
import { LIST_COLORS, LIST_ICONS, type TaskList } from '../../domain/types.ts';
import { applyFilter, archivedRows, deletedRows, historyRows, NO_FILTER, openRows, settledDate, sortRows, todayView, upcomingView, type TaskFilter, type TaskSort, type TaskRow as Row } from '../../domain/views.ts';
import { Icon } from '../components/Icon.tsx';
import { Choice, Dialog, Empty, Field, Menu } from '../components/kit.tsx';
import { PageHead } from '../components/Shell.tsx';
import { ProjectedRow, QuickAdd, Section, TaskRow } from '../components/Tasks.tsx';
import { go, href, useRoute } from '../router.ts';
import { useOlder } from '../older.ts';
import { useApp } from '../state.tsx';

const NONE = {};

export function TodayPage() {
  const { space, today, me } = useApp();
  const shared = space.members.length > 1;
  const [who, setWho] = useState<'all' | 'mine'>(() => (localStorage.getItem('questkeep.who') === 'mine' ? 'mine' : 'all'));
  const all = useMemo(() => todayView(space, today), [space, today]);
  // "Mine" keeps what is assigned to me and what nobody has taken, so shared chores do not go unseen.
  const mine = (rows: Row[]) => (shared && who === 'mine' ? rows.filter((r) => !r.assigneeId || r.assigneeId === me) : rows);
  const view = { overdue: mine(all.overdue), due: mine(all.due), done: shared && who === 'mine' ? all.done.filter((r) => r.occ.settledBy === me) : all.done };
  const defaults = useMemo(() => ({ dueDate: today }), [today]);
  const groups = [...space.lists.map((l) => ({ list: l as TaskList | null, rows: view.due.filter((r) => r.list?.id === l.id) })), { list: null, rows: view.due.filter((r) => !r.list) }].filter((g) => g.rows.length);
  const clear = !view.overdue.length && !view.due.length;
  return (
    <>
      <PageHead title="Today" sub={formatLong(today, today)} figure />
      <QuickAdd where="for today" defaults={defaults} />
      {shared && <div className="whose"><Choice label="Show" hideLabel value={who} options={[{ id: 'all', name: 'Everyone’s' }, { id: 'mine', name: 'Mine and unassigned' }]} onChange={(v) => { localStorage.setItem('questkeep.who', v); setWho(v); }} /></div>}
      {view.overdue.length > 0 && <Section title="Overdue" icon="clock" tone="late" count={view.overdue.length}>{view.overdue.map((r) => <TaskRow key={r.key} row={r} showList />)}</Section>}
      {groups.map((g) => <Section key={g.list?.id ?? 'none'} title={g.list?.name ?? 'Inbox'} icon={g.list?.icon ?? 'inbox'} tone={g.list?.color} count={g.rows.length}>{g.rows.map((r) => <TaskRow key={r.key} row={r} showDate={!!r.due?.time} />)}</Section>)}
      {clear && (view.done.length
        ? <Empty title="That is everything for today." action={<a className="button" href={href('upcoming')}>See what is coming up</a>} />
        : <Empty title="Nothing is due today." action={<a className="button" href={href('upcoming')}>See what is coming up</a>}>Add something above, or leave the day open.</Empty>)}
      {view.done.length > 0 && <Section title="Finished today" icon="done" count={view.done.length} collapsible open={view.done.length < 4}>{view.done.map((r) => <TaskRow key={r.key} row={r} history showList />)}</Section>}
    </>
  );
}

export function UpcomingPage() {
  const { space, today } = useApp();
  const [days, setDays] = useState(14);
  const view = useMemo(() => upcomingView(space, today, days), [space, today, days]);
  const tomorrow = addDays(today, 1);
  const defaults = useMemo(() => ({ dueDate: tomorrow }), [tomorrow]);
  return (
    <>
      <PageHead title="Upcoming" sub={`The next ${days / 7} weeks`} />
      <QuickAdd where="for tomorrow" defaults={defaults} />
      {view.days.length === 0 && <Empty title="Nothing scheduled in this stretch.">Tasks with a due date show up here, grouped by day.</Empty>}
      {view.days.map((d) => (
        <Section key={d.date} title={relativeDay(d.date, today) === 'Tomorrow' ? `Tomorrow, ${formatLong(d.date, today)}` : formatLong(d.date, today)} count={d.rows.length + d.projected.length} tone="plain">
          {d.rows.map((r) => <TaskRow key={r.key} row={r} showDate={!!r.due?.time} showList />)}
          {d.projected.map((p) => <ProjectedRow key={`${p.task.id}${p.date}`} p={p} />)}
        </Section>
      ))}
      {view.later.length > 0 && <Section title="Later" count={view.later.length} tone="plain">{view.later.map((r) => <TaskRow key={r.key} row={r} showList />)}</Section>}
      {days < 84 && <button type="button" className="button wide" onClick={() => setDays(days + 14)}>Show two more weeks</button>}
    </>
  );
}

export function InboxPage() {
  const { space, today } = useApp();
  const rows = openRows(space, today).filter((r) => !r.list);
  return (
    <>
      <PageHead title="Inbox" sub="Tasks without a list" />
      <QuickAdd where="to the inbox" defaults={NONE} />
      {rows.length ? <ul className="tasks loose">{rows.map((r) => <TaskRow key={r.key} row={r} />)}</ul>
        : <Empty title="Your inbox is empty.">Anything you add without choosing a list waits here until you sort it.</Empty>}
    </>
  );
}

function ListDialog({ list, onClose }: { list: TaskList | null; onClose: () => void }) {
  const { s, me, space, attempt } = useApp();
  const [name, setName] = useState(list?.name ?? '');
  const [color, setColor] = useState<TaskList['color']>(list?.color ?? 'forest');
  const [icon, setIcon] = useState<TaskList['icon']>(list?.icon ?? 'leaf');
  return (
    <Dialog title={list ? 'Edit list' : 'New list'} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void attempt(() => s.people.saveList(me, space.space.id, { ...(list ? { id: list.id } : {}), name, color, icon })).then((l) => { if (l) { onClose(); go('list', l.id); } }); }}>
        <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required autoFocus /></Field>
        <fieldset className="swatches"><legend>Color</legend>{LIST_COLORS.map((c) => <label key={c} className={`tone-${c}`}><input type="radio" name="color" aria-label={c} checked={c === color} onChange={() => setColor(c)} /><span /></label>)}</fieldset>
        <fieldset className={`icon-picks tone-${color}`}><legend>Icon</legend>{LIST_ICONS.map((i) => <label key={i}><input type="radio" name="icon" aria-label={i} checked={i === icon} onChange={() => setIcon(i)} /><span><Icon name={i} /></span></label>)}</fieldset>
        <div className="actions"><button type="button" className="button" onClick={onClose}>Cancel</button><button type="submit" className="button primary">{list ? 'Save' : 'Create list'}</button></div>
      </form>
    </Dialog>
  );
}

export function ListsPage() {
  const { space, today } = useApp();
  const [adding, setAdding] = useState(false);
  const rows = openRows(space, today);
  const link = (page: string, name: string, icon: 'inbox' | 'upcoming' | 'all' | 'done', n?: number) => <li><a className="list-link" href={href(page)}><Icon name={icon} /><span>{name}</span>{n !== undefined && <small>{n}</small>}</a></li>;
  return (
    <>
      <PageHead title="Lists" sub={space.space.name} />
      <ul className="list-links phone-only">
        {link('inbox', 'Inbox', 'inbox', rows.filter((r) => !r.list).length)}{link('upcoming', 'Upcoming', 'upcoming')}{link('all', 'All tasks', 'all', rows.length)}{link('completed', 'Completed', 'done')}
      </ul>
      {space.lists.length ? (
        <ul className="list-links">
          {space.lists.map((l) => {
            const mine = rows.filter((r) => r.list?.id === l.id);
            const late = mine.filter((r) => r.overdue).length;
            return <li key={l.id}><a className={`list-link tone-${l.color}`} href={href('list', l.id)}><Icon name={l.icon} /><span>{l.name}</span>{late > 0 && <em>{late} overdue</em>}<small>{mine.length}</small></a></li>;
          })}
        </ul>
      ) : <Empty title="No lists yet.">Lists keep related tasks together, like errands or a project.</Empty>}
      <button type="button" className="button" onClick={() => setAdding(true)}><Icon name="plus" size={18} />New list</button>
      {adding && <ListDialog list={null} onClose={() => setAdding(false)} />}
    </>
  );
}

export function ListPage() {
  const { space, today, s, me, attempt, toast } = useApp();
  const { id } = useRoute();
  const [editing, setEditing] = useState(false);
  const list = space.lists.find((l) => l.id === id);
  const defaults = useMemo(() => ({ listId: id }), [id]);
  const { wide } = useOlder({ list: id ?? undefined, enough: (x) => historyRows(x, today).filter((r) => r.list?.id === id).length >= 20 });
  if (!list) return <><PageHead title="List" /><Empty title="That list is not in this space." action={<a className="button" href={href('lists')}>See all lists</a>} /></>;
  const rows = openRows(space, today).filter((r) => r.list?.id === list.id);
  const done = historyRows(wide, today).filter((r) => r.list?.id === list.id).slice(0, 20);
  return (
    <>
      <PageHead title={list.name}>
        <Menu label={`Actions for ${list.name}`} items={[
          { label: 'Edit list', icon: 'settings', onSelect: () => setEditing(true) },
          ...(space.me.role === 'member' ? [] : [{ label: 'Remove list', icon: 'close' as const, danger: true, onSelect: () => void attempt(async () => { await s.people.removeList(me, list.id); toast(rows.length ? 'List removed. Its tasks moved to your inbox.' : 'List removed.'); go('lists'); }) }]),
        ]}><Icon name="more" /></Menu>
      </PageHead>
      <QuickAdd where={`to ${list.name}`} defaults={defaults} />
      {rows.length ? <ul className="tasks loose">{rows.map((r) => <TaskRow key={r.key} row={r} />)}</ul> : <Empty title="Nothing open in this list." />}
      {done.length > 0 && <Section title="Finished" icon="done" count={done.length} collapsible open={false}>{done.map((r) => <TaskRow key={r.key} row={r} history />)}</Section>}
      {editing && <ListDialog list={list} onClose={() => setEditing(false)} />}
    </>
  );
}

export function AllPage() {
  const { space, today, me } = useApp();
  const [f, setF] = useState<TaskFilter>(NO_FILTER);
  const [state, setState] = useState<'open' | 'archived' | 'deleted'>('open');
  const [sort, setSort] = useState<TaskSort>('due');
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => { if (sessionStorage.getItem('questkeep.search')) { sessionStorage.removeItem('questkeep.search'); search.current?.focus(); } }, []);
  const base = useMemo(() => (state === 'open' ? openRows : state === 'archived' ? archivedRows : deletedRows)(space, today), [state, space, today]);
  const rows = sortRows(applyFilter(base, f, me), sort);
  const tags = [...new Set(base.flatMap((r) => r.tags))].sort();
  const active = JSON.stringify(f) !== JSON.stringify(NO_FILTER);
  const set = (p: Partial<TaskFilter>) => setF({ ...f, ...p });
  return (
    <>
      <PageHead title="All tasks" />
      <div className="filters" role="search">
        <label className="search"><Icon name="search" /><input ref={search} type="search" placeholder="Search names, notes, steps, and tags" aria-label="Search tasks" value={f.text} onChange={(e) => set({ text: e.target.value })} /></label>
        <select aria-label="Status" value={state} onChange={(e) => setState(e.target.value as 'open')}><option value="open">Open</option><option value="archived">Archived</option><option value="deleted">Deleted</option></select>
        <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as TaskSort)}><option value="due">Due soonest</option><option value="priority">Highest priority</option><option value="title">Name</option><option value="newest">Newest first</option></select>
        <select aria-label="List" value={f.listId} onChange={(e) => set({ listId: e.target.value })}><option value="all">Any list</option><option value="none">Inbox</option>{space.lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
        <select aria-label="Priority" value={f.priority} onChange={(e) => set({ priority: Number(e.target.value) as 0 })}><option value={0}>Any priority</option><option value={3}>High</option><option value={2}>Medium</option><option value={1}>Low</option></select>
        {tags.length > 0 && <select aria-label="Tag" value={f.tag ?? ''} onChange={(e) => set({ tag: e.target.value || null })}><option value="">Any tag</option>{tags.map((t) => <option key={t} value={t}>#{t}</option>)}</select>}
        {space.members.length > 1 && <select aria-label="Assigned to" value={f.who} onChange={(e) => set({ who: e.target.value as 'me' })}><option value="anyone">Anyone</option><option value="me">Assigned to me</option><option value="unassigned">Unassigned</option></select>}
        <label className="check-label"><input type="checkbox" checked={f.repeating} onChange={(e) => set({ repeating: e.target.checked })} /> Repeating</label>
      </div>
      <p className="hint" role="status">{rows.length} {rows.length === 1 ? 'task' : 'tasks'}{active && <> <button type="button" className="text-button" onClick={() => setF(NO_FILTER)}>Clear filters</button></>}</p>
      {rows.length ? <ul className="tasks loose">{rows.map((r) => <TaskRow key={r.key} row={r} showList />)}</ul>
        : <Empty title={active ? 'No tasks match.' : state === 'archived' ? 'Nothing archived.' : state === 'deleted' ? 'Nothing deleted.' : 'No open tasks.'}>{active ? 'Try fewer filters or a shorter search.' : state === 'archived' ? 'Archive a task to put it away without losing its history.' : state === 'deleted' ? 'Deleted tasks wait here in case you want one back.' : undefined}</Empty>}
    </>
  );
}

export function CompletedPage() {
  const { space, today } = useApp();
  const [limit, setLimit] = useState(40);
  const { wide, more, busy, load } = useOlder({ enough: (x) => historyRows(x, today).length > 0 });
  const all = useMemo(() => historyRows(wide, today), [wide, today]);
  const byDay: [string, Row[]][] = [];
  for (const r of all.slice(0, limit)) {
    const d = settledDate(r, space.zone)!;
    if (byDay.at(-1)?.[0] === d) byDay.at(-1)![1].push(r); else byDay.push([d, [r]]);
  }
  let body: ReactNode = byDay.map(([d, rows]) => <Section key={d} title={['Today', 'Yesterday'].includes(relativeDay(d, today)) ? relativeDay(d, today) : formatLong(d, today)} tone="plain" count={rows.length}>{rows.map((r) => <TaskRow key={r.key} row={r} history showList />)}</Section>);
  if (!all.length) body = more ? busy ? <p className="hint" role="status">Looking for older ones.</p> : <Empty title="Nothing finished lately." action={<button type="button" className="button" onClick={() => void load()}>Look for older ones</button>} /> : <Empty title="Nothing finished yet.">Finished tasks collect here, and you can reopen them.</Empty>;
  return <><PageHead title="Completed" />{body}{(all.length > limit || (more && all.length > 0)) && <button type="button" className="button wide" disabled={busy} onClick={() => { if (all.length < limit + 60) void load(); setLimit(limit + 60); }}>Show older</button>}</>;
}
