import type { Meta } from '../data/db.ts';
import { DomainError } from '../domain/errors.ts';
import type { Character, Decoration, EquipmentSlot, InventoryItem, Membership, Reminder, RewardLedgerEntry, Task, TaskList, TaskOccurrence, User, Workspace } from '../domain/types.ts';
import { openBackup } from '../services/backupFile.ts';

/*
 * From a backup of the browser version to what the server takes. The file is
 * checked and brought up to date here, by the code that wrote it. Only the
 * person's own space leaves the device. Other spaces and other people stay in
 * the file.
 */

export interface Packed {
  savedAt: string | null;
  /** Spaces that stay behind, by name. */
  left: string[];
  warnings: string[];
  /** The body of `POST /me/import`. */
  body: ReturnType<typeof bodyOf>;
}

export function pack(text: string): Packed {
  const { stores, preview } = openBackup(text);
  if (preview.mode === 'demo') throw new DomainError('invalid', 'That backup is from the demo, so there is nothing of yours to bring.');
  const { actorId } = (stores.meta as Meta[])[0]!;
  const mine = new Set((stores.memberships as Membership[]).filter((m) => m.userId === actorId).map((m) => m.workspaceId));
  const spaces = stores.workspaces as Workspace[], home = spaces.find((s) => s.kind === 'personal' && mine.has(s.id));
  if (!home) throw new DomainError('invalid', 'That backup has no personal space to bring.');
  return { savedAt: preview.savedAt, left: spaces.filter((s) => s !== home).map((s) => s.name), warnings: preview.warnings, body: savable(bodyOf(stores as never, home, actorId)) };
}

/** A server cannot hold half an emoji or a zero byte. The browser version can have cut a name through the middle of one. */
const savable = <T>(body: T): T => JSON.parse(JSON.stringify(body), (_, v: unknown) => (typeof v === 'string' ? v.replace(/[\0\p{Surrogate}]/gu, '') : v)) as T;

interface Rows {
  users: User[]; lists: TaskList[]; tasks: Task[]; occurrences: TaskOccurrence[]; reminders: Reminder[]; characters: Character[];
  inventory: InventoryItem[]; equipment: EquipmentSlot[]; decorations: Decoration[]; ledger: RewardLedgerEntry[];
}

/** Each field is named, so nothing leaves the device only because it was in the file. */
function bodyOf(rows: Rows, home: Workspace, me: string) {
  const here = (x: { workspaceId: string }) => x.workspaceId === home.id, own = (x: { userId: string }) => x.userId === me;
  const { browserNotifications: _, ...settings } = rows.users.find((u) => u.id === me)!.settings;
  const character = rows.characters.find(own);
  return {
    me, name: home.name, plain: home.plain,
    settings: { theme: settings.theme, game: settings.game, reduceMotion: settings.reduceMotion, allDayReminderTime: settings.allDayReminderTime },
    lists: rows.lists.filter(here).map(({ id, name, color, icon, position }) => ({ id, name, color, icon, position })),
    tasks: rows.tasks.filter(here).map((t) => ({
      id: t.id, version: t.version, revision: t.revision, createdAt: t.createdAt, updatedAt: t.updatedAt, archivedAt: t.archivedAt, deletedAt: t.deletedAt,
      draft: {
        title: t.title, notes: t.notes, listId: t.listId, dueDate: t.dueDate, dueTime: t.dueTime, timezone: t.timezone, reminder: t.reminder, priority: t.priority, tags: t.tags,
        assigneeId: t.assigneeId, effort: t.effort, subtasks: t.subtasks, recurrence: t.recurrence,
      },
    })),
    dates: rows.occurrences.filter(here).map((o) => ({
      id: o.id, taskId: o.taskId, revision: o.revision, position: o.position, version: o.version, scheduledDate: o.scheduledDate, dueDate: o.dueDate, dueTime: o.dueTime, status: o.status,
      override: o.override, doneSubtasks: o.doneSubtasks, settledAt: o.settledAt, settledBy: o.settledBy, completions: o.completions, successorId: o.successorId,
      record: o.record && {
        title: o.record.title, notes: o.record.notes, priority: o.record.priority, tags: o.record.tags, effort: o.record.effort, assigneeId: o.record.assigneeId, subtasks: o.record.subtasks,
        listId: o.record.listId, listName: o.record.listName, timezone: o.record.timezone, settledByName: o.record.settledByName, approximate: !!o.record.approximate,
      },
    })),
    reminders: rows.reminders.filter(here).map(({ id, dueAt, fireAt, status, deliveredAt }) => ({ id, dueAt, fireAt, status, deliveredAt })),
    character: character ? { name: character.name, pronouns: character.pronouns, appearance: character.appearance, createdAt: character.createdAt, looks: character.looks.map(({ name, items }) => ({ name, items })) } : null,
    inventory: rows.inventory.filter(own).map(({ itemId, acquiredAt, nickname, coat }) => ({ itemId, acquiredAt, nickname, coat: coat ?? null })),
    equipped: Object.fromEntries(rows.equipment.filter(own).map((e) => [e.slot, e.itemId])),
    placed: rows.decorations.filter(own).map((d) => d.itemId),
    // All of their entries, because one balance covers every space. The server turns what belongs to no task here into one entry.
    ledger: rows.ledger.filter(own).map(({ id, kind, coins, xp, key, occurrenceId, itemId, requestId, use, createdAt }) => ({ id, kind, coins, xp, key, occurrenceId, itemId, requestId, use, createdAt })),
  };
}
