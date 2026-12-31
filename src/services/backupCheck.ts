import { STORES, type Meta, type StoreName, type Stores } from '../data/db.ts';
import { knownAppearance } from '../domain/appearance.ts';
import { checkLook, findItem, hasCoat, SLOTS } from '../domain/catalog.ts';
import { isDate, isTime, isZone } from '../domain/dates.ts';
import { validateRule, WEEKDAYS, type RecurrenceRule } from '../domain/recurrence.ts';
import { REWARDS } from '../domain/rewards.ts';
import {
  LIST_COLORS, LIST_ICONS, type Character, type Decoration, type EquipmentSlot, type InventoryItem, type Membership, type Reminder, type RewardLedgerEntry, type Task, type TaskList, type TaskOccurrence, type User, type Workspace,
} from '../domain/types.ts';

/**
 * Decides whether a set of stored rows is complete and consistent enough to
 * run the app on. It runs on a backup before anything is replaced, and again
 * on what was written, before that write is allowed to stand.
 */

/** Far past anything a household would reach, and small enough to read safely. */
export const LIMITS = { characters: 60_000_000, rows: 300_000 };

/** A value has the right shape, or a short note on what is wrong with it. */
type Check = (v: unknown) => string | null;
const text = (max: number, min = 0): Check => (v) => (typeof v === 'string' && v.length >= min && v.length <= max ? null : `needs text of ${min} to ${max} characters`);
const id = text(200, 1);
const whole = (min: number, max: number): Check => (v) => (Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max ? null : `needs a whole number from ${min} to ${max}`);
const moment = whole(0, 8_640_000_000_000_000);
/** When a reminder rings. A year typed as 0027 is a real date, long before the first moment above. */
const ringing = whole(-8_640_000_000_000_000, 8_640_000_000_000_000);
const flag: Check = (v) => (typeof v === 'boolean' ? null : 'needs true or false');
const one = (...allowed: readonly unknown[]): Check => (v) => (allowed.includes(v) ? null : 'has a value this version does not know');
const like = (ok: (v: string) => boolean, what: string): Check => (v) => (typeof v === 'string' && ok(v) ? null : `needs ${what}`);
const date = like(isDate, 'a date'), time = like(isTime, 'a time'), zone = like(isZone, 'a time zone');
const maybe = (c: Check): Check => (v) => (v === null ? null : c(v));
const list = (c: Check, max: number): Check => (v) => {
  if (!Array.isArray(v) || v.length > max) return `needs a list of at most ${max}`;
  for (const x of v) { const p = c(x); if (p) return `has an entry that ${p}`; }
  return null;
};
const shape = (fields: Record<string, Check>, optional: Record<string, Check> = {}): Check => (v) => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return 'needs a record';
  const r = v as Record<string, unknown>;
  for (const [k, c] of Object.entries(fields)) { const p = c(r[k]); if (p) return `field ${k} ${p}`; }
  for (const [k, c] of Object.entries(optional)) if (r[k] !== undefined) { const p = c(r[k]); if (p) return `field ${k} ${p}`; }
  return null;
};
const either = (tag: string, kinds: Record<string, Check>): Check => (v) => {
  const c = kinds[String((v as Record<string, unknown> | null)?.[tag])];
  return c ? c(v) : `field ${tag} has a value this version does not know`;
};
const also = (first: Check, then: Check): Check => (v) => first(v) ?? then(v);

const end = either('type', { never: shape({}), until: shape({ date }), count: shape({ count: whole(1, 999) }) });
const weekday = one(...WEEKDAYS), unit = one('day', 'week', 'month', 'year');
const month = either('mode', { dates: shape({ days: list(whole(-1, 31), 32) }), ordinal: shape({ ordinal: one(1, 2, 3, 4, -1), day: one(...WEEKDAYS, 'weekday', 'weekend') }) });
const rule = also(either('kind', {
  calendar: shape({ freq: unit, interval: whole(1, 999), shortMonth: one('last-day', 'skip'), start: date, end }, { weekdays: list(weekday, 7), month }),
  'after-completion': shape({ interval: whole(1, 999), unit, start: date, end }),
}), (v) => (validateRule(v as RecurrenceRule) ? 'names no usable schedule' : null));
const reminderSpec = either('type', { 'at-due': shape({}), before: shape({ minutes: whole(1, 86_400) }), exact: shape({ date, time }) });
// Wider than any form allows, because the first version set no limit on some of these.
const steps = list(shape({ id, title: text(100_000, 1) }), 10_000);
const content = { title: text(1000, 1), notes: text(10_000), priority: one(0, 1, 2, 3), tags: list(text(100_000, 1), 12), effort: one(...Object.keys(REWARDS)), assigneeId: maybe(id), subtasks: steps };
const wornItems = shape({}, Object.fromEntries(SLOTS.map((s) => [s.id, maybe(id)])));

const ROWS: Record<StoreName, Check> = {
  meta: shape({ key: one('app'), mode: one('demo', 'own'), actorId: id, schema: whole(1, 1000) }),
  users: shape({ id, name: text(40, 1), timezone: zone, settings: shape({ theme: one('system', 'light', 'dark'), game: flag, reduceMotion: flag, allDayReminderTime: time, browserNotifications: flag }) }),
  workspaces: shape({ id, name: text(40, 1), kind: one('personal', 'household', 'team', 'group'), plain: flag, createdAt: moment }),
  memberships: shape({ id, workspaceId: id, userId: id, role: one('owner', 'admin', 'member'), shareCharacter: flag, shareProgress: flag }),
  lists: shape({ id, workspaceId: id, name: text(40, 1), color: one(...LIST_COLORS), icon: one(...LIST_ICONS), position: whole(0, 100_000), archivedAt: maybe(moment) }),
  tasks: shape({
    ...content, id, workspaceId: id, version: whole(1, 1e9), revision: whole(1, 1e9), createdBy: id, createdAt: moment, updatedAt: moment, archivedAt: maybe(moment), deletedAt: maybe(moment),
    listId: maybe(id), dueDate: maybe(date), dueTime: maybe(time), timezone: zone, reminder: maybe(reminderSpec), recurrence: maybe(rule),
  }),
  occurrences: shape({
    id, taskId: id, workspaceId: id, revision: whole(0, 1e9), position: whole(1, 1e9), version: whole(1, 1e9), scheduledDate: maybe(date), dueDate: maybe(date), dueTime: maybe(time),
    status: one('open', 'done', 'skipped'), override: maybe(shape({}, content)), doneSubtasks: list(id, 10_000), settledAt: maybe(moment), settledBy: maybe(id), completions: whole(0, 1e9), successorId: maybe(id),
    record: maybe(shape({ ...content, listId: maybe(id), listName: maybe(text(40)), timezone: zone, settledByName: text(40) }, { approximate: one(true) })),
  }),
  reminders: shape({ id, taskId: id, workspaceId: id, userId: id, dueAt: ringing, fireAt: ringing, status: one('scheduled', 'dismissed'), deliveredAt: maybe(moment), attempts: whole(0, 1000), holdUntil: maybe(moment) }),
  characters: shape({ userId: id, name: text(24, 1), pronouns: text(24), appearance: (v) => (knownAppearance(v) ? null : 'uses an option this version does not have'), looks: list(shape({ id, name: text(24, 1), items: wornItems }), 8), createdAt: moment }),
  inventory: shape({ id, userId: id, itemId: id, acquiredAt: moment, nickname: maybe(text(24, 1)) }, { coat: maybe(id) }),
  equipment: shape({ id, userId: id, slot: one(...SLOTS.map((s) => s.id)), itemId: id }),
  decorations: shape({ id, userId: id, itemId: id }),
  ledger: shape({ id, userId: id, kind: one('task-reward', 'task-reversal', 'purchase', 'demo-grant'), coins: whole(-1e9, 1e9), xp: whole(-1e9, 1e9), key: text(500, 1), occurrenceId: maybe(id), itemId: maybe(id), requestId: maybe(id), use: maybe(flag), createdAt: moment }),
};

const WHAT: Record<StoreName, string> = {
  meta: 'app record', users: 'person', workspaces: 'space', memberships: 'membership', lists: 'list', tasks: 'task', occurrences: 'task date', reminders: 'reminder',
  characters: 'character', inventory: 'owned item', equipment: 'worn item', decorations: 'garden piece', ledger: 'reward entry',
};

export interface CheckResult { problems: string[]; warnings: string[] }

/** Problems mean the data cannot be used. Warnings are oddities worth mentioning that do no harm. */
export function checkStores(stores: Stores): CheckResult {
  const problems: string[] = [], warnings: string[] = [];
  const bad = (what: string) => { if (problems.length < 20) problems.push(what); };
  const total = STORES.reduce((n, s) => n + stores[s].length, 0);
  if (total > LIMITS.rows) return { problems: [`It holds ${total.toLocaleString('en-US')} records, more than Questkeep can load.`], warnings };

  for (const store of STORES) {
    const seen = new Set<unknown>();
    stores[store].forEach((row, i) => {
      const p = ROWS[store](row);
      if (p) return bad(`The ${WHAT[store]} at position ${i + 1} ${p}.`);
      const key = (row as Record<string, unknown>)[store === 'meta' ? 'key' : store === 'characters' ? 'userId' : 'id'];
      if (seen.has(key)) bad(`Two ${WHAT[store]} records share one id.`);
      seen.add(key);
    });
  }
  // The rest assumes every row has the right shape.
  if (problems.length) return { problems, warnings };

  const meta = stores.meta as Meta[], users = stores.users as User[], spaces = stores.workspaces as Workspace[], memberships = stores.memberships as Membership[];
  const lists = stores.lists as TaskList[], tasks = stores.tasks as Task[], occurrences = stores.occurrences as TaskOccurrence[], reminders = stores.reminders as Reminder[];
  const inventory = stores.inventory as InventoryItem[], equipment = stores.equipment as EquipmentSlot[], ledger = stores.ledger as RewardLedgerEntry[];
  const people = new Set(users.map((u) => u.id)), member = new Set(memberships.map((m) => m.id));
  const spaceById = new Map(spaces.map((s) => [s.id, s])), listById = new Map(lists.map((l) => [l.id, l])), taskById = new Map(tasks.map((t) => [t.id, t])), occById = new Map(occurrences.map((o) => [o.id, o]));

  if (meta.length !== 1) return { problems: ['It does not say who it belongs to.'], warnings };
  if (!people.has(meta[0]!.actorId)) bad('The person it belongs to is missing.');
  if (!memberships.some((m) => m.userId === meta[0]!.actorId)) bad('The person it belongs to has no space.');

  for (const m of memberships) {
    if (m.id !== `${m.workspaceId}:${m.userId}`) bad('A membership has the wrong id.');
    if (!people.has(m.userId) || !spaceById.has(m.workspaceId)) bad('A membership points to a person or space that is missing.');
  }
  for (const s of spaces) {
    const here = memberships.filter((m) => m.workspaceId === s.id);
    if (here.filter((m) => m.role === 'owner').length !== 1) bad(`The space ${s.name} needs exactly one owner.`);
    if (s.kind === 'personal' && here.length !== 1) bad('A personal space belongs to more than one person.');
  }
  for (const l of lists) if (!spaceById.has(l.workspaceId)) bad(`The list ${l.name} belongs to no space.`);
  for (const t of tasks) {
    if (!spaceById.has(t.workspaceId)) bad(`The task “${t.title}” belongs to no space.`);
    if (!people.has(t.createdBy)) bad(`The task “${t.title}” was added by someone missing.`);
    if (t.listId && listById.get(t.listId)?.workspaceId !== t.workspaceId) bad(`The task “${t.title}” is in a list that is missing or in another space.`);
    if (t.assigneeId && !member.has(`${t.workspaceId}:${t.assigneeId}`)) bad(`The task “${t.title}” is assigned to someone outside its space.`);
    if (t.recurrence && t.dueDate !== t.recurrence.start) bad(`The task “${t.title}” has a start date that disagrees with its schedule.`);
  }

  const open = new Set<string>(), places = new Set<string>(), latest = new Map<string, number>();
  const paid = new Map<string, number>();
  for (const e of ledger) if (e.kind === 'task-reward' || e.kind === 'task-reversal') paid.set(e.occurrenceId ?? '', (paid.get(e.occurrenceId ?? '') ?? 0) + (e.kind === 'task-reward' ? 1 : -1));
  // The first version could write over a finished date and leave its reward behind. Those coins are kept, so a date may hold rewards besides its own.
  const returned = new Set(ledger.filter((e) => e.kind === 'task-reversal').map((e) => e.key.slice('reversal:'.length)));
  const standing = new Set(ledger.filter((e) => e.kind === 'task-reward').map((e) => e.key.slice('reward:'.length)).filter((k) => !returned.has(k)));
  let extra = 0;
  for (const o of occurrences) {
    const t = taskById.get(o.taskId);
    if (!t || t.workspaceId !== o.workspaceId) { bad('A task date belongs to a task that is missing or in another space.'); continue; }
    const name = `“${t.title}”`;
    if (o.revision > t.revision) bad(`A date of ${name} comes from a schedule that does not exist yet.`);
    if (o.revision > 0) {
      const place = `${o.taskId}|${o.revision}|${o.position}`;
      if (places.has(place)) bad(`Two dates of ${name} hold the same place in its schedule.`);
      places.add(place);
    }
    if (o.status === 'open') {
      if (open.has(o.taskId)) bad(`The task ${name} has more than one open date.`);
      open.add(o.taskId);
      if (o.revision !== t.revision) bad(`The open date of ${name} is from an old schedule.`);
      if (o.settledAt !== null || o.settledBy !== null || o.record || o.successorId) bad(`An open date of ${name} is marked as finished.`);
      const a = o.override?.assigneeId;
      if (a && !member.has(`${t.workspaceId}:${a}`)) bad(`A date of ${name} is assigned to someone outside its space.`);
      extra += Math.max(0, paid.get(o.id) ?? 0);
    } else {
      if (o.settledAt === null || !o.record || !o.settledBy || !people.has(o.settledBy)) bad(`A finished date of ${name} does not say who finished it or when.`);
      if (o.revision === t.revision && o.successorId && !occById.has(o.successorId)) bad(`A finished date of ${name} is followed by one that is missing.`);
      const due = o.status === 'done' ? 1 : 0, net = paid.get(o.id) ?? 0;
      if (net < due || (due && !standing.has(`${o.id}:${o.completions}`))) bad(`The reward for ${name} does not match its history.`);
      else extra += net - due;
    }
    latest.set(o.taskId, 1);
  }
  if (tasks.some((t) => !latest.has(t.id))) bad('A task has no dates at all.');
  if (extra) warnings.push(`${extra} ${extra === 1 ? 'reward was' : 'rewards were'} paid for a finished date that an earlier version opened again by mistake. The coins are kept.`);

  for (const r of reminders) {
    const o = occById.get(r.id);
    if (o?.status !== 'open' || o.taskId !== r.taskId || o.workspaceId !== r.workspaceId) bad('A reminder belongs to a task date that is missing or finished.');
    if (!member.has(`${r.workspaceId}:${r.userId}`)) bad('A reminder is for someone outside its space.');
  }

  const keys = new Set<string>(), rewards = new Map<string, RewardLedgerEntry>(), bought = new Set<string>();
  for (const e of ledger) {
    if (keys.has(e.key)) bad('Two reward entries share one key.');
    keys.add(e.key);
    if (!people.has(e.userId)) bad('A reward entry belongs to someone missing.');
    if (e.kind === 'task-reward') {
      rewards.set(e.key.slice('reward:'.length), e);
      if (!e.occurrenceId || !e.key.startsWith(`reward:${e.occurrenceId}:`) || !/^[1-9]\d*$/.test(e.key.slice(`reward:${e.occurrenceId}:`.length))) bad('A reward does not name the task it is for.');
      if (!Object.values(REWARDS).some((r) => r.coins === e.coins && r.xp === e.xp)) bad('A reward has an amount no task pays.');
    } else if (e.kind === 'purchase') {
      const it = findItem(e.itemId ?? '');
      if (!it || e.key !== `purchase:${e.userId}:${it.id}` || e.coins > 0 || e.xp !== 0) bad('A purchase is not valid.');
      else bought.add(`${e.userId}:${it.id}`);
    } else if (e.kind === 'demo-grant' && meta[0]!.mode !== 'demo') bad('It has demo coins in a real account.');
  }
  for (const e of ledger) {
    if (e.kind !== 'task-reversal') continue;
    const of = rewards.get(e.key.slice('reversal:'.length));
    if (!of || of.coins !== -e.coins || of.xp !== -e.xp || of.userId !== e.userId) bad('An undone reward does not match the one it returns.');
  }

  const owned = new Set(inventory.map((i) => i.id));
  const owns = (row: { userId: string; itemId: string }) => owned.has(`${row.userId}:${row.itemId}`);
  for (const i of inventory) if (i.id !== `${i.userId}:${i.itemId}` || !people.has(i.userId) || !findItem(i.itemId) || !bought.has(i.id)) bad('An owned item is unknown or was never bought.');
  // A later version may sell these. This one has no picture for them.
  if (inventory.some((i) => findItem(i.itemId)?.upcoming)) bad('It has an item from a newer version of Questkeep. Update this one first.');
  for (const i of inventory) if (!hasCoat(findItem(i.itemId) ?? {}, i.coat)) bad('A pet has a coat it does not come in.');
  if (bought.size !== inventory.length) bad('Something was bought but never delivered.');
  for (const e of equipment) if (e.id !== `${e.userId}:${e.slot}` || !owns(e)) bad('Someone is wearing an item they do not own.');
  for (const u of users) {
    const problem = checkLook(Object.fromEntries(equipment.filter((e) => e.userId === u.id).map((e) => [e.slot, e.itemId])));
    if (problem) bad(problem);
  }
  for (const d of stores.decorations as Decoration[]) if (d.id !== `${d.userId}:${d.itemId}` || !owns(d) || findItem(d.itemId)?.slot !== null) bad('A garden piece is unknown or not owned.');
  for (const c of stores.characters as Character[]) {
    if (!people.has(c.userId)) bad('A character belongs to someone missing.');
    for (const l of c.looks) { const problem = checkLook(l.items); if (problem) bad(problem); }
  }
  return { problems, warnings };
}
