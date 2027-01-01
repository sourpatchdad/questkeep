import { SCHEMA_VERSION, STORES, type Meta, type Stores } from '../data/db.ts';
import { upgradeFrom1 } from '../data/upgrade.ts';
import { DomainError } from '../domain/errors.ts';
import type { Task, TaskOccurrence, User } from '../domain/types.ts';
import { checkStores, LIMITS } from './backupCheck.ts';

/*
 * Reading a backup file, for both apps. The browser one restores it, and the
 * one for a household server sends the person's own space there.
 */

/** What a backup holds, shown before anyone agrees to replace their data with it. */
export interface BackupPreview {
  schema: number;
  /** True when it came from an older version and will be brought up to date. */
  older: boolean;
  savedAt: string | null;
  mode: Meta['mode'];
  people: string[];
  spaces: number;
  openTasks: number;
  finished: number;
  items: number;
  records: number;
  warnings: string[];
}

/** Read a backup file completely. Throws a message for the person unless every part of it can be used. */
export function openBackup(text: string): { stores: Stores; preview: BackupPreview } {
  const no = (message: string, detail?: string): never => { throw new DomainError('invalid', detail ? `${message} ${detail}` : message); };
  if (text.length > LIMITS.characters) no('That file is too large to be a Questkeep backup.');
  let data: { app?: unknown; schema?: unknown; exportedAt?: unknown; stores?: unknown };
  try { data = JSON.parse(text) as typeof data; } catch { return no('That file is not a Questkeep backup.'); }
  if (!data || typeof data !== 'object' || data.app !== 'questkeep' || !data.stores || typeof data.stores !== 'object') return no('That file is not a Questkeep backup.');
  const { schema } = data;
  if (!Number.isInteger(schema) || (schema as number) < 1) return no('That backup does not say which version made it.');
  if ((schema as number) > SCHEMA_VERSION) return no('That backup came from a newer version of Questkeep. Update this one first.');
  let stores = data.stores as Stores;
  if (STORES.some((s) => !Array.isArray(stores[s]))) return no('That backup is missing some of its parts.');
  stores = Object.fromEntries(STORES.map((s) => [s, stores[s]])) as unknown as Stores;
  if (schema === 1) try { stores = upgradeFrom1(stores); } catch { return no('That backup is damaged, so nothing was changed.'); }
  const { problems, warnings } = checkStores(stores);
  if (problems.length) return no('That backup is damaged, so nothing was changed.', problems[0]);
  const tasks = new Map((stores.tasks as Task[]).map((t) => [t.id, t])), dates = stores.occurrences as TaskOccurrence[];
  const closed = dates.filter((o) => o.revision === 0).length;
  if (closed) warnings.push(`${closed} finished ${closed === 1 ? 'date comes' : 'dates come'} from before schedule changes were recorded. ${closed === 1 ? 'It stays' : 'They stay'} in your history and cannot be reopened.`);
  const exported = typeof data.exportedAt === 'string' ? Date.parse(data.exportedAt) : NaN;
  return {
    stores,
    preview: {
      schema: schema as number, older: schema !== SCHEMA_VERSION, savedAt: Number.isNaN(exported) ? null : new Date(exported).toISOString(), mode: (stores.meta[0] as Meta).mode,
      people: (stores.users as User[]).map((u) => u.name), spaces: stores.workspaces.length,
      openTasks: dates.filter((o) => o.status === 'open' && !tasks.get(o.taskId)!.archivedAt && !tasks.get(o.taskId)!.deletedAt).length, finished: dates.filter((o) => o.status === 'done').length,
      items: stores.inventory.length, records: STORES.reduce((n, s) => n + stores[s].length, 0), warnings,
    },
  };
}
