import { packBackup, SCHEMA_VERSION, STORES, type Meta, type RecoveryCopy, type Stores, type Tx } from '../data/db.ts';
import { upgradeFrom1 } from '../data/upgrade.ts';
import { DomainError } from '../domain/errors.ts';
import type { Task, TaskOccurrence, User } from '../domain/types.ts';
import { checkStores, LIMITS } from './backupCheck.ts';
import { read, type ServiceContext } from './context.ts';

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

async function readAll(tx: Tx): Promise<Stores> {
  const stores = {} as Stores;
  for (const name of STORES) stores[name] = await tx.objectStore(name).getAll();
  return stores;
}

/** Read a backup file completely. Throws a message for the person unless every part of it can be used. */
function openBackup(text: string): { stores: Stores; preview: BackupPreview } {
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

/**
 * Empty every store and fill it again, in one transaction that either finishes
 * or leaves everything as it was. A copy of what is there now is set aside
 * first in the same transaction, unless it is a demo in good order.
 */
export async function replaceAll(ctx: ServiceContext, fill: (tx: Tx) => Promise<unknown>, { forget = false, onlyIfEmpty = false } = {}): Promise<void> {
  const whole = ctx.db.transaction([...STORES, 'recovery' as const], 'readwrite');
  const tx = whole as unknown as Tx;
  try {
    const before = await readAll(tx), any = STORES.some((s) => before[s].length > 0);
    const keep = any && ((before.meta[0] as Meta | undefined)?.mode !== 'demo' || checkStores(before).problems.length > 0);
    if (onlyIfEmpty && any) throw new DomainError('conflict', 'There is already something saved here. Nothing was changed.');
    const copies = whole.objectStore('recovery');
    if (keep && forget) await copies.clear();
    else if (keep) await copies.put({ id: 'replaced', savedAt: ctx.clock.now(), schema: SCHEMA_VERSION, text: packBackup(before, SCHEMA_VERSION, ctx.clock.now()) });
    for (const name of STORES) await tx.objectStore(name).clear();
    await fill(tx);
    await whole.done;
  } catch (error) {
    try { whole.abort(); } catch { /* already finished */ }
    await whole.done.catch(() => undefined);
    if ((error as { name?: string }).name === 'QuotaExceededError' || whole.error?.name === 'QuotaExceededError') throw new DomainError('invalid', 'There is not enough storage left for that. Nothing was changed.');
    throw error;
  }
  ctx.changed();
}

export function backupService(ctx: ServiceContext) {
  const service = {
    exportAll: (): Promise<string> => read(ctx, async (tx) => packBackup(await readAll(tx), SCHEMA_VERSION, ctx.clock.now())),

    /** Check a file and describe it. Nothing is written. */
    inspect: (text: string): BackupPreview => openBackup(text).preview,

    /** Replace everything on this device with a backup. A file that fails any check changes nothing. */
    async importAll(text: string): Promise<BackupPreview> {
      const { stores, preview } = openBackup(text);
      await replaceAll(ctx, async (tx) => {
        for (const name of STORES) for (const row of stores[name]) await tx.objectStore(name).add(row as never);
        // Read back what was stored before letting it stand.
        const written = await readAll(tx);
        if (STORES.some((s) => written[s].length !== stores[s].length) || checkStores(written).problems.length) throw new DomainError('invalid', 'That backup did not store correctly. Nothing was changed.');
      });
      return preview;
    },

    /** Copies set aside before an upgrade or a replacement, newest first. */
    async copies(): Promise<Omit<RecoveryCopy, 'text'>[]> {
      const all = await ctx.db.getAll('recovery');
      return all.map(({ id, savedAt, schema }) => ({ id, savedAt, schema })).sort((a, b) => b.savedAt - a.savedAt);
    },
    async copyText(id: RecoveryCopy['id']): Promise<string> {
      const found = await ctx.db.get('recovery', id);
      if (!found) throw new DomainError('not-found', 'That copy is gone.');
      return found.text;
    },
    async dropCopy(id: RecoveryCopy['id']): Promise<void> { await ctx.db.delete('recovery', id); ctx.changed(); },
  };
  return service;
}
