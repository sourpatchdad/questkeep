import { readFileSync } from 'node:fs';
import { openDB } from 'idb';
import { beforeEach, describe, expect, it } from 'vitest';
import { openQuestDb, rescueStored, STORES, type Stores } from '../data/db.ts';
import { FixedClock } from '../domain/clock.ts';
import type { RewardLedgerEntry, Task, TaskOccurrence } from '../domain/types.ts';
import { checkStores } from './backupCheck.ts';
import { createServices } from './index.ts';
import { kit, ZONE, type Kit } from './testKit.ts';

/** Exports made by the first version, before anything here was written. See fixtures/README.md. */
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8');
type File = { schema: number; stores: Record<string, any[]> };
const parse = (s: string) => JSON.parse(s) as File;

let n = 0;
/** A browser database exactly as version 1 left it. */
async function versionOne(text: string): Promise<string> {
  const name = `v1-${++n}`;
  const keys: Record<string, string> = { meta: 'key', characters: 'userId' };
  const indexes: Record<string, [string, string][]> = {
    memberships: [['byUser', 'userId'], ['byWorkspace', 'workspaceId']], lists: [['byWorkspace', 'workspaceId']], tasks: [['byWorkspace', 'workspaceId']],
    occurrences: [['byWorkspace', 'workspaceId'], ['byTask', 'taskId']], reminders: [['byUser', 'userId']], inventory: [['byUser', 'userId']], equipment: [['byUser', 'userId']], decorations: [['byUser', 'userId']], ledger: [['byUser', 'userId'], ['byKey', 'key']],
  };
  const db = await openDB(name, 1, { upgrade(d) { for (const s of STORES) { const store = d.createObjectStore(s, { keyPath: keys[s] ?? 'id' }); for (const [i, p] of indexes[s] ?? []) store.createIndex(i, p, { unique: i === 'byKey' }); } } });
  for (const s of STORES) for (const row of parse(text).stores[s]!) await db.add(s, row);
  db.close();
  return name;
}
const upgraded = async (text: string) => {
  const db = await openQuestDb(await versionOne(text));
  return { db, s: createServices(db, new FixedClock('2027-01-08T15:00:00Z')) };
};

describe('upgrading version 1 data', () => {
  it.each(['v1-demo', 'v1-edited'])('keeps every id, date, coin, item, and look in %s', async (name) => {
    const before = parse(fixture(name)).stores;
    const { s } = await upgraded(fixture(name));
    const after = parse(await s.backup.exportAll()).stores;
    expect(checkStores(after as Stores).problems).toEqual([]);
    for (const same of ['users', 'workspaces', 'memberships', 'lists', 'characters', 'inventory', 'equipment', 'decorations']) expect(after[same], same).toEqual(before[same]);
    expect(after.ledger!.map(({ use, ...e }) => e)).toEqual(before.ledger);
    const facts = (o: any) => [o.id, o.taskId, o.scheduledDate, o.dueDate, o.dueTime, o.status, o.settledAt, o.settledBy, o.completions, o.successorId];
    expect(after.occurrences!.map(facts)).toEqual(before.occurrences!.map(facts));
    for (const o of before.occurrences!) if (o.titleWhenSettled) expect(after.occurrences!.find((x) => x.id === o.id).record.title).toBe(o.titleWhenSettled);
    expect(after.reminders!.map((r) => [r.id, r.userId, r.fireAt, r.status])).toEqual(before.reminders!.map((r) => [r.id, r.userId, r.fireAt, r.status]));
  });

  it('gives the same result through a backup file as in place', async () => {
    const { s } = await upgraded(fixture('v1-edited'));
    const k = await kit();
    expect(k.s.backup.inspect(fixture('v1-edited'))).toMatchObject({ schema: 1, older: true, mode: 'own', people: ['Me'], items: 1 });
    await k.s.backup.importAll(fixture('v1-edited'));
    expect(parse(await k.s.backup.exportAll()).stores).toEqual(parse(await s.backup.exportAll()).stores);
  });

  it('lets a date be undone only where the old links prove what comes next', async () => {
    const { db, s } = await upgraded(fixture('v1-edited'));
    const tasks = await db.getAll('tasks');
    const of = async (title: string) => { const t = tasks.find((x) => x.title === title)!; return { t, dates: (await db.getAllFromIndex('occurrences', 'byTask', t.id)).sort((a, b) => (a.settledAt ?? Infinity) - (b.settledAt ?? Infinity)) }; };

    const steady = await of('Steady');
    expect(steady.dates.map((o) => [o.revision, o.position])).toEqual([[1, 1], [1, 2], [1, 3], [1, 4]]);
    for (const o of steady.dates.slice(0, 3).reverse()) await s.tasks.reopen('me', o.id);

    const filter = await of('Filter');
    expect(filter.dates.map((o) => [o.revision, o.position])).toEqual([[1, 1], [1, 2]]);

    const coincide = await of('Coincide');
    expect(coincide.t.revision).toBe(2);
    await expect(s.tasks.reopen('me', coincide.dates[0]!.id)).rejects.toThrow(/before Questkeep kept track/);

    // The count now belongs to the schedule that set it: this is the first of three, not the third.
    const mixed = await of('Mixed');
    expect(mixed.dates.at(-1)).toMatchObject({ status: 'open', revision: 2, position: 1 });

    const once = await of('Once');
    expect((await s.tasks.reopen('me', once.dates[0]!.id)).returned.coins).toBe(10);
  });

  it('repairs a series the first version could no longer finish, and mentions the kept coins', async () => {
    const { db, s } = await upgraded(fixture('v1-edited'));
    const t = (await db.getAll('tasks')).find((x) => x.title === 'Overwritten')!;
    const open = (await db.getAllFromIndex('occurrences', 'byTask', t.id)).find((o) => o.status === 'open')!;
    expect(s.backup.inspect(await s.backup.exportAll()).warnings.join(' ')).toMatch(/coins are kept/);
    const r = await s.tasks.complete('me', open.id);
    expect(r.changed).toBe(true);
    expect(r.next!.id).toContain('@r2:');
    expect((await s.tasks.reopen('me', open.id)).returned.coins).toBe(10);
  });

  it.each(['finishing', 'skipping', 'finishing twice'] as const)('writes a backup it can restore after %s a repaired date', async (how) => {
    const { db, s } = await upgraded(fixture('v1-edited'));
    const t = (await db.getAll('tasks')).find((x) => x.title === 'Overwritten')!;
    const open = (await db.getAllFromIndex('occurrences', 'byTask', t.id)).find((o) => o.status === 'open')!;
    const coins = async () => (await db.getAll('ledger')).reduce((n, e) => n + e.coins, 0);
    const before = await coins();
    if (how === 'skipping') await s.tasks.skip('me', open.id);
    else await s.tasks.complete('me', open.id);
    if (how === 'finishing twice') { await s.tasks.reopen('me', open.id); await s.tasks.complete('me', open.id); }
    expect(await coins()).toBe(before + (how === 'skipping' ? 0 : 10));

    const text = await s.backup.exportAll();
    expect(s.backup.inspect(text).warnings.join(' ')).toMatch(/coins are kept/);
    const k = await kit();
    await k.s.backup.importAll(text);
    expect(parse(await k.s.backup.exportAll()).stores).toEqual(parse(text).stores);

    // The kept reward does not stand in for the one this finish paid.
    if (how === 'skipping') return;
    const file = parse(text), done = file.stores.occurrences!.find((o) => o.id === open.id)!;
    file.stores.ledger = file.stores.ledger!.filter((e) => e.key !== `reward:${open.id}:${done.completions}`);
    expect(() => s.backup.inspect(JSON.stringify(file))).toThrow(/does not match its history/);
  });

  it('sets an untouched copy aside first, and only for a real account', async () => {
    const own = await upgraded(fixture('v1-edited'));
    expect(await own.s.backup.copies()).toMatchObject([{ id: 'upgrade', schema: 1 }]);
    expect(parse(await own.s.backup.copyText('upgrade')).stores).toEqual(parse(fixture('v1-edited')).stores);
    expect(await (await upgraded(fixture('v1-demo'))).s.backup.copies()).toEqual([]);
  });

  it('leaves version 1 data alone when it cannot be read', async () => {
    const broken = parse(fixture('v1-edited'));
    broken.stores.occurrences![0].taskId = 'gone';
    const name = await versionOne(JSON.stringify(broken));
    await expect(openQuestDb(name)).rejects.toMatchObject({ name: 'StorageError', trouble: 'damaged' });
    const saved = parse((await rescueStored(name))!);
    expect(saved.schema).toBe(1);
    expect(saved.stores.tasks).toEqual(broken.stores.tasks);
  });
});

describe('opening the database', () => {
  it('says when the data is from a newer version', async () => {
    (await openDB('newer', 99)).close();
    await expect(openQuestDb('newer')).rejects.toMatchObject({ trouble: 'newer' });
  });
  it('waits for an older tab, which lets go', async () => {
    const name = await versionOne(fixture('v1-edited'));
    let waited = false;
    const old = await openDB(name, 1);
    const opening = openQuestDb(name, { waiting: () => { waited = true; } });
    await new Promise((r) => setTimeout(r, 30));
    old.close();
    await opening;
    expect(waited).toBe(true);
  });
  it('lets go and says so when a newer version wants in', async () => {
    let lost = false;
    await openQuestDb('handover', { lost: () => { lost = true; } });
    (await openDB('handover', 99)).close();
    expect(lost).toBe(true);
  });
});

describe('a backup that does not add up', () => {
  let k: Kit;
  let saved: string;
  beforeEach(async () => { k = await kit(); await k.s.session.startDemo(ZONE, { replace: true }); saved = await k.s.backup.exportAll(); });
  const settled = (f: File): TaskOccurrence => f.stores.occurrences!.find((o) => o.status === 'done');
  const reward = (f: File): RewardLedgerEntry => f.stores.ledger!.find((e) => e.kind === 'task-reward');
  const repeating = (f: File): Task => f.stores.tasks!.find((t) => t.recurrence?.kind === 'calendar');

  const cases: [string, (f: File) => void][] = [
    ['no version', (f) => { delete (f as Partial<File>).schema; }], ['a newer version', (f) => { f.schema = 99; }], ['version zero', (f) => { f.schema = 0; }], ['a missing part', (f) => { delete f.stores.ledger; }],
    ['no people', (f) => { f.stores.users = []; }], ['two app records', (f) => { f.stores.meta!.push(f.stores.meta![0]); }], ['an unknown owner', (f) => { f.stores.meta![0].actorId = 'nobody'; }],
    ['a row that is not a record', (f) => { f.stores.tasks!.push(null); }], ['a repeated id', (f) => { f.stores.tasks!.push(f.stores.tasks![0]); }],
    ['a date that does not exist', (f) => { f.stores.tasks![0].dueDate = '2027-02-30'; }], ['a bad time', (f) => { f.stores.occurrences![0].dueTime = '24:01'; }], ['a bad time zone', (f) => { f.stores.users![0].timezone = 'Mars/Base'; }],
    ['a title past the limit', (f) => { f.stores.tasks![0].title = 'x'.repeat(1001); }], ['a fraction of a coin', (f) => { reward(f).coins = 9.5; }], ['a reward no task pays', (f) => { reward(f).coins = 5000; }],
    ['an interval of zero', (f) => { repeating(f).recurrence!.interval = 0; }], ['an endless count', (f) => { repeating(f).recurrence!.end = { type: 'count', count: 1e9 }; }], ['a schedule with no days', (f) => { Object.assign(repeating(f).recurrence!, { freq: 'week', weekdays: [] }); }],
    ['a task in no space', (f) => { f.stores.tasks![0].workspaceId = 'gone'; }], ['a task in another space\'s list', (f) => { const t = f.stores.tasks!.find((x) => x.listId); t.listId = f.stores.lists!.find((l) => l.workspaceId !== t.workspaceId).id; }],
    ['an assignee outside the space', (f) => { f.stores.tasks!.find((t) => t.workspaceId === 'space-robin').assigneeId = 'jo'; }], ['a space with no owner', (f) => { f.stores.memberships!.find((m) => m.role === 'owner').role = 'member'; }],
    ['a stranger in a personal space', (f) => { f.stores.memberships!.push({ ...f.stores.memberships![0], id: 'space-robin:sam', workspaceId: 'space-robin', userId: 'sam', role: 'member' }); }],
    ['two open dates', (f) => { const o = f.stores.occurrences!.find((x) => x.status === 'open'); f.stores.occurrences!.push({ ...o, id: `${o.id}-2`, position: 99 }); }],
    ['a finished date with no record', (f) => { settled(f).record = null; }], ['a date from the future of its schedule', (f) => { settled(f).revision = 9; }], ['a date with no task', (f) => { f.stores.tasks!.splice(f.stores.tasks!.findIndex((t) => t.id === settled(f).taskId), 1); }],
    ['a finished date nobody was paid for', (f) => { f.stores.ledger!.splice(f.stores.ledger!.indexOf(reward(f)), 1); }], ['two entries with one key', (f) => { f.stores.ledger!.push({ ...reward(f), id: 'other' }); }], ['an invented refund', (f) => { f.stores.ledger!.push({ ...reward(f), id: 'other', kind: 'task-reversal', key: 'reversal:none:1' }); }],
    ['an item nobody bought', (f) => { f.stores.inventory!.push({ ...f.stores.inventory![0], id: 'robin:gate-helm', itemId: 'gate-helm' }); }], ['an unknown item', (f) => { f.stores.inventory![0].itemId = 'crown'; }], ['wearing something not owned', (f) => { f.stores.equipment![0].itemId = 'gate-helm'; }],
    ['an unknown hairstyle', (f) => { f.stores.characters![0].appearance.hair = 'mohawk'; }], ['a look that cannot be worn', (f) => { f.stores.characters![0].looks = [{ id: 'l', name: 'Both', items: { mainHand: 'fishing-rod', offHand: 'oak-shield' } }]; }],
    ['a reminder for a stranger', (f) => { f.stores.reminders![0].userId = 'jo'; }], ['demo coins in a real account', (f) => { f.stores.meta![0].mode = 'own'; }],
  ];
  it.each(cases)('is refused with %s, and nothing changes', async (_what, damage) => {
    const f = parse(saved);
    damage(f);
    const text = JSON.stringify(f);
    expect(() => k.s.backup.inspect(text)).toThrow();
    await expect(k.s.backup.importAll(text)).rejects.toMatchObject({ code: 'invalid' });
    expect(await k.s.backup.exportAll()).toBe(saved);
  });
  it('is refused when it is far too large', () => {
    const f = parse(saved);
    f.stores.lists = Array.from({ length: 300_001 }, () => 0);
    expect(() => k.s.backup.inspect(JSON.stringify(f))).toThrow(/more than Questkeep can load/);
  });
});

describe('replacing what is here', () => {
  it('previews without writing', async () => {
    const k = await kit();
    await k.add('Mine');
    const before = await k.s.backup.exportAll();
    expect(k.s.backup.inspect(before)).toMatchObject({ older: false, mode: 'own', openTasks: 1, finished: 0, spaces: 1, warnings: [] });
    expect(await k.s.backup.exportAll()).toBe(before);
  });
  it('keeps a copy of your own data that can be put back', async () => {
    const k = await kit();
    await k.add('Mine');
    const mine = await k.s.backup.exportAll();
    await k.s.session.startDemo(ZONE, { replace: true });
    await k.s.session.startDemo(ZONE, { replace: true }); // resetting the demo must not push the copy out
    const [copy, ...rest] = await k.s.backup.copies();
    expect(rest).toEqual([]);
    await k.s.backup.importAll(await k.s.backup.copyText(copy!.id));
    expect(await k.s.backup.exportAll()).toBe(mine);
  });
  it('erases for real when asked to', async () => {
    const k = await kit();
    await k.add('Mine');
    await k.s.session.startDemo(ZONE, { replace: true });
    await k.s.session.startOwn(ZONE, { replace: true });
    expect(await k.s.backup.copies()).toHaveLength(1); // leaving the demo is not erasing
    await k.s.session.startOwn(ZONE, { replace: true });
    expect(await k.s.backup.copies()).toEqual([]);
  });
  it('will not start over anything already saved without being told to', async () => {
    const k = await kit();
    await k.add('Mine');
    const before = await k.s.backup.exportAll();
    await expect(k.s.session.startDemo(ZONE)).rejects.toMatchObject({ code: 'conflict' });
    await expect(k.s.session.startOwn(ZONE)).rejects.toMatchObject({ code: 'conflict' });
    await k.db.delete('meta', 'app');
    await expect(k.s.session.startOwn(ZONE)).rejects.toMatchObject({ code: 'conflict' });
    expect(await k.s.session.load(null)).toMatchObject({ state: 'damaged' });
    expect(parse(before).stores.tasks).toEqual(await k.db.getAll('tasks'));
  });
  it('leaves everything as it was when filling fails part way', async () => {
    const k = await kit();
    await k.add('Mine');
    const before = await k.s.backup.exportAll();
    const real = IDBObjectStore.prototype.add;
    let left = 40;
    IDBObjectStore.prototype.add = function (...a) { if (--left < 0) throw new DOMException('no room', 'QuotaExceededError'); return real.apply(this, a); };
    try { await expect(k.s.session.startDemo(ZONE, { replace: true })).rejects.toThrow(/not enough storage/); } finally { IDBObjectStore.prototype.add = real; }
    expect(await k.s.backup.exportAll()).toBe(before);
    expect(await k.s.backup.copies()).toEqual([]);
  });
});

describe('setting data aside when it cannot be opened', () => {
  it.each([
    ['the marker is missing', ['meta']],
    ['the marker and the people are missing', ['meta', 'users']],
    ['a demo lost its people', ['users']],
  ] as const)('keeps a copy when %s', async (_why, gone) => {
    const k = await kit();
    await k.s.session.startDemo(ZONE, { replace: true });
    for (const c of await k.s.backup.copies()) await k.s.backup.dropCopy(c.id);
    for (const name of gone) await k.db.clear(name);
    const tasks = await k.db.count('tasks');
    expect((await k.s.session.load(null)).state).toBe('damaged');
    await expect(k.s.session.startOwn(ZONE)).rejects.toMatchObject({ code: 'conflict' });
    await k.s.session.setAside();
    expect((await k.s.session.load(null)).state).toBe('empty');
    expect((JSON.parse(await k.s.backup.copyText((await k.s.backup.copies())[0]!.id)) as { stores: { tasks: unknown[] } }).stores.tasks).toHaveLength(tasks);
    await k.s.session.startOwn(ZONE);
    expect(await k.s.backup.copies()).toHaveLength(1);
  });
});
