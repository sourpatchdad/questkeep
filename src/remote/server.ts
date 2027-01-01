import type { Clock } from '../domain/clock.ts';
import { DomainError } from '../domain/errors.ts';
import { firstDate, sameRule } from '../domain/recurrence.ts';
import { dueFor, openingDate, settlingDay } from '../domain/schedule.ts';
import type { Id, Task, TaskDraft, TaskOccurrence } from '../domain/types.ts';
import type { SharedServices } from '../services/api.ts';
import type { AppData, Loaded } from '../services/load.ts';
import type { Ask } from './http.ts';
import type { ShownDates } from './kinds.ts';
import type { Outbox } from './outbox.ts';
import { holdLock, saver, type Hold, type Listed } from './saver.ts';
import { dataOf, dateOf, taskOf } from './shapes.ts';
import type * as wire from './wire.ts';

const EVERY = 5_000;
/** With the five seconds between them, a lost connection shows within ten. */
const POLL = 4_000;

export interface Told {
  /** What is on screen is behind. Load again. */
  data(): void;
  /** The connection or the waiting changes are different. */
  status(): void;
  /** The server holds other data than this device last saw. */
  restored(): void;
  /** This person has to sign in again, or reload for a new version. */
  stopped(code: 'signed-out' | 'update-needed', message: string): void;
  /** The server answered, and this person is still signed in. */
  known(): void;
}

export interface Status { connected: boolean; /** When the server last answered, by its own clock. */ heard: number; waiting: Listed[] }

/** Where the server sends the app's own requests when a person is signed in: reads, saves, and a question every few seconds. */
export function connect({ ask: send, session, box, told, hold = holdLock, newId = () => crypto.randomUUID(), sleep = { hidden: () => document.hidden } }: {
  ask: Ask; session: wire.SessionAnswer & { me: wire.Me }; box: Outbox; told: Told; hold?: Hold; newId?: () => string; sleep?: { hidden(): boolean };
}) {
  const who = session.me.id;
  let offset = session.now - Date.now(), heard = session.now, connected = true, over = false;
  let current = session.epoch, loaded = session.epoch, seen = '', last: AppData | null = null;
  // A clock that nobody can set.
  const ticks = () => performance.now();
  /** Until when a load that failed is not tried again, unless the connection was gone in between. */
  let rest = 0;
  // They are signed in, whatever a tab said before.
  box.back(who);
  let timer: ReturnType<typeof setTimeout> | undefined, asking: Promise<void> | null = null, twice = false;
  const clock: Clock = { now: () => Date.now() + offset };
  const ask: Ask = (method, path, how = {}) => send(method, path, { ...how, headers: { 'Questkeep-Person': who, ...how.headers } });

  const setConnected = (on: boolean) => { if (on !== connected) { connected = on; told.status(); } };
  const epochNow = (epoch: string) => { if (epoch !== current) { current = epoch; told.restored(); } };
  const stop = (code: 'signed-out' | 'update-needed' | 'restored', message: string) => {
    if (code === 'restored') void poll();
    else told.stopped(code, message);
  };
  /** Everything that decides whether what is on screen is still right. */
  const mark = ({ now: _, ...c }: wire.Changes) => JSON.stringify([c.epoch, c.me, c.today, Object.entries(c.spaces).sort(), [...c.due].sort()]);

  const save = saver({
    ask, box, who, hold, newId, now: clock.now, loaded: () => loaded, current: () => current, connected: () => connected,
    changed: told.status, saved: told.data, check: () => void poll(), stopped: stop,
  });

  async function once(): Promise<void> {
    const before = Date.now(), r = await ask<wire.Changes>('GET', '/changes', { within: POLL });
    if (over) return;
    if (r.got === 'nothing') return setConnected(false);
    if (r.got === 'refusal') { setConnected(true); if (r.code === 'signed-out' || r.code === 'update-needed') stop(r.code, r.message); return; }
    told.known();
    offset = r.value.now - Math.round((before + Date.now()) / 2);
    heard = r.value.now;
    const back = !connected;
    setConnected(true);
    epochNow(r.value.epoch);
    if ((mark(r.value) !== seen && ticks() >= rest) || back) told.data();
    save.tick();
    // Also when nothing moved: a change that waits long enough gets another button.
    told.status();
  }

  /** Ask now. Asking while a question is out asks once more after it, because its answer may be from before. */
  function poll(): Promise<void> {
    if (asking) { twice = true; return asking; }
    clearTimeout(timer);
    asking = once().catch((e: unknown) => { console.error(e); }).then(() => {
      asking = null;
      if (over) return;
      if (twice) { twice = false; void poll(); return; }
      // A hidden page has nothing to keep fresh. It still finds out about changes that wait.
      timer = setTimeout(() => void (sleep.hidden() && !box.of(who).some((w) => w.step === 'asking') ? wait() : poll()), EVERY);
    });
    return asking;
  }
  const wait = () => { if (!over) timer = setTimeout(() => void (sleep.hidden() ? wait() : poll()), EVERY); };

  /** What the form showed about dates, worked out the way the screen does. The server compares before it saves. */
  const shownFor = (d: TaskDraft, date: string | null): ShownDates => {
    const zone = last!.user.timezone, time = date ? d.dueTime : null;
    const here = time && d.timezone !== zone ? dueFor(zone, d.timezone, date, time) : null;
    return { date, here: here && { date: here.date, time: here.time! } };
  };

  const page = async (path: string) => {
    const r = await ask<wire.History>('GET', path);
    if (r.got === 'answer') {
      const dates = r.value.occurrences.map(dateOf), tasks = r.value.tasks.map(taskOf);
      for (const o of dates) older.dates.set(o.id, o);
      for (const t of tasks) older.tasks.set(t.id, t);
      return { dates, tasks, before: r.value.before };
    }
    if (r.got === 'refusal' && r.code === 'signed-out') stop('signed-out', r.message);
    else if (r.got === 'nothing') void poll();
    throw new DomainError('offline', r.got === 'refusal' ? r.message : 'Older dates could not be read. Try again in a moment.');
  };

  /** Dates from older pages, so one can be reopened from there. */
  const older = { dates: new Map<Id, TaskOccurrence>(), tasks: new Map<Id, Task>() };
  /** Invitations for this person, and those that wait in the open space. */
  let asked: { received: readonly wire.Invitation[]; sent: readonly wire.Invited[] } = { received: [], sent: [] };
  const taskAt = (id: Id) => last?.space.tasks.find((t) => t.id === id) ?? older.tasks.get(id);
  /** The date, its task, and its name, for saying what a change was. */
  const dateAt = (id: Id, version?: number) => {
    const occ = last?.space.occurrences.find((o) => o.id === id) ?? older.dates.get(id), task = occ && taskAt(occ.taskId);
    if (!occ || !task) throw new DomainError('not-found', 'That date is no longer on the schedule.');
    return { date: id, task: task.id, title: occ.record?.title ?? occ.override?.title ?? task.title, version: version ?? occ.version };
  };
  const named = (id: Id) => ({ task: id, title: taskAt(id)?.title ?? 'A task' });
  /** Spaces this device left or deleted, so it does not tell the person their own news. */
  const left = new Set<Id>();
  const nameOf = (person: Id) => last?.space.members.find((m) => m.userId === person)?.name ?? 'Someone';
  const spaceName = (id: Id) => last?.spaces.find((x) => x.id === id)?.name ?? 'a space';
  const going = async (id: Id, work: () => Promise<void>) => { left.add(id); try { await work(); } catch (e) { left.delete(id); throw e; } };

  const services: SharedServices = {
    clock,
    session: {
      async load(space): Promise<Loaded> {
        const r = await ask<wire.State>('GET', `/state${space ? `?space=${encodeURIComponent(space)}` : ''}`);
        if (r.got === 'answer') {
          // The space this device showed last may be gone, or may never have been this person's.
          loaded = r.value.changes.epoch;
          seen = mark(r.value.changes);
          epochNow(loaded);
          last = dataOf(r.value);
          asked = { received: r.value.invitations, sent: r.value.space.invited };
          return { state: 'ready', data: last };
        }
        if (r.got === 'refusal' && r.code !== 'signed-out' && r.code !== 'update-needed' && space) return this.load(null);
        if (r.got === 'refusal' && (r.code === 'signed-out' || r.code === 'update-needed')) stop(r.code, r.message);
        seen = '';
        rest = ticks() + EVERY;
        void poll();
        // What was loaded before stays on screen, with a line that says it may be old.
        if (last) return { state: 'ready', data: last };
        throw new DomainError('offline', 'The server did not answer.');
      },
    },
    tasks: {
      async create(_me, space, draft, id = newId(), shown, sent) {
        const date = draft.recurrence ? firstDate(draft.recurrence) : draft.dueDate;
        return (await save.save('add', { space, id, draft, shown: shown ?? shownFor(draft, date) }, undefined, sent)).task;
      },
      async update(_me, id, draft, { scope = 'series', expect, sent } = {}) {
        const task = taskAt(id), dates = last!.space.occurrences.filter((o) => o.taskId === id), open = dates.find((o) => o.status === 'open');
        if (!task) throw new DomainError('not-found', 'That task no longer exists.');
        const seenOpen = expect && 'open' in expect ? expect.open ?? null : open ? { id: open.id, version: open.version } : null;
        const changed = scope === 'series' && !sameRule(task.recurrence, draft.recurrence), settled = dates.filter((o) => o.status !== 'open');
        const begins = () => (draft.recurrence ? openingDate(draft.recurrence, settled, settlingDay(draft, last!.user, clock.now()), last!.user.timezone) : draft.dueDate);
        const shown = expect?.shown ?? (changed ? shownFor(draft, begins()) : undefined);
        return save.save('edit', { task: id, was: task.title, draft, scope, expect: { task: expect?.task ?? task.version, occurrence: seenOpen }, ...(shown ? { shown } : {}) }, expect?.epoch, sent);
      },
      complete: async (_me, id, version) => save.save('finish', dateAt(id, version)),
      skip: async (_me, id, version) => save.save('skip', dateAt(id, version)),
      reopen: async (_me, id) => save.save('reopen', dateAt(id)),
      reschedule: async (_me, id, to, time, version) => save.save('move', { ...dateAt(id, version), to, time: to && (time === undefined ? last?.space.occurrences.find((o) => o.id === id)?.dueTime ?? null : time) }),
      claim: async (_me, id, take) => save.save('claim', { ...dateAt(id), take }),
      async setStep(_me, id, step, done) {
        const at = dateAt(id), occ = last!.space.occurrences.find((o) => o.id === id)!;
        const name = (occ.override?.subtasks ?? taskAt(at.task)!.subtasks).find((x) => x.id === step)?.title ?? 'a step';
        return save.save('step', { ...at, step, done, name });
      },
      duplicate: async (_me, id) => save.save('copy', named(id)),
      setState: async (_me, id, state) => save.save('put', { ...named(id), state }),
      history: (space, { before, query, list } = {}) => {
        const q = new URLSearchParams({ ...(before ? { before } : {}), ...(query ? { query } : {}), ...(list ? { list } : {}) }).toString();
        return page(`/spaces/${encodeURIComponent(space)}/history${q && `?${q}`}`);
      },
    },
    people: {
      updateSettings: async (_me, { name, timezone, ...settings }) =>
        save.save('me', { patch: { ...(name === undefined ? {} : { name }), ...(timezone === undefined ? {} : { timezone }), ...(Object.keys(settings).length ? { settings } : {}) } }),
      saveCharacter: async (_me, { name, pronouns, appearance }) => save.save('character', { name, pronouns, appearance }),
      saveLook: async (_me, name, items) => save.save('look', { name, items, had: last?.character?.looks.map((l) => l.id) ?? [] }),
      removeLook: async (_me, id) => save.save('unlook', { id, name: last?.character?.looks.find((l) => l.id === id)?.name ?? 'A look' }),
      updateSpace: async (_me, space, patch) => save.save('space', { space, patch }),
      saveList: async (_me, space, { id = null, name, color, icon }) => save.save('list', { space, id, name, color, icon, had: last?.space.lists.map((l) => l.id) ?? [] }),
      removeList: async (_me, id) => save.save('unlist', { ...(last ? { space: last.space.space.id } : {}), id, name: last?.space.lists.find((l) => l.id === id)?.name ?? 'A list' }),
      createSpace: async (_me, { name, kind, plain }) => save.save('open', { name, kind, plain, had: last?.spaces.map((x) => x.id) ?? [] }),
      setRole: async (_me, space, person, role) => save.save('role', { space, person, name: nameOf(person), role }),
      removeMember: async (_me, space, person) => {
        const me = person === who, work = () => save.save('part', { space, in: spaceName(space), person, name: nameOf(person), me });
        return me ? going(space, work) : work();
      },
      // Nobody sees another person's character on the server yet, so there is nothing to choose.
      updateSharing: () => Promise.reject(new DomainError('forbidden', 'Showing your character to others comes in a later version.')),
    },
    shop: {
      buy: async (_me, item, _request, { use = false } = {}) => save.save('buy', { item, use }),
      equip: async (_me, item, slot) => save.save('wear', { slot, item }),
      unequip: async (_me, slot) => { await save.save('wear', { slot, item: null }); },
      wearLook: async (_me, items) => save.save('outfit', { items }),
      setPlaced: async (_me, item, on) => save.save('place', { item, on }),
      namePet: async (_me, item, name) => save.save('petname', { item, name }),
      chooseCoat: async (_me, item, coat) => save.save('coat', { item, coat }),
    },
    reminders: {
      due: async () => last?.reminders ?? [],
      snooze: async (_me, date, how) => save.save('snooze', { date, how, title: last?.reminders.find((r) => r.reminder.id === date)?.title ?? 'a task' }),
      dismiss: async (_me, date) => save.save('dismiss', { date, title: last?.reminders.find((r) => r.reminder.id === date)?.title ?? 'a task' }),
    },
  };

  const sharing = {
    asked: () => asked,
    leftHere: (space: Id) => left.has(space),
    invite: async (space: Id, username: string) => save.save('invite', { space, in: spaceName(space), username }),
    cancel: async (space: Id, x: wire.Invited) => save.save('uninvite', { space, id: x.id, username: x.username }),
    answer: async (x: wire.Invitation, accept: boolean) => { left.delete(x.spaceId); return save.save('answer', { id: x.id, space: x.spaceId, name: x.space, accept }); },
    handOver: async (space: Id, person: Id) => save.save('handover', { space, in: spaceName(space), person, name: nameOf(person) }),
    remove: (space: Id) => going(space, () => save.save('close', { space, name: spaceName(space) })),
  };

  return {
    who, ask, services, sharing, saver: save, poll,
    // While connected the time would only make every answer look like news.
    status: (): Status => ({ connected, heard: connected ? 0 : heard, waiting: save.list() }),
    epoch: () => loaded,
    /** The person signed out here. The changes they agreed to lose are removed, and other tabs hear of it. */
    leave(keys: readonly string[]) { save.forget(keys); box.leave(who); },
    /** Another tab changed what is written down, or signed this person out. */
    heard() { if (save.gone()) told.stopped('signed-out', 'You signed out in another tab. Sign in to go on.'); else save.heard(); },
    /** The browser says the network is gone, which is quicker than asking. */
    lost: () => setConnected(false),
    close() { over = true; clearTimeout(timer); save.stop(); },
  };
}
export type Server = ReturnType<typeof connect>;
