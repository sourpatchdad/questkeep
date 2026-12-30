import { deleteDB, openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction } from 'idb';
import type {
  Character, Decoration, EquipmentSlot, InventoryItem, Membership, Reminder, RewardLedgerEntry, Task, TaskList, TaskOccurrence, User, Workspace,
} from '../domain/types.ts';

export const DB_NAME = 'questkeep';
export const SCHEMA_VERSION = 1;

export interface Meta { key: 'app'; mode: 'demo' | 'own'; actorId: string; schema: number }

export interface QuestSchema extends DBSchema {
  meta: { key: string; value: Meta };
  users: { key: string; value: User };
  workspaces: { key: string; value: Workspace };
  memberships: { key: string; value: Membership; indexes: { byUser: string; byWorkspace: string } };
  lists: { key: string; value: TaskList; indexes: { byWorkspace: string } };
  tasks: { key: string; value: Task; indexes: { byWorkspace: string } };
  occurrences: { key: string; value: TaskOccurrence; indexes: { byWorkspace: string; byTask: string } };
  reminders: { key: string; value: Reminder; indexes: { byUser: string } };
  characters: { key: string; value: Character };
  inventory: { key: string; value: InventoryItem; indexes: { byUser: string } };
  equipment: { key: string; value: EquipmentSlot; indexes: { byUser: string } };
  decorations: { key: string; value: Decoration; indexes: { byUser: string } };
  ledger: { key: string; value: RewardLedgerEntry; indexes: { byUser: string; byKey: string } };
}

export type StoreName =
  | 'meta' | 'users' | 'workspaces' | 'memberships' | 'lists' | 'tasks' | 'occurrences'
  | 'reminders' | 'characters' | 'inventory' | 'equipment' | 'decorations' | 'ledger';
export const STORES: readonly StoreName[] = [
  'meta', 'users', 'workspaces', 'memberships', 'lists', 'tasks', 'occurrences', 'reminders', 'characters', 'inventory', 'equipment', 'decorations', 'ledger',
];

export type QuestDb = IDBPDatabase<QuestSchema>;
export type Tx = IDBPTransaction<QuestSchema, StoreName[], 'readwrite'>;

export function openQuestDb(name = DB_NAME): Promise<QuestDb> {
  return openDB<QuestSchema>(name, SCHEMA_VERSION, {
    upgrade(db) {
      db.createObjectStore('meta', { keyPath: 'key' });
      db.createObjectStore('users', { keyPath: 'id' });
      db.createObjectStore('workspaces', { keyPath: 'id' });
      const memberships = db.createObjectStore('memberships', { keyPath: 'id' });
      memberships.createIndex('byUser', 'userId');
      memberships.createIndex('byWorkspace', 'workspaceId');
      db.createObjectStore('lists', { keyPath: 'id' }).createIndex('byWorkspace', 'workspaceId');
      db.createObjectStore('tasks', { keyPath: 'id' }).createIndex('byWorkspace', 'workspaceId');
      const occurrences = db.createObjectStore('occurrences', { keyPath: 'id' });
      occurrences.createIndex('byWorkspace', 'workspaceId');
      occurrences.createIndex('byTask', 'taskId');
      db.createObjectStore('reminders', { keyPath: 'id' }).createIndex('byUser', 'userId');
      db.createObjectStore('characters', { keyPath: 'userId' });
      db.createObjectStore('inventory', { keyPath: 'id' }).createIndex('byUser', 'userId');
      db.createObjectStore('equipment', { keyPath: 'id' }).createIndex('byUser', 'userId');
      db.createObjectStore('decorations', { keyPath: 'id' }).createIndex('byUser', 'userId');
      const ledger = db.createObjectStore('ledger', { keyPath: 'id' });
      ledger.createIndex('byUser', 'userId');
      // The database itself refuses a second entry for the same reward or purchase.
      ledger.createIndex('byKey', 'key', { unique: true });
    },
  });
}

export const dropQuestDb = (name = DB_NAME) => deleteDB(name);
