import type { Appearance, Loadout } from '../art/character/compose.ts';
import type { ISODate, ISOTime } from './dates.ts';
import type { RecurrenceRule } from './recurrence.ts';
import type { Effort } from './rewards.ts';

export type Id = string;

export interface UserSettings {
  theme: 'system' | 'light' | 'dark';
  /** Off hides the character, coins, shop, and adventure everywhere. */
  game: boolean;
  reduceMotion: boolean;
  /** When reminders for all-day tasks arrive. */
  allDayReminderTime: ISOTime;
  browserNotifications: boolean;
}

export interface User { id: Id; name: string; timezone: string; settings: UserSettings }

export type SpaceKind = 'personal' | 'household' | 'team' | 'group';
export interface Workspace {
  id: Id;
  name: string;
  kind: SpaceKind;
  /** A plain space shows tasks only: no characters, coins, or adventure panel. */
  plain: boolean;
  createdAt: number;
}

export type Role = 'owner' | 'admin' | 'member';
export interface Membership {
  /** `${workspaceId}:${userId}` */
  id: Id;
  workspaceId: Id;
  userId: Id;
  role: Role;
  shareCharacter: boolean;
  shareProgress: boolean;
}

export const LIST_COLORS = ['forest', 'amber', 'brick', 'lake', 'plum', 'slate'] as const;
export const LIST_ICONS = ['leaf', 'home', 'briefcase', 'wrench', 'book', 'heart', 'cart', 'flag'] as const;
export interface TaskList {
  id: Id;
  workspaceId: Id;
  name: string;
  color: (typeof LIST_COLORS)[number];
  icon: (typeof LIST_ICONS)[number];
  position: number;
  archivedAt: number | null;
}

export type Priority = 0 | 1 | 2 | 3;
export interface Subtask { id: Id; title: string }

/** When to notify, separate from when the task is due. */
export type ReminderSpec =
  | { type: 'at-due' }
  | { type: 'before'; minutes: number }
  | { type: 'exact'; date: ISODate; time: ISOTime };

/** What a person fills in. A one-off task and a recurring template share this shape. */
export interface TaskDraft {
  title: string;
  notes: string;
  listId: Id | null;
  /** Due date for a one-off task. For a recurring one this is the rule's start. */
  dueDate: ISODate | null;
  dueTime: ISOTime | null;
  timezone: string;
  reminder: ReminderSpec | null;
  priority: Priority;
  tags: string[];
  assigneeId: Id | null;
  effort: Effort;
  subtasks: Subtask[];
  recurrence: RecurrenceRule | null;
}

export interface Task extends TaskDraft {
  id: Id;
  workspaceId: Id;
  /** Goes up on every saved edit. A form that started from an older version must not overwrite a newer one. */
  version: number;
  /** Goes up when the repeat rule changes. Dates opened under an earlier revision can no longer be undone. */
  revision: number;
  createdBy: Id;
  createdAt: number;
  updatedAt: number;
  archivedAt: number | null;
  deletedAt: number | null;
}

/** Fields a single occurrence may change without touching its series. */
export type OccurrenceOverride = Partial<Pick<Task, 'title' | 'notes' | 'priority' | 'tags' | 'effort' | 'assigneeId' | 'subtasks'>>;

/** The task as it stood when a date was finished or skipped. Later edits never reach it. */
export interface SettledRecord extends Pick<Task, 'title' | 'notes' | 'priority' | 'tags' | 'effort' | 'assigneeId' | 'subtasks' | 'listId' | 'timezone'> {
  listName: string | null;
  settledByName: string;
  /** Set on records from the first version, which kept only the title. The rest is the task as it stood at the upgrade. */
  approximate?: true;
}

export interface TaskOccurrence {
  /** Unique for one date of one schedule revision. See `occurrenceId` in schedule.ts. */
  id: Id;
  taskId: Id;
  workspaceId: Id;
  /** The schedule revision that opened this date. Zero marks history whose revision was never recorded. */
  revision: number;
  /** Place within its revision, from 1. End counts for "after it is done" rules use this. */
  position: number;
  /** Goes up on every edit to this one date. */
  version: number;
  /** The date the schedule named. Rescheduling never changes it. */
  scheduledDate: ISODate | null;
  dueDate: ISODate | null;
  dueTime: ISOTime | null;
  status: 'open' | 'done' | 'skipped';
  override: OccurrenceOverride | null;
  doneSubtasks: Id[];
  settledAt: number | null;
  settledBy: Id | null;
  /** Number of the latest payment for this occurrence. Numbers its ledger entries. */
  completions: number;
  successorId: Id | null;
  record: SettledRecord | null;
  /** From a server: where this moment falls for the viewer, by the server's own clock rules. A device may have older ones. */
  here?: { date: ISODate; time: ISOTime } | null;
}

export interface Reminder {
  /** Same id as the occurrence it belongs to. */
  id: Id;
  taskId: Id;
  workspaceId: Id;
  userId: Id;
  /** The moment the task's own settings name. With `userId` it identifies the event, so unrelated edits leave a snooze or dismissal alone. */
  dueAt: number;
  /** When it should appear next. Later than `dueAt` after a snooze. */
  fireAt: number;
  status: 'scheduled' | 'dismissed';
  /** Set once a channel confirms it was shown, so a reload never repeats a browser notification. */
  deliveredAt: number | null;
  /** Failed or unfinished tries at showing it outside the app. */
  attempts: number;
  /** No tab may try again before this. Covers a try in progress and the wait after a failure. */
  holdUntil: number | null;
}

export type EquipSlot = keyof Loadout | 'pet' | 'petWear';
export interface SavedLook { id: Id; name: string; items: Partial<Record<EquipSlot, Id | null>> }
export interface Character {
  userId: Id;
  name: string;
  pronouns: string;
  appearance: Appearance;
  looks: SavedLook[];
  createdAt: number;
}

export interface InventoryItem {
  /** `${userId}:${itemId}`, which makes owning an item twice impossible. */
  id: Id;
  userId: Id;
  itemId: Id;
  acquiredAt: number;
  /** A pet's name. */
  nickname: string | null;
  /** The coat a companion wears now, for one that comes in several. */
  coat?: string | null;
}

export interface EquipmentSlot {
  /** `${userId}:${slot}` */
  id: Id;
  userId: Id;
  slot: EquipSlot;
  itemId: Id;
}

export interface Decoration { id: Id; userId: Id; itemId: Id }

export interface RewardLedgerEntry {
  id: Id;
  userId: Id;
  kind: 'task-reward' | 'task-reversal' | 'purchase' | 'demo-grant';
  /** Signed whole numbers. The balance is their sum. */
  coins: number;
  xp: number;
  /** Unique across the ledger. A second entry with the same key cannot be written. */
  key: string;
  occurrenceId: Id | null;
  itemId: Id | null;
  /** Purchases carry the request that made them, so a retry can be recognized. */
  requestId: Id | null;
  /** Purchases: whether the item was put to use at once. Null when that was not recorded. */
  use: boolean | null;
  createdAt: number;
}

export interface Wallet { coins: number; xp: number }
