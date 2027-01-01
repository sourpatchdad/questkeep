import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DomainError } from '../domain/errors.ts';
import { browser, draft, FakeServer, openTab, START } from './fake.ts';
import { NOT_CONNECTED } from './saver.ts';

const MINUTE = 60_000, HOUR = 60 * MINUTE;
let server: FakeServer;

beforeEach(() => { vi.useFakeTimers({ now: START }); server = new FakeServer(); });
afterEach(() => { vi.useRealTimers(); });

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** Follow a promise without waiting for it, to see when it settles and how. */
function watch<T>(p: Promise<T>) {
  const w: { state: 'waiting' | 'saved' | 'failed'; value?: T; error?: DomainError } = { state: 'waiting' };
  p.then((value) => { w.state = 'saved'; w.value = value; }, (error: DomainError) => { w.state = 'failed'; w.error = error; });
  return w;
}
const open = async (...a: Parameters<typeof openTab> extends [FakeServer, ...infer R] ? R : never) => { const t = await openTab(server, ...a); await pass(0); return t; };
/** Look at what is there now, and then make the change again over it, the way the page has a person do it. */
const remake = async (t: Awaited<ReturnType<typeof openTab>>, key: string) => t.conn.saver.again(key, (await t.conn.saver.compare(key))!);
const ADD = /POST .*\/tasks$/, FINISH = /finish/, STOP = /stop/;

describe('a save that gets its answer', () => {
  it('is saved once and leaves nothing on the device', async () => {
    const t = await open();
    const w = watch(t.s.tasks.create(t.me, 'home', draft('Water plants')));
    await pass(0);
    expect([w.state, server.titles, t.list(), t.at.left]).toEqual(['saved', ['Water plants'], [], 0]);
    expect(t.heard.data).toBeGreaterThan(0);
  });

  it('is not saved when the first copy is refused, and says why', async () => {
    const t = await open();
    server.refuseNext = { code: 'stale', message: 'Look again.', details: { shown: { date: '2027-01-06', here: null } } };
    const w = watch(t.s.tasks.create(t.me, 'home', draft('Water plants')));
    await pass(0);
    expect([w.state, w.error?.code, w.error?.message, w.error?.details]).toEqual(['failed', 'stale', 'Look again.', { shown: { date: '2027-01-06', here: null } }]);
    expect([server.titles, t.at.left]).toEqual([[], 0]);
  });

  it('is written down before it is sent', async () => {
    const t = await open();
    let kept = -1;
    const real = server.ask;
    server.ask = (m, p, h) => { if (ADD.test(`${m} ${p}`)) kept = t.at.left; return real(m, p, h); };
    // The connection was made with the first `ask`, so open one that uses this.
    const u = await open(t.at);
    await u.s.tasks.create(u.me, 'home', draft('Water plants'));
    expect([kept, server.titles, t.at.left]).toEqual([1, ['Water plants'], 0]);
  });

  it('is not sent when the browser cannot write it down', async () => {
    const t = await open();
    vi.spyOn(t.at.store, 'setItem').mockImplementation(() => { throw new Error('full'); });
    const w = watch(t.s.tasks.create(t.me, 'home', draft('Water plants')));
    await pass(0);
    expect([w.state, w.error?.code, server.arrived]).toEqual(['failed', 'offline', []]);
  });
});

describe('a save that gets no answer', () => {
  it.each([['before', false], ['after', true], ['error', false], ['error-after', true]] as const)('%s: stays unknown, then ends as one task', async (fault, there) => {
    const t = await open();
    server.fail(ADD, fault);
    server.fail(/changes/, 'before');
    const w = watch(t.s.tasks.create(t.me, 'home', draft('Water plants')));
    await pass(0);
    expect(w.state, 'nobody knows yet').toBe('waiting');
    expect(server.titles.length).toBe(there ? 1 : 0);
    expect(t.list()).toMatchObject([{ words: 'Add “Water plants”', step: 'asking', long: false }]);
    await pass(6_000);
    expect([w.state, server.titles, t.list(), server.acted.length]).toEqual(['saved', ['Water plants'], [], 1]);
    expect(new Set(server.arrived).size, 'every copy has the same id').toBe(1);
    expect(new Set(server.firstSent).size, 'and says when the first one left').toBe(1);
  });

  it('pays once for a finish whose answer was lost', async () => {
    const t = await open();
    server.add('a', draft('Run'));
    await t.s.session.load(null);
    server.fail(FINISH, 'after');
    const w = watch(t.s.tasks.complete(t.me, 'a-1'));
    await pass(6_000);
    expect([w.state, w.value?.reward, server.coins, server.acted.length]).toEqual(['saved', { coins: 5, xp: 5 }, 105, 1]);
  });

  it('is asked about again, but not without a pause, while the server keeps failing', async () => {
    const t = await open();
    server.slow = 9;
    server.fail(ADD, ...Array<'error'>(500).fill('error'));
    const w = watch(t.s.tasks.create(t.me, 'home', draft('Water plants')));
    const before = server.faults.length;
    await pass(MINUTE);
    const asked = before - server.faults.length;
    expect(w.state).toBe('waiting');
    expect(asked).toBeGreaterThan(8);
    expect(asked).toBeLessThan(16);
    expect(t.list()).toMatchObject([{ step: 'asking', long: true }]);
  });

  it('is settled after a reload, by the same id', async () => {
    const t = await open();
    server.fail(ADD, 'after');
    server.fail(/changes/, 'before');
    void t.s.tasks.create(t.me, 'home', draft('Water plants'));
    await pass(0);
    t.crash();
    expect(t.at.left).toBe(1);
    const back = await open(t.at);
    await pass(0);
    expect([server.titles, back.list(), t.at.left, server.acted.length]).toEqual([['Water plants'], [], 0, 1]);
  });

  it('is sent after a reload when it never arrived', async () => {
    const t = await open();
    server.up = false;
    void t.s.tasks.create(t.me, 'home', draft('Water plants')).catch(() => undefined);
    await pass(0);
    t.crash();
    server.up = true;
    await open(t.at);
    expect([server.titles, server.acted.length]).toEqual([['Water plants'], 1]);
  });

  it('comes in twice at the same time and still acts once', async () => {
    const t = await open();
    server.fail(ADD, 'late');
    const w = watch(t.s.tasks.create(t.me, 'home', draft('Water plants')));
    await pass(6_000);
    server.arrive();
    await pass(0);
    expect([w.state, server.titles, server.arrived.length, server.acted.length]).toEqual(['saved', ['Water plants'], 2, 1]);
  });
});

describe('a repeat that is refused', () => {
  it('leaves the change to the person, with what the server said', async () => {
    const t = await open();
    server.add('a', draft('Run'));
    await t.s.session.load(null);
    server.fail(/PATCH/, 'before');
    const w = watch(t.s.tasks.update(t.me, 'a', draft('Run far')));
    server.tasks.get('a')!.task.version = 7;
    await pass(6_000);
    expect(w.state).toBe('waiting');
    expect(t.list()).toMatchObject([{ step: 'choose', why: 'refused', said: 'stale' }]);
    expect(server.titles).toEqual(['Run']);
    const look = await t.conn.saver.compare(t.list()[0]!.key);
    expect(look?.rows).toEqual([{ name: 'Name', yours: 'Run far', now: 'Run' }]);
    await remake(t, t.list()[0]!.key);
    await pass(0);
    expect([w.state, server.titles, t.list(), t.at.left]).toEqual(['saved', ['Run far'], [], 0]);
  });

  it('cannot be saved by a late copy once the person made it again', async () => {
    const t = await open();
    server.add('a', draft('Run'));
    await t.s.session.load(null);
    server.fail(/duplicate/, 'late');
    void t.s.tasks.duplicate(t.me, 'a');
    server.refuseNext = { code: 'forbidden', message: 'Not now.' };
    await pass(6_000);
    expect(t.list()).toMatchObject([{ step: 'choose', why: 'refused', said: 'Not now.' }]);
    await remake(t, t.list()[0]!.key);
    server.arrive();
    await pass(0);
    expect(server.titles).toEqual(['Run', 'Run']);
  });

  it('counts as saved when the change turns out to be there', async () => {
    const t = await open();
    server.add('a', draft('Run'));
    await t.s.session.load(null);
    server.fail(FINISH, 'before');
    const w = watch(t.s.tasks.complete(t.me, 'a-1'));
    Object.assign(server.tasks.get('a')!.dates[0]!, { status: 'done', version: 2 });
    server.refuseNext = { code: 'stale', message: 'Changed.' };
    await pass(6_000);
    expect([w.state, w.value?.changed, t.list()]).toEqual(['saved', false, []]);
  });

  it('waits when the server asks it to slow down', async () => {
    const t = await open();
    server.fail(ADD, 'before');
    const w = watch(t.s.tasks.create(t.me, 'home', draft('Water plants')));
    server.refuseNext = { code: 'slow-down', message: 'Wait.' };
    await pass(1_000);
    expect([w.state, t.list()[0]?.step]).toEqual(['waiting', 'asking']);
    await pass(6_000);
    expect([w.state, server.titles]).toEqual(['saved', ['Water plants']]);
  });

  it('waits for the same person to sign in again', async () => {
    const t = await open();
    server.fail(ADD, 'before');
    void t.s.tasks.create(t.me, 'home', draft('Water plants')).catch(() => undefined);
    server.signedOut = true;
    await pass(6_000);
    expect([t.heard.stopped.includes('signed-out'), t.list()[0]?.step]).toEqual([true, 'asking']);
    t.crash();
    server.signedOut = false;
    await open(t.at);
    expect(server.titles).toEqual(['Water plants']);
  });
});

describe('comparing after a minute', () => {
  /** A save the server keeps failing at, long enough that the app offers to compare. */
  async function stuck(fault: 'error' | 'late' = 'error') {
    const t = await open();
    server.add('a', draft('Run'));
    await t.s.session.load(null);
    server.fail(/duplicate/, fault, ...Array<'error'>(100).fill('error'));
    const w = watch(t.s.tasks.duplicate(t.me, 'a'));
    await pass(MINUTE + 5_000);
    expect(t.list()[0]).toMatchObject({ step: 'asking', long: true });
    return { t, w, key: t.list()[0]!.key };
  }

  it('never lets a late first copy double what was made again', async () => {
    const { t, w, key } = await stuck('late');
    const look = await t.conn.saver.compare(key);
    expect(look?.now).toBe('You have one task called “Run”.');
    expect(t.list()).toMatchObject([{ step: 'choose', why: 'stopped' }]);
    server.faults = [];
    await remake(t, key);
    server.arrive();
    await pass(6_000);
    expect([w.state, server.titles, server.acted.length]).toEqual(['saved', ['Run', 'Run'], 1]);
  });

  it('never lets a late copy bring back what the person dropped', async () => {
    const { t, w, key } = await stuck('late');
    await t.conn.saver.compare(key);
    t.conn.saver.drop(key);
    server.arrive();
    await pass(6_000);
    expect([w.state, w.error?.code, server.titles, t.at.left]).toEqual(['failed', 'dropped', ['Run'], 0]);
  });

  it('settles it when the server did save it', async () => {
    const { t, w, key } = await stuck('late');
    server.arrive();
    expect(await t.conn.saver.compare(key)).toBeNull();
    await pass(0);
    expect([w.state, w.value?.title, t.list()]).toEqual(['saved', 'Run', []]);
  });

  it('changes nothing when the server cannot say', async () => {
    const { t, w, key } = await stuck();
    server.fail(STOP, 'before');
    await expect(t.conn.saver.compare(key)).rejects.toMatchObject({ code: 'offline' });
    expect([w.state, t.list()[0]?.step]).toEqual(['waiting', 'asking']);
  });
});

describe('after 24 hours', () => {
  it('is not sent. The person sees what is there and chooses', async () => {
    const t = await open();
    server.fail(ADD, 'before');
    server.up = false;
    void t.s.tasks.create(t.me, 'home', draft('Water plants')).catch(() => undefined);
    await pass(0);
    t.crash();
    await pass(25 * HOUR);
    server.up = true;
    const back = await open(t.at);
    expect([server.titles, server.arrived]).toEqual([[], []]);
    expect(back.list()).toMatchObject([{ step: 'choose', why: 'too-old' }]);
    const key = back.list()[0]!.key;
    await remake(back, key);
    expect([server.titles, back.list(), t.at.left]).toEqual([['Water plants'], [], 0]);
    expect(server.arrived[0], 'it is a new request').not.toBe(key);
  });

  it('is settled when it was saved after all', async () => {
    const t = await open();
    server.fail(ADD, 'after');
    server.fail(/changes/, 'before');
    void t.s.tasks.create(t.me, 'home', draft('Water plants')).catch(() => undefined);
    await pass(0);
    t.crash();
    await pass(25 * HOUR);
    const back = await open(t.at);
    expect([server.titles, back.list(), server.arrived.length]).toEqual([['Water plants'], [], 1]);
  });
});

describe('after a restore', () => {
  it('sends nothing by itself and shows each change', async () => {
    const t = await open();
    const backup = structuredClone(server.tasks);
    server.fail(ADD, 'after');
    server.fail(/changes/, 'before');
    const w = watch(t.s.tasks.create(t.me, 'home', draft('Water plants')));
    await pass(0);
    server.restore(backup);
    const sent = server.arrived.length;
    await pass(30_000);
    expect([w.state, server.titles, server.arrived.length - sent]).toEqual(['waiting', [], 0]);
    expect(t.list()).toMatchObject([{ step: 'choose', why: 'restored' }]);
    expect(t.heard.restored).toBe(1);
    await t.s.session.load(null);
    await remake(t, t.list()[0]!.key);
    await pass(0);
    expect([w.state, server.titles]).toEqual(['saved', ['Water plants']]);
  });

  it('refuses a save meant for the data from before', async () => {
    const t = await open();
    server.add('a', draft('Run'));
    await t.s.session.load(null);
    const epoch = t.conn.epoch();
    server.restore(server.tasks);
    await pass(6_000);
    await t.s.session.load(null);
    const w = watch(t.s.tasks.update(t.me, 'a', draft('Run far'), { expect: { task: 1, open: { id: 'a-1', version: 1 }, epoch } }));
    await pass(0);
    expect([w.state, w.error?.code, server.titles]).toEqual(['failed', 'restored', ['Run']]);
  });
});

describe('making a change again', () => {
  async function waitingForChoice() {
    const t = await open();
    server.up = false;
    void t.s.tasks.create(t.me, 'home', draft('Water plants', { notes: 'Two cups' })).catch(() => undefined);
    await pass(0);
    t.crash();
    await pass(25 * HOUR);
    server.up = true;
    const back = await open(t.at);
    return { back, key: back.list()[0]!.key };
  }

  it('keeps the words when it is refused, and takes the dates the server gave', async () => {
    const { back, key } = await waitingForChoice();
    server.refuseNext = { code: 'stale', message: 'The dates came out differently.', details: { shown: { date: '2027-01-09', here: null } } };
    await expect(remake(back, key)).rejects.toMatchObject({ code: 'stale' });
    expect(back.list()).toMatchObject([{ step: 'choose', why: 'refused', said: 'The dates came out differently.' }]);
    expect(back.list()[0]!.words).toContain('Two cups');
    expect(back.list()[0]!.words).toContain('Jan 9');
    expect(back.at.left).toBe(1);
  });

  it('is unknown again when it gets no answer', async () => {
    const { back, key } = await waitingForChoice();
    server.fail(ADD, 'after');
    server.fail(/changes/, 'before');
    const again = watch(remake(back, key));
    await pass(0);
    expect([again.state, back.list()[0]?.step, back.list().length]).toEqual(['waiting', 'asking', 1]);
    await pass(6_000);
    expect([again.state, server.titles, back.at.left]).toEqual(['saved', ['Water plants'], 0]);
  });

  it('never brings back the one it replaced when the page closes in between', async () => {
    const { back, key } = await waitingForChoice();
    const drop = vi.spyOn(back.at.box, 'drop').mockImplementationOnce(() => undefined);
    server.fail(ADD, 'after');
    server.fail(/changes/, 'before');
    void remake(back, key).catch(() => undefined);
    await pass(0);
    back.crash();
    drop.mockRestore();
    const last = await open(back.at);
    expect([server.titles, last.list(), back.at.left]).toEqual([['Water plants'], [], 0]);
  });

  it('leaves nothing of the earlier tries behind when it takes three', async () => {
    const { back, key } = await waitingForChoice();
    const lose = () => server.fail(ADD, ...Array<'before'>(200).fill('before'));
    lose();
    void remake(back, key).catch(() => undefined);
    await pass(MINUTE + 5_000);
    server.faults = [];
    const second = back.list()[0]!.key;
    expect(second).not.toBe(key);
    const seen = (await back.conn.saver.compare(second))!;
    expect(back.at.left, 'only the latest is written down').toBe(1);
    lose();
    void back.conn.saver.again(second, seen).catch(() => undefined);
    await pass(3_000);
    // What someone agrees to lose is then all there is.
    back.conn.leave(back.conn.saver.all().map((w) => w.key));
    expect(back.at.left).toBe(0);
  });

  it('is offered in one place when it is refused, and what waited for it goes on waiting', async () => {
    const t = await open();
    server.fail(ADD, 'before');
    const first = watch(t.s.tasks.create(t.me, 'home', draft('Water plants')));
    server.refuseNext = { code: 'forbidden', message: 'Not now.' };
    await pass(6_000);
    server.refuseNext = { code: 'forbidden', message: 'Still not.' };
    const again = watch(remake(t, t.list()[0]!.key));
    await pass(100);
    expect([again.state, again.error?.message, first.state]).toEqual(['failed', 'Still not.', 'waiting']);
    expect(t.list()).toMatchObject([{ step: 'choose', said: 'Still not.' }]);
    await remake(t, t.list()[0]!.key);
    await pass(0);
    expect([first.state, server.titles]).toEqual(['saved', ['Water plants']]);
  });

  it('pressed twice makes it once', async () => {
    const { back, key } = await waitingForChoice();
    const seen = (await back.conn.saver.compare(key))!;
    const said = await Promise.all([back.conn.saver.again(key, seen), back.conn.saver.again(key, seen)]);
    expect(said, 'and only one press says so').toEqual(['saved', null]);
    expect([server.titles, server.acted.length]).toEqual([['Water plants'], 1]);
  });
});

describe('two changes to one thing', () => {
  it('go one after the other', async () => {
    const t = await open();
    server.add('a', draft('Run'));
    await t.s.session.load(null);
    const both = [t.s.tasks.reschedule(t.me, 'a-1', '2027-01-06'), t.s.tasks.reschedule(t.me, 'a-1', '2027-01-07')];
    await pass(100);
    await Promise.all(both);
    expect(server.tasks.get('a')!.dates[0]!.dueDate).toBe('2027-01-07');
  });

  it('refuses the second while the first is unknown, and says so', async () => {
    const t = await open();
    server.add('a', draft('Run'));
    server.add('b', draft('Swim'));
    await t.s.session.load(null);
    server.fail(FINISH, 'error', 'error', 'error', 'error');
    void t.s.tasks.complete(t.me, 'a-1');
    await pass(4_000);
    const second = watch(t.s.tasks.reschedule(t.me, 'a-1', '2027-01-07')), other = watch(t.s.tasks.duplicate(t.me, 'b'));
    await pass(100);
    expect([second.state, second.error?.code, other.state]).toEqual(['failed', 'conflict', 'saved']);
    expect(server.tasks.get('a')!.dates[0]!.dueDate).toBeNull();
  });
});

describe('two tabs', () => {
  it('leave a change to the tab that made it', async () => {
    const at = browser(), one = await open(at), two = await open(at);
    server.fail(ADD, 'error', 'error');
    const w = watch(one.s.tasks.create(one.me, 'home', draft('Water plants')));
    await pass(0);
    expect(two.list(), 'both show it').toMatchObject([{ step: 'asking' }]);
    await pass(12_000);
    expect([w.state, server.titles, server.acted.length]).toEqual(['saved', ['Water plants'], 1]);
  });

  it('take over when that tab closes', async () => {
    const at = browser(), one = await open(at), two = await open(at);
    server.fail(ADD, 'before');
    void one.s.tasks.create(one.me, 'home', draft('Water plants'));
    await pass(0);
    one.crash();
    await pass(6_000);
    expect([server.titles, two.list()]).toEqual([['Water plants'], []]);
  });

  it('settle a change in both when one of them drops it', async () => {
    const at = browser(), one = await open(at), two = await open(at);
    server.fail(ADD, 'after');
    server.fail(/changes/, 'before', 'before');
    const w = watch(one.s.tasks.create(one.me, 'home', draft('Water plants')));
    await pass(0);
    server.restore(new Map());
    await pass(6_000);
    two.conn.saver.drop(two.list()[0]!.key);
    one.conn.saver.heard();
    await pass(0);
    expect([w.state, w.error?.code, one.list()]).toEqual(['failed', 'dropped', []]);
  });
});

describe('someone else', () => {
  it('neither sees nor sends what another person left waiting', async () => {
    const t = await open();
    server.fail(ADD, 'before');
    server.fail(/changes/, 'before');
    void t.s.tasks.create(t.me, 'home', draft('Buy a present'));
    await pass(0);
    t.crash();
    server.person = 'sam';
    const sam = await open(t.at);
    await pass(30_000);
    expect([sam.list(), server.titles, t.at.left]).toEqual([[], [], 1]);
    sam.crash();
    server.person = 'robin';
    await open(t.at);
    expect(server.titles).toEqual(['Buy a present']);
  });

  it('cannot be saved for by a tab that still shows the person before', async () => {
    const t = await open();
    server.person = 'sam';
    const w = watch(t.s.tasks.create(t.me, 'home', draft('Buy a present')));
    await pass(6_000);
    expect([w.state, server.titles, t.heard.stopped[0]]).toEqual(['waiting', [], 'signed-out']);
    // It still belongs to the person who made it, and goes once they are back.
    server.person = t.me;
    await pass(6_000);
    expect([w.state, server.titles]).toEqual(['saved', ['Buy a present']]);
  });
});

describe('the connection', () => {
  it('shows as lost within ten seconds when the server hangs instead of refusing', async () => {
    const t = await open();
    await pass(20_000);
    const last = Date.now();
    server.slow = 60_000;
    await pass(9_500);
    expect(t.conn.status().connected).toBe(false);
    // What is on screen is from the last answer, not from when the page opened.
    expect(last - t.conn.status().heard).toBeLessThan(5_100);
  });

  it('shows as lost within ten seconds and refuses to pretend', async () => {
    const t = await open();
    server.up = false;
    await pass(9_500);
    expect(t.conn.status().connected).toBe(false);
    const w = watch(t.s.tasks.create(t.me, 'home', draft('Water plants')));
    await pass(0);
    expect([w.error?.code, w.error?.message, t.at.left]).toEqual(['offline', NOT_CONNECTED, 0]);
    server.up = true;
    await pass(6_000);
    expect(t.conn.status().connected).toBe(true);
    expect(server.titles, 'a save that never left is not sent later').toEqual([]);
  });

  it('keeps what was loaded on screen while it is lost', async () => {
    const t = await open();
    server.add('a', draft('Run'));
    await t.s.session.load(null);
    server.up = false;
    const loaded = await t.s.session.load(null);
    expect(loaded.state === 'ready' && loaded.data.space.tasks.map((x) => x.title)).toEqual(['Run']);
  });

  it('loads again when another device changed something, and only then', async () => {
    const t = await open();
    t.heard.data = 0;
    await pass(20_000);
    expect(t.heard.data).toBe(0);
    server.add('a', draft('Run'));
    server.rev++;
    await pass(6_000);
    expect(t.heard.data).toBeGreaterThan(0);
  });

  it('tells the time by the server', async () => {
    const t = await open();
    const real = Date.now();
    expect(Math.abs(t.s.clock.now() - real)).toBeLessThan(5);
  });
});

describe('words that are written down nowhere else', () => {
  async function queued() {
    const t = await open();
    server.add('a', draft('Run'));
    await t.s.session.load(null);
    server.slow = 9_000;
    const written: string[] = [];
    void t.s.tasks.reschedule(t.me, 'a-1', '2027-01-06').catch(() => undefined);
    await pass(500);
    const w = watch(t.s.tasks.update(t.me, 'a', draft('Run', { notes: 'Typed for ten minutes' }), { sent: (key) => written.push(key) }));
    await pass(500);
    return { t, w, written };
  }
  const notes = () => server.tasks.get('a')!.task.notes;

  it('are not called written down while the change stands in line', async () => {
    const { t, w, written } = await queued();
    expect([written, t.at.left, w.state]).toEqual([[], 1, 'waiting']);
    await pass(10_000);
    expect([written.length, w.state, notes(), t.conn.saver.knows(written[0]!)]).toEqual([1, 'saved', 'Typed for ten minutes', true]);
  });

  it('are kept when the session ends while the change stands in line', async () => {
    const { t, written } = await queued();
    t.conn.close();
    // At once, because the page may be next to go.
    await pass(100);
    expect(written).toHaveLength(1);
    await pass(10_000);
    server.slow = 0;
    const back = await open(t.at);
    expect(back.conn.saver.knows(written[0]!)).toBe(true);
    await pass(6_000);
    // Saved, or shown to the person because the move changed the task first. Never gone.
    expect(notes() === 'Typed for ten minutes' || back.list().some((l) => l.step === 'choose')).toBe(true);
  });

  it('stay with the form when the first copy is refused', async () => {
    const t = await open();
    server.refuseNext = { code: 'stale', message: 'Look again.' };
    let key = '';
    const w = watch(t.s.tasks.create(t.me, 'home', draft('Water plants'), 'x', undefined, (k) => { key = k; }));
    await pass(0);
    expect([w.state, key !== '', t.conn.saver.knows(key)]).toEqual(['failed', true, false]);
  });
});

describe('something new since the person looked', () => {
  it('is shown to them before anything is saved over it', async () => {
    const t = await open();
    server.add('a', draft('Run'));
    await t.s.session.load(null);
    server.fail(/PATCH/, 'before');
    void t.s.tasks.update(t.me, 'a', draft('Run far')).catch(() => undefined);
    const task = server.tasks.get('a')!.task;
    task.version = 7;
    await pass(6_000);
    const key = t.list()[0]!.key, seen = (await t.conn.saver.compare(key))!;
    Object.assign(task, { notes: 'An hour of typing on the phone', version: 8 });
    const sent = server.arrived.length, now = await t.conn.saver.again(key, seen);
    expect([task.title, task.notes, server.arrived.length - sent, t.list().length]).toEqual(['Run', 'An hour of typing on the phone', 0, 1]);
    expect(now).toMatchObject({ rows: [{ name: 'Name' }, { name: 'Notes', now: 'An hour of typing on the phone' }] });
    expect(await t.conn.saver.again(key, now as typeof seen), 'once they have seen it').toBe('saved');
    expect(task.title).toBe('Run far');
  });
});

describe('what the app says about a change it cannot settle', () => {
  it('lets go of one the rules refuse', async () => {
    const t = await open();
    server.add('a', draft('Run'));
    await t.s.session.load(null);
    server.fail(/PATCH/, 'error');
    const w = watch(t.s.tasks.update(t.me, 'a', draft('Run', { notes: 'Bring water', tags: Array.from({ length: 13 }, (_, i) => `t${i}`) })));
    await pass(6_000);
    expect(t.list()).toMatchObject([{ step: 'choose', why: 'refused' }]);
    const key = t.list()[0]!.key;
    expect(await t.conn.saver.compare(key)).toMatchObject({ now: 'Keep a task to 12 tags.', again: null, rows: [{ name: 'Name' }, { name: 'Notes', yours: 'Bring water' }] });
    t.conn.saver.drop(key);
    await pass(0);
    expect([w.state, w.error?.code, t.at.kept.has(`questkeep.waiting.${key}`)]).toEqual(['failed', 'dropped', false]);
    expect((await t.s.tasks.complete(t.me, 'a-1')).changed).toBe(true);
  });

  it('hands it over even when what is there now makes no sense to it', async () => {
    const t = await open(), log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    server.add('a', draft('Run'));
    await t.s.session.load(null);
    server.fail(FINISH, 'before');
    void t.s.tasks.complete(t.me, 'a-1').catch(() => undefined);
    Object.assign(server.tasks.get('a')!, { dates: [null, server.tasks.get('a')!.dates[0]] });
    server.refuseNext = { code: 'stale', message: 'Changed.' };
    await pass(6_000);
    expect(t.list()).toMatchObject([{ step: 'choose', why: 'refused', said: 'Changed.' }]);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it('does not call something unsaved that the server can no longer tell', async () => {
    const t = await open();
    server.add('a', draft('Run'));
    await t.s.session.load(null);
    server.fail(/PATCH/, 'after');
    server.fail(/changes/, 'before');
    void t.s.tasks.update(t.me, 'a', draft('Run far')).catch(() => undefined);
    await pass(0);
    t.crash();
    await pass(25 * HOUR);
    Object.assign(server.tasks.get('a')!.task, { title: 'Run farther', version: 3 });
    // Pressed before the app got to it by itself.
    server.fail(/changes/, 'before');
    const back = await openTab(server, t.at);
    await back.conn.saver.compare(back.list()[0]!.key);
    expect(back.list()).toMatchObject([{ step: 'choose', why: 'too-old' }]);
  });
});

describe('signing out', () => {
  it('counts what is on its way, and leaves nothing on the device', async () => {
    const t = await open();
    server.slow = 9_000;
    void t.s.tasks.create(t.me, 'home', draft('Buy a present for Sam')).catch(() => undefined);
    await pass(500);
    expect([t.list().length, t.conn.saver.all().map((w) => w.words)]).toEqual([0, ['Add “Buy a present for Sam”']]);
    t.conn.leave(t.conn.saver.all().map((w) => w.key));
    t.conn.close();
    expect(t.at.left).toBe(0);
    await pass(30_000);
    expect([...t.at.kept.keys()]).toEqual(['questkeep.left.robin']);
  });

  it('writes nothing down for a change that stood in line', async () => {
    const t = await open();
    server.add('a', draft('Run'));
    await t.s.session.load(null);
    server.slow = 9_000;
    void t.s.tasks.reschedule(t.me, 'a-1', '2027-01-06').catch(() => undefined);
    await pass(100);
    const w = watch(t.s.tasks.update(t.me, 'a', draft('Run', { notes: 'Private' })));
    t.conn.leave(t.conn.saver.all().map((w) => w.key));
    await pass(30_000);
    expect([w.state, w.error?.code, t.at.left]).toEqual(['failed', 'signed-out', 0]);
  });

  it('leaves what someone else on this browser has waiting', async () => {
    const t = await open();
    t.at.box.put({ key: 'theirs', who: 'sam', epoch: 'epoch-1', firstSent: START, kind: 'me', args: { patch: { name: 'Sam' } }, step: 'asking' });
    t.conn.leave(['theirs']);
    expect([...t.at.kept.keys()]).toEqual(['questkeep.waiting.theirs', 'questkeep.left.robin']);
  });
});

it('a page that cannot be read is asked for every few seconds, not without a pause', async () => {
  let load = () => {};
  const t = await openTab(server, browser(), { data: () => load() });
  await pass(0);
  server.slow = 60;
  server.fail(/GET \/state/, ...Array<'error'>(1000).fill('error'));
  let asked = 0;
  load = () => { asked++; void t.s.session.load(null); };
  server.rev++;
  await pass(20_000);
  expect(asked).toBeGreaterThan(1);
  expect(asked).toBeLessThan(7);
});

it('a save another tab took over still ends, and lets the page go', async () => {
  const at = browser(), one = await openTab(server, at), two = await openTab(server, at);
  await pass(0);
  const put = at.box.put;
  // The other tab's beat comes between writing it down and sending it.
  at.box.put = (w) => { put(w); at.box.put = put; two.conn.saver.tick(); };
  const w = watch(one.s.tasks.create(one.me, 'home', draft('Water plants')));
  await pass(0);
  expect(w.state).toBe('waiting');
  one.conn.saver.heard();
  await pass(6_000);
  expect([w.state, w.error?.code, server.titles, at.kept.has('questkeep.waiting.key-1')]).toEqual(['failed', 'elsewhere', ['Water plants'], false]);
});

describe('a session that ends while a save is on its way', () => {
  it('does not keep the next one on the same page from sending it again', async () => {
    const t = await open();
    server.slow = 9_000;
    server.fail(ADD, 'before');
    void t.s.tasks.create(t.me, 'home', draft('Water plants')).catch(() => undefined);
    await pass(500);
    // The page stays open, so nothing but the app itself lets go of its lock.
    t.conn.close();
    await pass(10_000);
    server.slow = 0;
    const back = await open(t.at);
    await pass(6_000);
    expect([server.titles, back.list()]).toEqual([['Water plants'], []]);
  });
});

describe('two tabs', () => {
  async function both() {
    const at = browser(), one = await openTab(server, at), two = await openTab(server, at);
    await pass(0);
    /** The browser tells each tab about what the other wrote. */
    return { at, one, two };
  }
  async function unknown(fault: 'before' | 'after') {
    const { at, one, two } = await both();
    server.fail(ADD, fault);
    server.fail(/changes/, ...Array<'before'>(2).fill('before'));
    const w = watch(one.s.tasks.create(one.me, 'home', draft('Water plants')));
    await pass(0);
    return { at, one, two, w, key: JSON.parse([...at.kept.values()][0]!).key as string };
  }

  it('do not call a change unsaved that the other one found saved', async () => {
    const { one, two, w, key } = await unknown('after');
    expect(await two.conn.saver.compare(key)).toBeNull();
    one.conn.heard();
    await pass(0);
    expect([w.state, w.error?.code, server.titles]).toEqual(['failed', 'elsewhere', ['Water plants']]);
  });

  it('know when the other one dropped it', async () => {
    const { one, two, w, key } = await unknown('before');
    await two.conn.saver.compare(key);
    two.conn.saver.drop(key);
    one.conn.heard();
    await pass(0);
    expect([w.state, w.error?.code, server.titles]).toEqual(['failed', 'dropped', []]);
  });

  it('follow a change that the other one made again', async () => {
    const { one, two, w, key } = await unknown('before');
    const seen = (await two.conn.saver.compare(key))!;
    server.fail(ADD, 'before');
    server.fail(/changes/, 'before');
    void two.conn.saver.again(key, seen);
    await pass(0);
    one.conn.heard();
    await pass(0);
    expect(w.state, 'nobody knows yet').toBe('waiting');
    await pass(6_000);
    one.conn.heard();
    await pass(0);
    expect([w.state !== 'waiting', w.error?.code ?? 'elsewhere', server.titles]).toEqual([true, 'elsewhere', ['Water plants']]);
  });

  it('are both signed out, and neither writes anything down after that', async () => {
    const { at, one, two } = await both();
    server.add('a', draft('Run'));
    await two.s.session.load(null);
    server.slow = 9_000;
    void two.s.tasks.reschedule(two.me, 'a-1', '2027-01-06').catch(() => undefined);
    await pass(100);
    const w = watch(two.s.tasks.update(two.me, 'a', draft('Run', { notes: 'Private' })));
    one.conn.leave(one.conn.saver.all().map((x) => x.key));
    one.conn.close();
    await pass(10_000);
    expect([w.state, w.error?.code, [...at.kept.keys()]]).toEqual(['failed', 'signed-out', ['questkeep.left.robin']]);
    two.conn.heard();
    expect(two.heard.stopped).toEqual(['signed-out']);
  });

  it('leave what the person writes after signing in again, however late the other one wakes', async () => {
    const { at, one, two } = await both();
    one.conn.leave([]);
    one.conn.close();
    const later = await open(at);
    server.fail(ADD, 'before');
    server.fail(/changes/, 'before');
    const w = watch(later.s.tasks.create(later.me, 'home', draft('Ten minutes of words')));
    await pass(0);
    two.conn.heard();
    expect(at.left).toBe(1);
    later.conn.heard();
    await pass(6_000);
    expect([w.state, server.titles, two.heard.stopped]).toEqual(['saved', ['Ten minutes of words'], []]);
    // It is the same person, so the tab that slept through it all still works.
    expect((await two.s.tasks.create(two.me, 'home', draft('From the old tab'))).title).toBe('From the old tab');
  });

  it('settle two changes at once without forgetting either', () => {
    const at = browser();
    for (let i = 0; i < 60; i++) { vi.advanceTimersByTime(1); at.box.note('robin', `k${i}`, { how: 'saved' }); }
    at.box.note('sam', 'theirs', { how: 'dropped' });
    expect([at.box.knows('robin', 'k59'), at.box.knows('robin', 'k10'), at.box.knows('robin', 'k9'), at.kept.size]).toEqual([true, true, false, 51]);
  });
});

it('a clock that is set back does not keep news away', async () => {
  let load = () => {};
  const t = await openTab(server, browser(), { data: () => load() });
  await pass(0);
  server.fail(/GET \/state/, 'error');
  await t.s.session.load(null);
  vi.setSystemTime(START - HOUR);
  let asked = 0;
  load = () => { asked++; void t.s.session.load(null); };
  await pass(12_000);
  expect(asked).toBeGreaterThan(0);
});

describe('a change the person dropped and wants back', () => {
  /** A task that never arrived, dropped after the person looked at it. */
  async function dropped(at = browser()) {
    const t = await open(at);
    server.fail(ADD, 'before');
    // Or the app would ask again at once, and have it saved.
    server.fail(/changes/, 'before');
    void t.s.tasks.create(t.me, 'home', draft('Water plants')).catch(() => undefined);
    await pass(0);
    const key = t.list()[0]!.key;
    await t.conn.saver.compare(key);
    expect(t.conn.saver.drop(key)).toBe(true);
    // Connected again, and nothing is left to send.
    await pass(6_000);
    expect([t.at.left, server.titles]).toEqual([0, []]);
    return { t, key };
  }

  it('comes back as it was, for the person to decide about, and is not sent', async () => {
    const { t, key } = await dropped();
    const sent = server.arrived.length;
    expect(t.conn.saver.undrop(key)).toBe(true);
    await pass(MINUTE);
    expect(t.list()).toMatchObject([{ key, words: 'Add “Water plants”', step: 'choose', why: 'stopped' }]);
    expect([server.arrived.length - sent, server.titles]).toEqual([0, []]);
  });

  it('is made once, as a new request, when the person makes it again', async () => {
    const { t, key } = await dropped();
    t.conn.saver.undrop(key);
    const sent = server.arrived.length;
    await remake(t, key);
    await pass(6_000);
    expect([server.titles, t.at.left, server.acted.length]).toEqual([['Water plants'], 0, 1]);
    expect(server.arrived.slice(sent)).not.toContain(key);
  });

  it('comes back once, however often Undo is pressed', async () => {
    const { t, key } = await dropped();
    expect([t.conn.saver.undrop(key), t.conn.saver.undrop(key), t.list().length]).toEqual([true, false, 1]);
  });

  it('does not come back after it was settled', async () => {
    const { t, key } = await dropped();
    t.conn.saver.undrop(key);
    await remake(t, key);
    expect([t.conn.saver.undrop(key), t.at.left]).toEqual([false, 0]);
    // Also when the browser no longer remembers how it ended, because only the latest 50 are kept.
    for (const k of [...t.at.kept.keys()]) if (k.startsWith('questkeep.settled.')) t.at.kept.delete(k);
    expect([t.conn.saver.undrop(key), t.at.left, server.titles]).toEqual([false, 0, ['Water plants']]);
  });

  it.each([{ how: 'saved' }, { how: 'again', by: 'other' }] as const)('does not come back when another tab settled it: $how', async (ended) => {
    const { t, key } = await dropped();
    t.at.box.note(t.me, key, ended);
    expect([t.conn.saver.undrop(key), t.at.left]).toEqual([false, 0]);
  });

  it('leaves the list when it turns out to be there', async () => {
    const { t, key } = await dropped();
    const id = 'there';
    t.conn.saver.undrop(key);
    const w = t.at.box.of(t.me)[0]!;
    server.add((w.args as { id: string }).id ?? id, draft('Water plants'));
    expect(await t.conn.saver.compare(key)).toBeNull();
    expect([server.titles, t.at.left]).toEqual([['Water plants'], 0]);
  });

  it('is listed in the other tab too', async () => {
    const at = browser(), two = await open(at), { t, key } = await dropped(at);
    t.conn.saver.undrop(key);
    expect(two.list()).toMatchObject([{ key, step: 'choose' }]);
  });

  it('does not come back once the session is over, for this person or anyone else', async () => {
    const { t, key } = await dropped();
    t.conn.close();
    server.person = 'alex';
    const other = await open(t.at);
    expect([t.conn.saver.undrop(key), other.conn.saver.undrop(key), t.at.left, other.list()]).toEqual([false, false, 0, []]);
  });

  it('does not come back after this person signed out in another tab', async () => {
    const { t, key } = await dropped();
    t.at.box.leave(t.me);
    expect([t.conn.saver.undrop(key), t.at.left]).toEqual([false, 0]);
  });

  it('can be tried again when the browser would not store it', async () => {
    const { t, key } = await dropped();
    const full = vi.spyOn(t.at.store, 'setItem').mockImplementation(() => { throw new Error('full'); });
    expect(() => t.conn.saver.undrop(key)).toThrow('could not');
    full.mockRestore();
    expect([t.conn.saver.undrop(key), t.list().length]).toEqual([true, 1]);
  });

  it('is not dropped twice, or after another tab settled it', async () => {
    const { t, key } = await dropped();
    expect(t.conn.saver.drop(key)).toBe(false);
    t.conn.saver.undrop(key);
    const two = await open(t.at);
    await remake(two, key);
    expect([t.conn.saver.drop(key), t.conn.saver.undrop(key), server.titles]).toEqual([false, false, ['Water plants']]);
  });

  it('is made once when it comes back while the other tab makes it again', async () => {
    const at = browser(), { t, key } = await dropped(at);
    t.conn.saver.undrop(key);
    const two = await open(at), look = (await two.conn.saver.compare(key))!;
    server.slow = 50;
    const other = two.conn.saver.again(key, look);
    await pass(10);
    const gone = t.conn.saver.drop(key), back = t.conn.saver.undrop(key);
    await pass(6_000);
    await other;
    expect([gone, back, server.titles, at.left, server.acted.length]).toEqual([true, true, ['Water plants'], 0, 1]);
  });

  it('is not made again while a newer change to the same thing is unknown', async () => {
    const t = await open();
    const name = (n: string) => t.s.people.updateSettings(t.me, { name: n }).catch(() => undefined);
    server.fail(/PATCH \/me/, 'before');
    server.fail(/changes/, 'before');
    void name('Older');
    await pass(0);
    const key = t.list()[0]!.key;
    await t.conn.saver.compare(key);
    t.conn.saver.drop(key);
    await pass(6_000);
    server.fail(/PATCH \/me/, ...Array<'error'>(3).fill('error'));
    void name('Newer');
    await pass(0);
    t.conn.saver.undrop(key);
    const w = watch(remake(t, key));
    await pass(10);
    expect([w.state, w.error?.code]).toEqual(['failed', 'conflict']);
    // Nothing is lost by that. It still waits for the person once the newer one is settled.
    await pass(30_000);
    expect([(server.settings as { name: string }).name, t.list()]).toMatchObject(['Newer', [{ key, step: 'choose' }]]);
  });
});
