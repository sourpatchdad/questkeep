import { expect, it } from 'vitest';
import { STARTER_LOOK } from '../art/character/starter.ts';
import { knownAppearance, PARTS } from '../domain/appearance.ts';
import type { TaskDraft } from '../domain/types.ts';
import { draft, FakeServer, START } from './fake.ts';
import { KINDS, type Args, type KindName, type Look, type Read } from './kinds.ts';
import type * as wire from './wire.ts';

/** Compare one change with a server that `set` has put in some condition. */
async function look<K extends KindName>(kind: K, args: Args<K>, set: (s: wire.State, w: wire.WholeTask) => void = () => undefined, gone = false) {
  const server = new FakeServer();
  server.add('a', draft('Run', { subtasks: [{ id: 's', title: 'Shoes' }] }));
  const state = async () => { const r = await server.ask<wire.State>('GET', '/state', { headers: { 'Questkeep-Person': 'robin' } }); return (r as { value: wire.State }).value; };
  const s = await state(), whole = server.tasks.get('a')!;
  s.character = { name: 'Rob', pronouns: '', appearance: { hair: 'short', skin: 'a' }, createdAt: START, looks: [{ id: 'l1', name: 'Old', items: { head: 'x' } }] };
  s.space.lists = [{ id: 'home-list', name: 'Home', color: 'green', icon: 'leaf', position: 1, workspaceId: 'home' }];
  s.space.tasks = [whole.task];
  // Besides their own space, this person owns one with Sam in it, and it is the one that is open.
  s.spaces.push({ ...s.spaces[0]!, id: 'maple', name: 'Maple', kind: 'household' });
  Object.assign(s.space.space, { id: 'maple', name: 'Maple', kind: 'household' });
  s.space.members.push({ ...s.space.me, userId: 'sam', name: 'Sam', role: 'member' });
  s.space.invited = [{ id: 'i1', username: 'jo', expiresAt: START }];
  s.invitations = [{ id: 'i2', spaceId: 'oak', space: 'Oak', kind: 'household', from: 'Lee', expiresAt: START }];
  set(s, whole);
  const read: Read = { task: async () => (gone ? null : whole), state: async () => s };
  return (KINDS[kind].look as (a: Args<K>, r: Read, sent: { who: string; at: number }) => Promise<Look<Args<K>, unknown>>)(args, read, { who: 'robin', at: START });
}
const on = { date: 'a-1', task: 'a', title: 'Run' }, date = (w: wire.WholeTask) => w.dates[0]! as unknown as Record<string, unknown>;
const edit = (d: TaskDraft, scope: 'one' | 'series' = 'series', id = 'a-1'): Args<'edit'> => ({ task: 'a', was: 'Run', draft: d, scope, expect: { task: 1, occurrence: { id, version: 1 } } });
const run = draft('Run', { subtasks: [{ id: 's', title: 'Shoes' }] }), items = (s: wire.State, item: object) => { s.belongings.inventory = [{ itemId: 'pet-dog', acquiredAt: START, nickname: null, ...item }]; };

type Case = { [K in KindName]: [kind: K, args: Args<K>, done: (s: wire.State, w: wire.WholeTask) => void] }[KindName];
const CASES: Case[] = [
  ['add', { space: 'home', id: 'a', draft: run, shown: { date: null, here: null } }, () => undefined],
  ['edit', edit({ ...run, title: 'Swim', tags: ['b', 'a'] }), (_s, w) => { w.task.title = 'Swim'; w.task.tags = ['b', 'a']; w.task.version = 2; }],
  ['finish', { ...on, version: 1 }, (_s, w) => { date(w).status = 'done'; }],
  ['skip', { ...on, version: 1 }, (_s, w) => { date(w).status = 'skipped'; }],
  ['move', { ...on, version: 1, to: '2027-01-08', time: '08:00' }, (_s, w) => Object.assign(date(w), { dueDate: '2027-01-08', dueTime: '08:00' })],
  ['claim', { ...on, take: true }, (_s, w) => { w.task.assigneeId = 'robin'; }],
  ['step', { ...on, step: 's', done: true, name: 'Shoes' }, (_s, w) => { date(w).doneSubtasks = ['s']; }],
  ['copy', { task: 'a', title: 'Run' }, (s, w) => { s.space.tasks.push({ ...w.task, id: 'b', createdAt: START }); }],
  ['put', { task: 'a', title: 'Run', state: 'archived' }, (_s, w) => { w.task.archivedAt = START; }],
  ['me', { patch: { name: ' Rob ', settings: { theme: 'dark' } } }, (s) => { s.me.name = 'Rob'; s.me.settings.theme = 'dark'; }],
  ['character', { name: 'Ro', pronouns: '', appearance: { skin: 'a', hair: 'long' } }, (s) => Object.assign(s.character!, { name: 'Ro', appearance: { hair: 'long', skin: 'a' } })],
  ['look', { name: '', items: { head: 'x', outfit: null }, had: ['l1'] }, (s) => { s.character!.looks.push({ id: 'l2', name: 'Look 2', items: { head: 'x' } }); }],
  ['unlook', { id: 'l1', name: 'Old' }, (s) => { s.character!.looks = []; }],
  ['space', { space: 'home', patch: { name: 'Den' } }, (s) => { s.spaces[0]!.name = 'Den'; }],
  ['list', { space: 'maple', id: null, name: 'Home', color: 'green', icon: 'leaf', had: ['home-list'] }, (s) => { s.space.lists.push({ ...s.space.lists[0]!, id: 'new' }); }],
  ['unlist', { space: 'maple', id: 'home-list', name: 'Home' }, (s) => { s.space.lists = []; }],
  ['open', { name: ' Den ', kind: 'household', plain: false, had: ['home', 'maple'] }, (s) => { s.spaces.push({ ...s.spaces[1]!, id: 'den', name: 'Den' }); }],
  ['close', { space: 'maple', name: 'Maple' }, (s) => { s.space.space.id = 'home'; }],
  ['invite', { space: 'maple', in: 'Maple', username: ' Lou ' }, (s) => { s.space.invited.push({ id: 'i3', username: 'lou', expiresAt: START }); }],
  ['uninvite', { space: 'maple', id: 'i1', username: 'jo' }, (s) => { s.space.invited = []; }],
  ['answer', { id: 'i2', space: 'oak', name: 'Oak', accept: true }, (s) => { s.invitations = []; s.spaces.push({ ...s.spaces[1]!, id: 'oak' }); }],
  ['answer', { id: 'i2', space: 'oak', name: 'Oak', accept: false }, (s) => { s.invitations = []; }],
  ['role', { space: 'maple', person: 'sam', name: 'Sam', role: 'admin' }, (s) => { s.space.members[1]!.role = 'admin'; }],
  ['handover', { space: 'maple', in: 'Maple', person: 'sam', name: 'Sam' }, (s) => { s.space.members[1]!.role = 'owner'; }],
  ['part', { space: 'maple', in: 'Maple', person: 'sam', name: 'Sam', me: false }, (s) => { s.space.members.pop(); }],
  ['buy', { item: 'pet-dog', use: false }, (s) => items(s, {})],
  ['wear', { slot: 'head', item: 'x' }, (s) => { s.belongings.equipped = { head: 'x' }; }],
  ['outfit', { items: { head: 'x', body: null } }, (s) => { s.belongings.equipped = { head: 'x' }; }],
  ['place', { item: 'decor-bench', on: true }, (s) => { s.belongings.placed = ['decor-bench']; }],
  ['petname', { item: 'pet-dog', name: ' Biscuit ' }, (s) => items(s, { nickname: 'Biscuit' })],
  ['coat', { item: 'pet-dog', coat: 'red' }, (s) => items(s, { coat: 'red' })],
  ['snooze', { date: 'a-1', how: 'hour', title: 'Run' }, () => undefined],
  ['dismiss', { date: 'a-1', title: 'Run' }, () => undefined],
];
const waiting = { id: 'a-1' } as wire.DueReminder;

it('has a case for every kind of change', () => {
  expect(new Set([...CASES.map(([k]) => k), 'reopen'])).toEqual(new Set(Object.keys(KINDS)));
});

it.each(CASES)('%s: knows when it is there and when it is not', async (kind, args, done) => {
  expect((await look(kind, args as never, done as never)).done, 'there').toBeDefined();
  const not = await look(kind, args as never, (s) => { s.reminders = [waiting]; }, kind === 'add');
  expect(not.done, 'not there').toBeUndefined();
  expect(not.again, 'and can be made again').not.toBeNull();
  expect(KINDS[kind].words(args as never).length).toBeGreaterThan(5);
});

it('does not take losing a space for what someone asked there', async () => {
  const out = (s: wire.State) => { s.space.space.id = 'home'; s.invitations = []; };
  for (const l of [
    await look('part', { space: 'maple', in: 'Maple', person: 'sam', name: 'Sam', me: false }, out), await look('role', { space: 'maple', person: 'sam', name: 'Sam', role: 'member' }, out),
    await look('handover', { space: 'maple', in: 'Maple', person: 'sam', name: 'Sam' }, out), await look('invite', { space: 'maple', in: 'Maple', username: 'jo' }, out),
    await look('list', { space: 'maple', id: null, name: 'Home', color: 'green', icon: 'leaf', had: [] }, out), await look('answer', { id: 'i2', space: 'oak', name: 'Oak', accept: true }, out),
  ]) expect([l.done, l.again]).toEqual([undefined, null]);
  // Leaving is the one wish that it grants.
  expect((await look('part', { space: 'maple', in: 'Maple', person: 'robin', name: 'Robin', me: true }, out)).done).toBeDefined();
});

it('reopen: is there when the date is open', async () => {
  expect((await look('reopen', on)).done).toBeDefined();
  const not = await look('reopen', on, (_s, w) => { date(w).status = 'done'; });
  expect([not.done, not.now, not.again]).toEqual([undefined, '“Run” is finished.', on]);
});

it('takes the version it is made against from what is there now', async () => {
  const newer = (_s: wire.State, w: wire.WholeTask) => { date(w).version = 4; w.task.version = 3; };
  expect((await look('finish', { ...on, version: 1 }, newer)).again).toMatchObject({ version: 4 });
  expect((await look('edit', edit({ ...run, title: 'Swim' }), newer)).again?.expect).toEqual({ task: 3, occurrence: { id: 'a-1', version: 4 } });
});

it('does not offer to finish, move, or edit a date that is settled or gone', async () => {
  const settled = (_s: wire.State, w: wire.WholeTask) => { date(w).status = 'skipped'; };
  for (const l of [await look('finish', { ...on, version: 1 }, settled), await look('move', { ...on, version: 1, to: null, time: null }, settled), await look('edit', edit({ ...run, title: 'Swim', dueDate: '2027-01-06' }, 'one'), settled), await look('finish', { ...on, version: 1 }, undefined, true)])
    expect([l.done, l.again]).toEqual([undefined, null]);
});

it('compares an edit field by field, and never calls it saved while one differs', async () => {
  const l = await look('edit', edit({ ...run, title: 'Swim', notes: 'At noon', dueDate: '2027-01-06', dueTime: '12:00', listId: 'home-list', tags: ['#Fun'] }));
  expect(l.done).toBeUndefined();
  expect(l.rows).toEqual([
    { name: 'Name', yours: 'Swim', now: 'Run' }, { name: 'Notes', yours: 'At noon', now: 'None' }, { name: 'Due date', yours: 'Wed, Jan 6, 2027', now: 'no date' },
    { name: 'Time', yours: '12:00 PM', now: 'None' }, { name: 'List', yours: 'Home', now: 'Inbox' }, { name: 'Tags', yours: '#fun', now: 'None' },
  ]);
});

it('keeps the text of an edit to a task that is gone', async () => {
  const l = await look('edit', edit({ ...run, title: 'Swim', notes: 'At noon' }), undefined, true);
  expect([l.again, l.rows]).toEqual([null, [{ name: 'Name', yours: 'Swim', now: 'Gone' }, { name: 'Notes', yours: 'At noon', now: 'Gone' }]]);
});

it('does not take an older copy, or someone else’s, for this one', async () => {
  const copy = (more: object) => look('copy', { task: 'a', title: 'Run' }, (s, w) => { w.task.createdAt = START - 9; s.space.tasks.push({ ...w.task, id: 'b', createdAt: START, ...more }); });
  expect((await copy({ createdAt: START - 1 })).done).toBeUndefined();
  expect((await copy({ createdBy: 'sam' })).done).toBeUndefined();
  expect((await copy({ deletedAt: START })).done).toBeUndefined();
});

const setting = (more: object) => (s: wire.State) => { s.me.settings = { ...s.me.settings, ...more } as never; };
const looks = (more: object) => (s: wire.State) => { s.character = { ...s.character!, ...more } as never; };
type Set = (s: wire.State, w: wire.WholeTask) => void;
/** Two conditions of the server that this change would both write over. */
type Pair = { [K in KindName]: [kind: K, what: string, args: Args<K>, before: Set, after: Set] }[KindName];
const face = { name: 'Rob', pronouns: '', appearance: { hair: 'long', skin: 'a' } };
const monthly = (more: object = {}) => ({ kind: 'calendar', freq: 'month', interval: 1, month: { mode: 'dates', days: [31] }, shortMonth: 'last-day', start: '2027-01-31', end: { type: 'never' }, ...more }) as NonNullable<TaskDraft['recurrence']>;
const series = (more: object = {}): TaskDraft => ({ ...run, recurrence: monthly(), dueDate: '2027-01-31', ...more });
/** The task repeats, and its open date has these details of its own. */
const repeats = (own: object | null, at: object = {}, more: object = {}): Set => (_s, w) => { Object.assign(w.task, series(more)); Object.assign(date(w), { scheduledDate: '2027-01-31', dueDate: '2027-01-31', dueTime: null, override: own, ...at }); };
const PAIRS: Pair[] = [
  ['edit', 'the same detail on the open date', edit(series({ notes: 'Mine' })), repeats(null), repeats({ notes: 'Gate code' })],
  ['edit', 'any detail of the open date, by a new schedule', edit(series({ recurrence: monthly({ interval: 2 }) })), repeats(null), repeats({ title: 'Run far' })],
  ['edit', 'the day of the open date, by a new schedule', edit(series({ recurrence: monthly({ interval: 2 }) })), repeats(null), repeats(null, { dueDate: '2027-02-02' })],
  ['edit', 'the time of the open date', edit(series({ dueTime: '09:00' })), repeats(null), repeats(null, { dueTime: '18:00' })],
  ['edit', 'the steps finished on the open date, by a new schedule', edit(series({ recurrence: monthly({ interval: 2 }) })), repeats(null), repeats(null, { doneSubtasks: ['s'] })],
  ['edit', 'the rule for short months', edit(series({ recurrence: monthly({ interval: 2 }) })), repeats(null), repeats(null, {}, { recurrence: monthly({ shortMonth: 'skip' }) })],
  ['wear', 'the other hand', { slot: 'mainHand', item: 'fishing-rod' }, () => undefined, (s) => { s.belongings.equipped = { offHand: 'lantern' }; }],
  ['buy', 'what is worn there', { item: 'fishing-rod', use: true }, () => undefined, (s) => { s.belongings.equipped = { mainHand: 'x' }; }],
  ['character', 'hair', face, looks({}), looks({ appearance: { hair: 'curly', skin: 'a' } })],
  ['character', 'skin', face, looks({}), looks({ appearance: { hair: 'short', skin: 'b' } })],
  ['character', 'pronouns', face, looks({}), looks({ pronouns: 'they' })],
  ['me', 'a setting', { patch: { settings: { theme: 'dark' } } }, setting({ theme: 'light' }), setting({ theme: 'system' })],
  ['me', 'the time for reminders', { patch: { settings: { allDayReminderTime: '07:00' } } }, setting({ allDayReminderTime: '08:00' }), setting({ allDayReminderTime: '09:30' })],
  ['outfit', 'one place', { items: { head: 'x' } }, (s) => { s.belongings.equipped = { head: 'y' }; }, (s) => { s.belongings.equipped = { head: 'y', waist: 'z' }; }],
  ['coat', 'the coat', { item: 'pet-dog', coat: 'red' }, (s) => items(s, { coat: 'cream' }), (s) => items(s, { coat: 'cocoa' })],
  ['list', 'the color', { space: 'maple', id: 'home-list', name: 'House', color: 'green', icon: 'leaf', had: [] }, () => undefined, (s) => { s.space.lists[0]!.color = 'plum'; }],
  ['list', 'the icon', { space: 'maple', id: 'home-list', name: 'House', color: 'green', icon: 'leaf', had: [] }, () => undefined, (s) => { s.space.lists[0]!.icon = 'home'; }],
  ['space', 'its name and what it shows', { space: 'home', patch: { name: 'Den', plain: true } }, () => undefined, (s) => { s.spaces[0]!.plain = true; }],
  ['unlist', 'its name', { id: 'home-list', name: 'Home' }, () => undefined, (s) => { s.space.lists[0]!.name = 'Garden'; }],
];
it.each(PAIRS)('%s: shows when %s was changed since the person looked', async (kind, _what, args, before, after) => {
  const shown = async (set: Set) => { const l = await look(kind, args as never, set as never); expect(l.done).toBeUndefined(); return [l.now, l.rows]; };
  expect(await shown(before)).not.toEqual(await shown(after));
});

it('names what differs in a character, a setting, an outfit, and a list', async () => {
  const c = await look('character', { name: 'Ro', pronouns: '', appearance: { hair: 'tousled', skin: 'honey', build: 'slim' } }, looks({ appearance: { hair: 'tousled', skin: 'peach', build: 'round' }, pronouns: 'they' }));
  expect(c.rows).toEqual([
    { name: 'Name', yours: 'Ro', now: 'Rob' }, { name: 'Pronouns', yours: 'None', now: 'they' }, { name: 'Build', yours: 'Narrow', now: 'Round' }, { name: 'Skin', yours: 'Honey', now: 'Peach' },
  ]);
  expect((await look('me', { patch: { settings: { theme: 'dark', game: false } } }, setting({ theme: 'system', game: true }))).rows).toEqual([
    { name: 'Theme', yours: 'Dark', now: 'Match device' }, { name: 'Character and rewards', yours: 'Off', now: 'On' },
  ]);
  expect((await look('outfit', { items: { head: null, pet: 'pet-dog' } }, (s) => { s.belongings.equipped = { head: 'gone' }; })).rows).toEqual([
    { name: 'Head', yours: 'Nothing', now: 'That item (gone)' }, { name: 'Pet', yours: expect.any(String), now: 'Nothing' },
  ]);
  expect((await look('list', { space: 'maple', id: 'home-list', name: 'House', color: 'plum', icon: 'leaf', had: [] })).rows).toEqual([
    { name: 'Name', yours: 'House', now: 'Home' }, { name: 'Color', yours: 'plum', now: 'green' },
  ]);
});

it('knows every part of a character by name', () => {
  expect(new Set(PARTS.map(([part]) => part))).toEqual(new Set(Object.keys(STARTER_LOOK)));
  expect(knownAppearance(STARTER_LOOK)).toBe(true);
  expect(knownAppearance({ ...STARTER_LOOK, hair: 'nobody drew this' })).toBe(false);
});

it('names what an edit of every date would replace on the open one, and nothing it would leave', async () => {
  const own = { notes: 'Gate code', title: 'Run far', assigneeId: 'robin' };
  expect((await look('edit', edit(series({ notes: 'Mine' })), repeats(own, { dueDate: '2027-02-02' }))).rows).toEqual([
    { name: 'Notes', yours: 'Mine', now: 'None' }, { name: 'Notes on Sun, Jan 31, 2027', yours: 'Mine', now: 'Gate code' },
  ]);
  expect((await look('edit', edit(series({ recurrence: monthly({ interval: 2, shortMonth: 'skip' }) })), repeats(own, { dueDate: '2027-02-02' }))).rows).toEqual([
    { name: 'Repeats', yours: 'Every 2 months on the 31st. Skips a month that is too short', now: 'Every month on the 31st. Uses the last day of a month that is too short' },
    { name: 'Name on Sun, Jan 31, 2027', yours: 'Run', now: 'Run far' }, { name: 'Notes on Sun, Jan 31, 2027', yours: 'None', now: 'Gate code' },
    { name: 'Moved from Sun, Jan 31, 2027', yours: 'Back on the schedule', now: 'Due Tue, Feb 2, 2027' },
  ]);
  // Saved as asked, so the details of one date say nothing against it.
  expect((await look('edit', edit(series()), repeats(own))).done).toBeDefined();
});

it('says what becomes of a moved date when repeats are turned off, and nothing when it stays', async () => {
  const off = (dueDate: string, dueTime: string | null = null) => look('edit', edit(series({ recurrence: null, dueDate, dueTime })), repeats(null, { dueDate: '2027-02-02', doneSubtasks: ['s'] }));
  const names = (await off('2027-02-02')).rows!.map((r) => r.name);
  expect(names).toContain('Finished steps on Sun, Jan 31, 2027');
  expect(names).not.toContain('Moved from Sun, Jan 31, 2027');
  expect((await off('2027-01-31')).rows).toContainEqual({ name: 'Moved from Sun, Jan 31, 2027', yours: 'Due Sun, Jan 31, 2027', now: 'Due Tue, Feb 2, 2027' });
  const timed = await look('edit', edit(series({ dueTime: '09:00' })), repeats(null, { dueTime: '18:00' }));
  expect(timed.rows).toContainEqual({ name: 'Time on Sun, Jan 31, 2027', yours: '9:00 AM', now: '6:00 PM' });
});

it('says that finished steps are cleared when a task begins to repeat, with or without a date', async () => {
  const on = (more: object): Set => (_s, w) => { Object.assign(date(w), { doneSubtasks: ['s'], ...more }); };
  const names = async (set: Set) => (await look('edit', edit(series()), set)).rows!.map((r) => r.name).filter((n) => n.startsWith('Finished'));
  expect(await names(on({ scheduledDate: '2027-01-05', dueDate: '2027-01-05' }))).toEqual(['Finished steps on Tue, Jan 5, 2027']);
  expect(await names(on({ scheduledDate: null, dueDate: null }))).toEqual(['Finished steps']);
  expect((await look('edit', edit({ ...run, title: 'Swim' }), on({}))).rows!.map((r) => r.name)).toEqual(['Name']);
});
