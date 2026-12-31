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
  ['list', { space: 'home', id: null, name: 'Home', color: 'green', icon: 'leaf', had: ['home-list'] }, (s) => { s.space.lists.push({ ...s.space.lists[0]!, id: 'new' }); }],
  ['unlist', { id: 'home-list', name: 'Home' }, (s) => { s.space.lists = []; }],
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
/** Two conditions of the server that this change would both write over. */
type Pair = { [K in KindName]: [kind: K, what: string, args: Args<K>, before: (s: wire.State) => void, after: (s: wire.State) => void] }[KindName];
const face = { name: 'Rob', pronouns: '', appearance: { hair: 'long', skin: 'a' } };
const PAIRS: Pair[] = [
  ['character', 'hair', face, looks({}), looks({ appearance: { hair: 'curly', skin: 'a' } })],
  ['character', 'skin', face, looks({}), looks({ appearance: { hair: 'short', skin: 'b' } })],
  ['character', 'pronouns', face, looks({}), looks({ pronouns: 'they' })],
  ['me', 'a setting', { patch: { settings: { theme: 'dark' } } }, setting({ theme: 'light' }), setting({ theme: 'system' })],
  ['me', 'the time for reminders', { patch: { settings: { allDayReminderTime: '07:00' } } }, setting({ allDayReminderTime: '08:00' }), setting({ allDayReminderTime: '09:30' })],
  ['outfit', 'one place', { items: { head: 'x' } }, (s) => { s.belongings.equipped = { head: 'y' }; }, (s) => { s.belongings.equipped = { head: 'y', waist: 'z' }; }],
  ['coat', 'the coat', { item: 'pet-dog', coat: 'red' }, (s) => items(s, { coat: 'cream' }), (s) => items(s, { coat: 'cocoa' })],
  ['list', 'the color', { space: 'home', id: 'home-list', name: 'House', color: 'green', icon: 'leaf', had: [] }, () => undefined, (s) => { s.space.lists[0]!.color = 'plum'; }],
  ['list', 'the icon', { space: 'home', id: 'home-list', name: 'House', color: 'green', icon: 'leaf', had: [] }, () => undefined, (s) => { s.space.lists[0]!.icon = 'home'; }],
  ['space', 'its name and what it shows', { space: 'home', patch: { name: 'Den', plain: true } }, () => undefined, (s) => { s.spaces[0]!.plain = true; }],
  ['unlist', 'its name', { id: 'home-list', name: 'Home' }, () => undefined, (s) => { s.space.lists[0]!.name = 'Garden'; }],
];
it.each(PAIRS)('%s: shows when %s was changed since the person looked', async (kind, _what, args, before, after) => {
  const shown = async (set: (s: wire.State) => void) => { const l = await look(kind, args as never, set as never); expect(l.done).toBeUndefined(); return [l.now, l.rows]; };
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
  expect((await look('list', { space: 'home', id: 'home-list', name: 'House', color: 'plum', icon: 'leaf', had: [] })).rows).toEqual([
    { name: 'Name', yours: 'House', now: 'Home' }, { name: 'Color', yours: 'plum', now: 'green' },
  ]);
});

it('knows every part of a character by name', () => {
  expect(new Set(PARTS.map(([part]) => part))).toEqual(new Set(Object.keys(STARTER_LOOK)));
  expect(knownAppearance(STARTER_LOOK)).toBe(true);
  expect(knownAppearance({ ...STARTER_LOOK, hair: 'nobody drew this' })).toBe(false);
});
