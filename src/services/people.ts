import type { Appearance } from '../art/character/compose.ts';
import type { Tx } from '../data/db.ts';
import { knownAppearance } from '../domain/appearance.ts';
import { checkLook } from '../domain/catalog.ts';
import { isTime, isZone } from '../domain/dates.ts';
import { DomainError } from '../domain/errors.ts';
import { levelFor } from '../domain/rewards.ts';
import type { Character, Id, Membership, Role, SavedLook, SpaceKind, TaskList, User, UserSettings, Workspace } from '../domain/types.ts';
import { read, requireMember, requireUser, write, type ServiceContext } from './context.ts';
import { syncReminder } from './reminders.ts';
import type { Equipped } from './shop.ts';

export interface SpaceSummary extends Workspace { role: Role }
export interface PartyMember { userId: Id; character: Character; equipped: Equipped; /** The coat of the companion with them. */ coat: string | null; level: number | null }

const clean = (s: string, max: number) => s.trim().replace(/\s+/g, ' ').slice(0, max);

export function peopleService(ctx: ServiceContext) {
  const now = () => ctx.clock.now();

  /** Work out the reminders for these dates again after something they depend on changed. */
  async function refreshReminders(tx: Tx, ids: Id[]): Promise<void> {
    for (const id of ids) {
      const occ = await tx.objectStore('occurrences').get(id);
      const task = occ && await tx.objectStore('tasks').get(occ.taskId);
      if (occ && task) await syncReminder(ctx, tx, task, occ, { keepRung: true });
    }
  }

  return {
    user: (actor: Id): Promise<User | undefined> => read(ctx, (tx) => tx.objectStore('users').get(actor)),
    character: (actor: Id): Promise<Character | undefined> => read(ctx, (tx) => tx.objectStore('characters').get(actor)),

    updateSettings(actor: Id, patch: Partial<UserSettings> & { timezone?: string; name?: string }): Promise<void> {
      return write(ctx, async (tx) => {
        const user = await requireUser(tx, actor);
        const { timezone, name, ...settings } = patch;
        if (timezone !== undefined && !isZone(timezone)) throw new DomainError('invalid', 'Choose a valid time zone.');
        if (settings.allDayReminderTime !== undefined && !isTime(settings.allDayReminderTime)) throw new DomainError('invalid', 'Enter a valid time.');
        await tx.objectStore('users').put({
          ...user, timezone: timezone ?? user.timezone, name: name === undefined ? user.name : clean(name, 40) || user.name, settings: { ...user.settings, ...settings },
        });
        if (timezone !== undefined || settings.allDayReminderTime !== undefined) await refreshReminders(tx, await tx.objectStore('reminders').index('byUser').getAllKeys(actor));
      });
    },

    saveCharacter(actor: Id, input: { name: string; pronouns: string; appearance: Appearance }): Promise<Character> {
      return write(ctx, async (tx) => {
        await requireUser(tx, actor);
        const name = clean(input.name, 24);
        if (!name) throw new DomainError('invalid', 'Give your character a name.');
        if (!knownAppearance(input.appearance)) throw new DomainError('invalid', 'That look uses an option this version does not have.');
        const had = await tx.objectStore('characters').get(actor);
        const next: Character = { userId: actor, name, pronouns: clean(input.pronouns, 24), appearance: input.appearance, looks: had?.looks ?? [], createdAt: had?.createdAt ?? now() };
        await tx.objectStore('characters').put(next);
        return next;
      });
    },

    saveLook(actor: Id, name: string, items: SavedLook['items']): Promise<void> {
      return write(ctx, async (tx) => {
        const c = await tx.objectStore('characters').get(actor);
        if (!c) throw new DomainError('not-found', 'Create a character first.');
        const worn = Object.fromEntries(Object.entries(items).filter(([, id]) => id));
        const problem = checkLook(worn);
        if (problem) throw new DomainError('invalid', problem);
        for (const itemId of Object.values(worn)) if (!(await tx.objectStore('inventory').get(`${actor}:${itemId}`))) throw new DomainError('not-owned', 'A look can only use things you own.');
        if (c.looks.length >= 8) throw new DomainError('invalid', 'You can keep eight looks. Remove one first.');
        c.looks.push({ id: ctx.newId(), name: clean(name, 24) || `Look ${c.looks.length + 1}`, items: worn });
        await tx.objectStore('characters').put(c);
      });
    },
    removeLook(actor: Id, lookId: Id): Promise<void> {
      return write(ctx, async (tx) => {
        const c = await tx.objectStore('characters').get(actor);
        if (c) await tx.objectStore('characters').put({ ...c, looks: c.looks.filter((l) => l.id !== lookId) });
      });
    },

    spaces: (actor: Id): Promise<SpaceSummary[]> => read(ctx, async (tx) => {
      const mine = await tx.objectStore('memberships').index('byUser').getAll(actor);
      const all = await Promise.all(mine.map(async (m) => ({ ...(await tx.objectStore('workspaces').get(m.workspaceId))!, role: m.role })));
      return all.sort((a, b) => Number(b.kind === 'personal') - Number(a.kind === 'personal') || a.createdAt - b.createdAt);
    }),

    createSpace(actor: Id, input: { name: string; kind: Exclude<SpaceKind, 'personal'>; plain: boolean }): Promise<Workspace> {
      return write(ctx, async (tx) => {
        await requireUser(tx, actor);
        const name = clean(input.name, 40);
        if (!name) throw new DomainError('invalid', 'Give the space a name.');
        const space: Workspace = { id: ctx.newId(), name, kind: input.kind, plain: input.plain, createdAt: now() };
        await tx.objectStore('workspaces').add(space);
        await tx.objectStore('memberships').add(membership(space.id, actor, 'owner'));
        return space;
      });
    },

    updateSpace(actor: Id, workspaceId: Id, patch: { name?: string; plain?: boolean }): Promise<void> {
      return write(ctx, async (tx) => {
        await requireMember(tx, actor, workspaceId, 'admin');
        const space = (await tx.objectStore('workspaces').get(workspaceId))!;
        await tx.objectStore('workspaces').put({ ...space, name: patch.name === undefined ? space.name : clean(patch.name, 40) || space.name, plain: patch.plain ?? space.plain });
      });
    },

    /** People already on this device who could be added. Real invitations need accounts. */
    addable: (actor: Id, workspaceId: Id): Promise<{ id: Id; name: string }[]> => read(ctx, async (tx) => {
      const members = new Set((await tx.objectStore('memberships').index('byWorkspace').getAll(workspaceId)).map((m) => m.userId));
      if (!members.has(actor)) return [];
      return (await tx.objectStore('users').getAll()).filter((u) => !members.has(u.id)).map((u) => ({ id: u.id, name: u.name }));
    }),

    addMember(actor: Id, workspaceId: Id, userId: Id): Promise<void> {
      return write(ctx, async (tx) => {
        await requireMember(tx, actor, workspaceId, 'admin');
        const space = (await tx.objectStore('workspaces').get(workspaceId))!;
        if (space.kind === 'personal') throw new DomainError('invalid', 'A personal space has one member.');
        await requireUser(tx, userId);
        if (await tx.objectStore('memberships').get(`${workspaceId}:${userId}`)) return;
        await tx.objectStore('memberships').add(membership(workspaceId, userId, 'member'));
      });
    },

    setRole(actor: Id, workspaceId: Id, userId: Id, role: Exclude<Role, 'owner'>): Promise<void> {
      return write(ctx, async (tx) => {
        await requireMember(tx, actor, workspaceId, 'owner');
        const m = await requireMember(tx, userId, workspaceId);
        if (m.role === 'owner') throw new DomainError('invalid', 'The owner keeps the owner role.');
        await tx.objectStore('memberships').put({ ...m, role });
      });
    },

    /** Leave a space, or remove someone from it. Their open assignments become unassigned, and reminders go to someone still there. */
    removeMember(actor: Id, workspaceId: Id, userId: Id): Promise<void> {
      return write(ctx, async (tx) => {
        if (actor !== userId) await requireMember(tx, actor, workspaceId, 'admin');
        const m = await requireMember(tx, userId, workspaceId);
        if (m.role === 'owner') throw new DomainError('invalid', 'The owner cannot leave their own space.');
        await tx.objectStore('memberships').delete(m.id);
        for (const t of await tx.objectStore('tasks').index('byWorkspace').getAll(workspaceId)) {
          if (t.assigneeId === userId) await tx.objectStore('tasks').put({ ...t, assigneeId: null, version: t.version + 1 });
        }
        for (const o of await tx.objectStore('occurrences').index('byWorkspace').getAll(workspaceId)) {
          if (o.status === 'open' && o.override?.assigneeId === userId) await tx.objectStore('occurrences').put({ ...o, override: { ...o.override, assigneeId: null }, version: o.version + 1 });
        }
        const theirs = await tx.objectStore('reminders').index('byUser').getAll(userId);
        await refreshReminders(tx, theirs.filter((r) => r.workspaceId === workspaceId).map((r) => r.id));
      });
    },

    updateSharing(actor: Id, workspaceId: Id, patch: Partial<Pick<Membership, 'shareCharacter' | 'shareProgress'>>): Promise<void> {
      return write(ctx, async (tx) => {
        const m = await requireMember(tx, actor, workspaceId);
        await tx.objectStore('memberships').put({ ...m, ...patch });
      });
    },

    /** Characters other members chose to share. Never coins, inventory, or counts. */
    party: (actor: Id, workspaceId: Id): Promise<PartyMember[]> => read(ctx, async (tx) => {
      if (!(await tx.objectStore('memberships').get(`${workspaceId}:${actor}`))) throw new DomainError('forbidden', 'You are not a member of that space.');
      const out: PartyMember[] = [];
      for (const m of await tx.objectStore('memberships').index('byWorkspace').getAll(workspaceId)) {
        const character = m.userId !== actor && m.shareCharacter ? await tx.objectStore('characters').get(m.userId) : undefined;
        if (!character) continue;
        const worn = await tx.objectStore('equipment').index('byUser').getAll(m.userId);
        const pet = worn.find((e) => e.slot === 'pet');
        const coat = (pet && (await tx.objectStore('inventory').get(`${m.userId}:${pet.itemId}`))?.coat) ?? null;
        const xp = m.shareProgress ? (await tx.objectStore('ledger').index('byUser').getAll(m.userId)).reduce((n, e) => n + e.xp, 0) : null;
        out.push({ userId: m.userId, character: { ...character, looks: [] }, equipped: Object.fromEntries(worn.map((e) => [e.slot, e.itemId])), coat, level: xp === null ? null : levelFor(xp).level });
      }
      return out;
    }),

    saveList(actor: Id, workspaceId: Id, input: Pick<TaskList, 'name' | 'color' | 'icon'> & { id?: Id }): Promise<TaskList> {
      return write(ctx, async (tx) => {
        await requireMember(tx, actor, workspaceId);
        const name = clean(input.name, 40);
        if (!name) throw new DomainError('invalid', 'Give the list a name.');
        const store = tx.objectStore('lists');
        const had = input.id ? await store.get(input.id) : undefined;
        if (input.id && had?.workspaceId !== workspaceId) throw new DomainError('not-found', 'That list no longer exists.');
        const position = had?.position ?? (await store.index('byWorkspace').count(workspaceId));
        const next: TaskList = { id: had?.id ?? ctx.newId(), workspaceId, name, color: input.color, icon: input.icon, position, archivedAt: null };
        await store.put(next);
        return next;
      });
    },

    /** Remove a list, which only an owner or admin may do. Its tasks move to the inbox, and history keeps its name. */
    removeList(actor: Id, listId: Id): Promise<void> {
      return write(ctx, async (tx) => {
        const list = await tx.objectStore('lists').get(listId);
        if (!list) return;
        await requireMember(tx, actor, list.workspaceId, 'admin');
        for (const t of await tx.objectStore('tasks').index('byWorkspace').getAll(list.workspaceId)) if (t.listId === listId) await tx.objectStore('tasks').put({ ...t, listId: null, version: t.version + 1 });
        await tx.objectStore('lists').delete(listId);
      });
    },
  };
}

const membership = (workspaceId: Id, userId: Id, role: Role): Membership =>
  ({ id: `${workspaceId}:${userId}`, workspaceId, userId, role, shareCharacter: false, shareProgress: false });
