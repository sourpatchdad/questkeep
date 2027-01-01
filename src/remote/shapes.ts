import type { Appearance } from '../art/character/compose.ts';
import type { Character, Reminder, SavedLook, Task, TaskList, TaskOccurrence, UserSettings, Workspace } from '../domain/types.ts';
import type { Member } from '../domain/views.ts';
import type { AppData } from '../services/load.ts';
import type { DueReminder } from '../services/reminders.ts';
import type { Belongings } from '../services/shop.ts';
import type * as wire from './wire.ts';

/*
 * What the server says, as the shapes the screens already use. The server
 * checked every value, and the choices it checked against come from this app.
 */

export const taskOf = (t: wire.TaskAnswer): Task => t as Task;
export const dateOf = ({ dueAt: _at, ...o }: wire.DateAnswer): TaskOccurrence => o as TaskOccurrence;
export const spaceOf = ({ id, name, kind, plain, createdAt }: wire.SpaceAnswer): Workspace => ({ id, name, kind: kind as Workspace['kind'], plain, createdAt });
export const listOf = (l: wire.ListAnswer): TaskList => ({ ...l, archivedAt: null }) as TaskList;

export const characterOf = (userId: string, c: wire.CharacterAnswer): Character =>
  ({ userId, name: c.name, pronouns: c.pronouns, appearance: c.appearance as unknown as Appearance, looks: c.looks as SavedLook[], createdAt: c.createdAt });

export const belongingsOf = (userId: string, b: wire.Belongings): Belongings => ({
  wallet: b.wallet, equipped: b.equipped, placed: b.placed,
  inventory: b.inventory.map((i) => ({ id: `${userId}:${i.itemId}`, userId, itemId: i.itemId, acquiredAt: i.acquiredAt, nickname: i.nickname, ...(i.coat ? { coat: i.coat } : {}) })),
});

const memberOf = (workspaceId: string, m: wire.Member): Member => {
  const role = m.role as Member['role'];
  return { userId: m.userId, name: m.name, role, ...(m.active === false ? { off: true as const } : {}), membership: { id: `${workspaceId}:${m.userId}`, workspaceId, userId: m.userId, role, shareCharacter: m.shareCharacter, shareProgress: m.shareProgress } };
};

const reminderOf = (userId: string, r: wire.DueReminder): DueReminder => {
  const reminder: Reminder = { id: r.id, taskId: r.taskId, workspaceId: r.workspaceId, userId, dueAt: r.dueAt, fireAt: r.fireAt, status: 'scheduled', deliveredAt: null, attempts: 0, holdUntil: null };
  return { reminder, title: r.title, workspaceName: r.workspaceName, dueDate: r.dueDate, dueTime: r.dueTime };
};

export function dataOf(s: wire.State): AppData {
  const me = s.me.id, space = s.space;
  return {
    session: { key: 'app', mode: 'own', actorId: me, schema: 0 },
    user: { id: me, name: s.me.name, timezone: s.me.timezone, settings: s.me.settings as unknown as UserSettings },
    character: s.character && characterOf(me, s.character),
    belongings: belongingsOf(me, s.belongings),
    spaces: s.spaces.map((x) => ({ ...spaceOf(x), role: x.role as Member['role'], dueToday: x.dueToday })),
    space: {
      space: spaceOf(space.space), zone: space.zone, me: memberOf(space.space.id, space.me), members: space.members.map((m) => memberOf(space.space.id, m)),
      lists: space.lists.map(listOf), tasks: space.tasks.map(taskOf), occurrences: space.occurrences.map(dateOf),
    },
    party: [],
    reminders: s.reminders.map((r) => reminderOf(me, r)),
  };
}
