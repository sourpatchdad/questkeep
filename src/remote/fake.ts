import { DEFAULT_SETTINGS } from '../data/seed.ts';
import type { TaskDraft } from '../domain/types.ts';
import { emptyDraft } from '../services/tasks.ts';
import type { Answer, Ask } from './http.ts';
import { outbox, type Outbox } from './outbox.ts';
import type { Hold } from './saver.ts';
import { connect, type Told } from './server.ts';
import type * as wire from './wire.ts';

/*
 * For tests: a small server that keeps the real one's promises about repeats,
 * and a connection that loses, delays, and doubles what goes over it. The real
 * server has its own tests, and the browser tests use it for real.
 */

export const ZONE = 'America/Chicago';
export const START = Date.parse('2027-01-05T15:00:00Z');
const DAY = 24 * 3_600_000;

/**
 * What happens to the next requests that match. `before` never arrives.
 * `after` arrives and its answer is lost. `late` gives no answer and arrives
 * when the test says so. `error` is a server error with nothing saved, and
 * `error-after` one that comes once it is saved.
 */
export type Fault = 'before' | 'after' | 'late' | 'error' | 'error-after';

export class FakeServer {
  epoch = 'epoch-1';
  person = 'robin';
  tasks = new Map<string, wire.WholeTask>();
  settings: { name: string; [k: string]: unknown } = { name: 'Robin' };
  owned: string[] = [];
  coins = 100;
  rev = 1;
  requests = new Map<string, { person: string; stopped?: true; answer?: unknown }>();
  /** Every write that arrived, by request id. */
  arrived: string[] = [];
  /** Every write that changed something. */
  acted: string[] = [];
  faults: { match: RegExp; fault: Fault }[] = [];
  held: (() => void)[] = [];
  up = true;
  /** Milliseconds each question takes, and each write a third of that. */
  slow = 0;
  /** When each write says it was first sent. */
  firstSent: string[] = [];
  signedOut = false;
  refuseNext: { code: 'stale' | 'slow-down' | 'forbidden'; message: string; details?: Record<string, unknown> } | null = null;
  private n = 0;

  fail(match: RegExp, ...faults: Fault[]) { this.faults.push(...faults.map((fault) => ({ match, fault }))); }
  /** What a restored backup does: older data, another epoch, and no memory of requests it never had. */
  restore(from: Map<string, wire.WholeTask>) { this.tasks = structuredClone(from); this.epoch = `epoch-${++this.n + 1}`; this.requests.clear(); this.rev++; }

  ask: Ask = async <T>(method: string, path: string, how: { body?: unknown; headers?: Record<string, string>; within?: number } = {}): Promise<Answer<T>> => {
    const takes = path === '/changes' ? this.slow : this.slow / 3, within = how.within ?? 10_000;
    // Even a quick answer takes a turn, as it does on a network.
    await (this.slow ? new Promise((r) => { setTimeout(r, Math.min(takes, within)); }) : null);
    if (takes > within) return { got: 'nothing' };
    const name = `${method} ${path}`, i = this.faults.findIndex((f) => f.match.test(name)), fault = i < 0 ? null : this.faults.splice(i, 1)[0]!.fault;
    if (!this.up || fault === 'before' || fault === 'error') return { got: 'nothing' };
    const body = structuredClone(how.body);
    if (fault === 'late') { this.held.push(() => void this.answer(method, path, body, how.headers ?? {})); return { got: 'nothing' }; }
    const r = this.answer(method, path, body, how.headers ?? {}) as Answer<T>;
    return fault ? { got: 'nothing' } : structuredClone(r);
  };
  arrive() { for (const f of this.held.splice(0)) f(); }

  private answer(method: string, path: string, body: unknown, headers: Record<string, string>): Answer<unknown> {
    const no = (code: 'signed-out' | 'restored' | 'too-old' | 'not-found' | 'conflict' | 'stale' | 'slow-down' | 'forbidden', message: string = code, details = {}): Answer<unknown> => ({ got: 'refusal', code, message, details });
    const yes = (value: unknown): Answer<unknown> => ({ got: 'answer', value });
    if (this.signedOut || headers['Questkeep-Person'] !== this.person) return no('signed-out', 'Sign in again.');
    const get = /^\/tasks\/([^/]+)$/.exec(path);
    if (method === 'GET') {
      if (path === '/changes') return yes(this.changes());
      if (path.startsWith('/state')) return yes(this.state());
      return get && this.tasks.has(get[1]!) ? yes(this.tasks.get(get[1]!)) : no('not-found', 'That task no longer exists.');
    }
    const key = headers['Idempotency-Key']!, id = `${this.person} ${key}`;
    if (path !== '/requests/stop') { this.arrived.push(key); this.firstSent.push(headers['Questkeep-First-Sent']!); }
    if (headers['Questkeep-Epoch'] !== this.epoch) return no('restored', 'This server was restored from a backup.');
    if (Date.now() - Number(headers['Questkeep-First-Sent']) > DAY) return no('too-old', 'This change waited too long.');
    const row = this.requests.get(id);
    if (path === '/requests/stop') {
      if (!row) this.requests.set(id, { person: this.person, stopped: true });
      return yes({ saved: !!row && !row.stopped, answer: row?.answer ?? null });
    }
    if (row?.stopped) return no('conflict', 'That request was stopped, so nothing was saved.');
    if (row) return yes(row.answer);
    if (this.refuseNext) { const r = this.refuseNext; this.refuseNext = null; return no(r.code, r.message, r.details); }
    const answer = this.act(method, path, body);
    if (typeof answer === 'string') return no(answer as 'stale');
    this.acted.push(key);
    this.rev++;
    this.requests.set(id, { person: this.person, answer });
    return yes(answer);
  }

  /** Do it, or say why not. */
  private act(method: string, path: string, body: unknown): unknown {
    if (/^\/spaces\/[^/]+\/tasks$/.test(path)) {
      const { id, draft } = body as { id: string; draft: TaskDraft };
      return this.tasks.has(id) ? this.saved(id) : this.add(id, draft);
    }
    const [, what, id, then] = path.split('/') as [string, string, string, string?];
    if (what === 'tasks' && method === 'PATCH') {
      const w = this.tasks.get(id), b = body as { draft: TaskDraft; expect: { task: number } };
      if (!w) return 'not-found';
      if (b.draft.tags.length > 12) return 'invalid';
      if (b.expect.task !== w.task.version) return 'stale';
      Object.assign(w.task, b.draft, { version: w.task.version + 1 });
      return this.saved(id);
    }
    if (what === 'tasks' && then === 'duplicate') { const w = this.tasks.get(id); return w ? this.add(`copy-${++this.n}`, { ...emptyDraft(ZONE), title: w.task.title }) : 'not-found'; }
    if (what === 'dates') {
      const w = [...this.tasks.values()].find((x) => x.dates.some((d) => d.id === id)), d = w?.dates.find((x) => x.id === id);
      if (!w || !d) return 'not-found';
      if (then === 'finish') {
        if (d.status === 'done') return { changed: false, reward: { coins: 0, xp: 0 }, next: null };
        if ((body as { version: number }).version !== d.version) return 'stale';
        Object.assign(d, { status: 'done', settledAt: Date.now(), version: d.version + 1 });
        this.coins += 5;
        return { changed: true, reward: { coins: 5, xp: 5 }, next: null };
      }
      if (then === 'due') { const b = body as { date: string; time: string | null }; Object.assign(d, { dueDate: b.date, dueTime: b.time, version: d.version + 1 }); return this.saved(w.task.id); }
    }
    if (path === '/me/purchases') { const { itemId } = body as { itemId: string }; if (this.owned.includes(itemId)) return 'conflict'; this.owned.push(itemId); this.coins -= 10; return this.state().belongings; }
    if (path === '/me') { Object.assign(this.settings, body); return this.state().me; }
    throw new Error(`The fake server does not know ${method} ${path}`);
  }

  add(id: string, draft: TaskDraft): wire.Saved {
    const task = { ...draft, id, workspaceId: 'home', version: 1, revision: 1, createdBy: this.person, createdAt: Date.now(), updatedAt: Date.now(), archivedAt: null, deletedAt: null } as unknown as wire.TaskAnswer;
    const date = { id: `${id}-1`, taskId: id, workspaceId: 'home', scheduledDate: draft.dueDate, dueDate: draft.dueDate, dueTime: draft.dueTime, status: 'open', settledAt: null, settledBy: null, override: null, doneSubtasks: [], version: 1, revision: 1, position: 1, completions: 0, successorId: null, record: null, dueAt: null } as unknown as wire.DateAnswer;
    this.tasks.set(id, { task, dates: [date] });
    return this.saved(id);
  }
  private saved(id: string): wire.Saved { const w = this.tasks.get(id)!; return { task: w.task, open: w.dates.find((d) => d.status === 'open') ?? null }; }
  get titles() { return [...this.tasks.values()].map((t) => t.task.title); }

  private changes(): wire.Changes { return { epoch: this.epoch, now: Date.now(), today: '2027-01-05', me: this.rev, spaces: { home: this.rev }, due: [] }; }
  me(): wire.Me { return { id: this.person, username: this.person, name: this.settings.name, timezone: ZONE, settings: { ...DEFAULT_SETTINGS }, admin: false }; }
  private state(): wire.State {
    const all = [...this.tasks.values()], space = { id: 'home', name: 'Personal', kind: 'personal', plain: false, createdAt: START }, me = { userId: this.person, name: 'Robin', role: 'owner', shareCharacter: false, shareProgress: false };
    return {
      changes: this.changes(), me: this.me(), character: null, reminders: [], invitations: [], spaces: [{ ...space, role: 'owner', dueToday: 0 }],
      belongings: { wallet: { coins: this.coins, xp: 0 }, equipped: {}, placed: [], inventory: this.owned.map((itemId) => ({ itemId, acquiredAt: START, nickname: null })) },
      space: { space, zone: ZONE, me, members: [me], invited: [], lists: [], tasks: all.map((x) => x.task), occurrences: all.flatMap((x) => x.dates) },
    } as unknown as wire.State;
  }
}

/** Storage and locks that several tabs share, like one browser. */
export function browser() {
  const kept = new Map<string, string>(), locks = new Set<string>();
  const store = {
    get length() { return kept.size; }, key: (i: number) => [...kept.keys()][i] ?? null, getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); }, clear: () => { kept.clear(); },
  } as Storage;
  const hold = (tab: Set<string>): Hold => async (name, work) => {
    if (locks.has(name)) return null;
    locks.add(name);
    tab.add(name);
    try { return await work(); } finally { if (tab.delete(name)) locks.delete(name); }
  };
  return { /** How many changes are written down. */ get left() { return [...kept.keys()].filter((k) => k.startsWith('questkeep.waiting.')).length; }, store, kept, box: outbox(store), hold, release: (tab: Set<string>) => { for (const name of tab) locks.delete(name); tab.clear(); } };
}
export type Browser = ReturnType<typeof browser>;

let keys = 0;
/** One open tab, signed in. */
export async function openTab(server: FakeServer, at: Browser = browser(), told: Partial<Told> = {}, box: Outbox = at.box) {
  const mine = new Set<string>(), heard = { data: 0, restored: 0, stopped: [] as string[] };
  const conn = connect({
    ask: server.ask, session: { me: server.me(), csrf: 'x', epoch: server.epoch, trial: false, now: Date.now() }, box, hold: at.hold(mine), newId: () => `key-${++keys}`, sleep: { hidden: () => false },
    told: { data: () => { heard.data++; }, status: () => undefined, restored: () => { heard.restored++; }, known: () => undefined, stopped: (code) => { heard.stopped.push(code); }, ...told },
  });
  await conn.services.session.load(null);
  void conn.poll();
  return {
    conn, heard, at, s: conn.services, me: server.person,
    list: () => conn.status().waiting,
    /** The page closes without warning. The browser lets go of its locks. */
    crash: () => { conn.close(); at.release(mine); },
  };
}
export const draft = (title: string, more: Partial<TaskDraft> = {}): TaskDraft => ({ ...emptyDraft(ZONE), title, ...more });
