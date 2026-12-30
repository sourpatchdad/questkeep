import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction, type StoreNames } from 'idb';
import type {
  Character, Decoration, EquipmentSlot, InventoryItem, Membership, Reminder, RewardLedgerEntry, Task, TaskList, TaskOccurrence, User, Workspace,
} from '../domain/types.ts';
import { upgradeFrom1 } from './upgrade.ts';

export const DB_NAME = 'questkeep';
/** History of the stored shape, with what each step did, is in docs/ARCHITECTURE.md. */
export const SCHEMA_VERSION = 2;

export interface Meta { key: 'app'; mode: 'demo' | 'own'; actorId: string; schema: number }

/** A copy of someone's own data, set aside just before something replaced it. */
export interface RecoveryCopy { /** `upgrade`, or `replaced-` and something unique. One copy never takes the place of another. */ id: string; savedAt: number; schema: number; text: string }

export interface QuestSchema extends DBSchema {
  /** Outside `STORES`, so backups never contain it and a restore never clears it. */
  recovery: { key: string; value: RecoveryCopy };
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

/** Why the stored data could not be opened, in terms the start screen can act on. */
export type StorageTrouble = 'unavailable' | 'newer' | 'full' | 'damaged';
export class StorageError extends Error {
  readonly trouble: StorageTrouble;
  constructor(trouble: StorageTrouble, cause: unknown) {
    super(`Storage could not be opened: ${trouble}`, { cause });
    this.name = 'StorageError';
    this.trouble = trouble;
  }
}

export interface DbEvents {
  /** Another tab still has an older version open. Opening carries on by itself once that tab closes. */
  waiting?: () => void;
  /** This tab let go, because a newer version is opening elsewhere. */
  lost?: () => void;
  /** The browser closed the database by itself. */
  closed?: () => void;
  /** Skip rewriting old data that cannot be upgraded. Move it into the set-aside copy and open empty. */
  setAside?: boolean;
}

export async function openQuestDb(name = DB_NAME, on: DbEvents = {}, now = Date.now()): Promise<QuestDb> {
  let failure: unknown = null;
  try {
    return await openDB<QuestSchema>(name, SCHEMA_VERSION, {
      upgrade(db, from, _to, tx) {
        if (from < 1) createStores(db);
        if (from < 2) db.createObjectStore('recovery', { keyPath: 'id' });
        // Any error undoes the whole upgrade, version number included, so the old data stays as it was.
        if (from === 1) upgradeStored(tx, now, on.setAside ?? false).catch((e: unknown) => { failure = e; try { tx.abort(); } catch { /* the browser already undid it */ } });
        // Running out of room can show up only as the upgrade is being saved, after every step went through.
        tx.done.catch((e: unknown) => { if ((e as { name?: string } | null)?.name === 'QuotaExceededError') failure ??= e; });
      },
      blocked: () => on.waiting?.(),
      blocking: (_from, _to, event) => { (event.target as IDBDatabase).close(); on.lost?.(); },
      terminated: () => on.closed?.(),
    });
  } catch (error) {
    const kind = (failure ?? error) as { name?: string };
    throw new StorageError(kind.name === 'VersionError' ? 'newer' : kind.name === 'QuotaExceededError' ? 'full' : failure ? 'damaged' : 'unavailable', failure ?? error);
  }
}

function createStores(db: QuestDb): void {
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
}

/** Rewrite version 1 records in place, keeping an untouched copy first. */
async function upgradeStored(tx: IDBPTransaction<QuestSchema, StoreNames<QuestSchema>[], 'versionchange'>, now: number, setAside: boolean): Promise<void> {
  const before = {} as Stores;
  for (const name of STORES) before[name] = await tx.objectStore(name).getAll();
  if (STORES.every((s) => !before[s].length)) return;
  const text = packBackup(before, 1, now);
  if (setAside) {
    await tx.objectStore('recovery').put({ id: 'upgrade', savedAt: now, schema: 1, text });
    for (const name of STORES) await tx.objectStore(name).clear();
    return;
  }
  const after = upgradeFrom1(before);
  if ((before.meta[0] as Meta | undefined)?.mode !== 'demo') await tx.objectStore('recovery').put({ id: 'upgrade', savedAt: now, schema: 1, text });
  for (const name of STORES) {
    const store = tx.objectStore(name);
    await store.clear();
    for (const row of after[name]) await store.add(row as never);
  }
}

export type Stores = Record<StoreName, unknown[]>;

/** The one format for backups, wherever they are written. */
export const packBackup = (stores: Stores, schema: number, now: number): string =>
  JSON.stringify({ app: 'questkeep', schema, exportedAt: new Date(now).toISOString(), stores });

/**
 * Read whatever is stored without upgrading or checking it, so a copy can be
 * saved when the app itself cannot open the data. Null when there is nothing.
 */
export async function rescueStored(name = DB_NAME, now = Date.now()): Promise<string | null> {
  if (!(await indexedDB.databases()).some((d) => d.name === name)) return null;
  const db = await openDB(name);
  try {
    const stores = {} as Stores;
    for (const store of STORES) stores[store] = db.objectStoreNames.contains(store) ? await db.getAll(store) : [];
    return packBackup(stores, db.version, now);
  } finally { db.close(); }
}
