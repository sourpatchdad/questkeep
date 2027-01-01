import { packBackup, SCHEMA_VERSION, STORES, type Meta, type RecoveryCopy, type StoreName, type Stores, type Tx } from '../data/db.ts';
import { DomainError } from '../domain/errors.ts';
import { checkStores } from './backupCheck.ts';
import { openBackup, type BackupPreview } from './backupFile.ts';
import { read, type ServiceContext } from './context.ts';
import { holdPage } from './hold.ts';

async function readAll(tx: Tx): Promise<Stores> {
  const stores = {} as Stores;
  for (const name of STORES) stores[name] = await tx.objectStore(name).getAll();
  return stores;
}

/**
 * Empty every store and fill it again, in one transaction that either finishes
 * or leaves everything as it was. A copy of someone's own data is set aside
 * first in the same transaction, next to any copies already there. `copy: 'any'`
 * keeps a demo too, for when the person was told a copy would be made.
 */
export const replaceAll = (ctx: ServiceContext, fill: (tx: Tx) => Promise<unknown>, how: Replacing = {}): Promise<void> => holdPage(() => replace(ctx, fill, how));

interface Replacing { forget?: boolean; onlyIfEmpty?: boolean; copy?: 'own' | 'any' }

async function replace(ctx: ServiceContext, fill: (tx: Tx) => Promise<unknown>, { forget = false, onlyIfEmpty = false, copy = 'own' }: Replacing): Promise<void> {
  const whole = ctx.db.transaction([...STORES, 'recovery' as const], 'readwrite');
  const tx = whole as unknown as Tx;
  try {
    const before = await readAll(tx), any = STORES.some((s) => before[s].length > 0);
    const mode = (before.meta[0] as Meta | undefined)?.mode;
    // An account nobody has put anything into is not worth a copy.
    const unused = mode === 'own' && before.workspaces.length < 2 && !['tasks', 'characters', 'lists', 'ledger'].some((s) => before[s as StoreName].length);
    const keep = any && (copy === 'any' || (mode !== 'demo' && !unused));
    if (onlyIfEmpty && any) throw new DomainError('conflict', 'There is already something saved here. Nothing was changed.');
    const copies = whole.objectStore('recovery');
    if (forget && mode === 'own') await copies.clear();
    else if (keep) {
      const text = packBackup(before, SCHEMA_VERSION, ctx.clock.now()), what = (t: string) => t.slice(t.indexOf('"stores":'));
      // Going back and forth with nothing changed in between needs only one copy.
      const same = (await copies.getAll()).find((c) => c.schema === SCHEMA_VERSION && what(c.text) === what(text));
      await copies.put({ id: same?.id ?? `replaced-${ctx.newId()}`, savedAt: ctx.clock.now(), schema: SCHEMA_VERSION, text });
    }
    for (const name of STORES) await tx.objectStore(name).clear();
    await fill(tx);
    await whole.done;
  } catch (error) {
    try { whole.abort(); } catch { /* already finished */ }
    await whole.done.catch(() => undefined);
    if ((error as { name?: string }).name === 'QuotaExceededError' || whole.error?.name === 'QuotaExceededError') throw new DomainError('invalid', 'There is not enough storage left for that. Nothing was changed. Deleting a copy set aside in Settings makes room.');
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
    async importAll(text: string, { copy = 'own' }: { copy?: 'own' | 'any' } = {}): Promise<BackupPreview> {
      const { stores, preview } = openBackup(text);
      await replaceAll(ctx, async (tx) => {
        for (const name of STORES) for (const row of stores[name]) await tx.objectStore(name).add(row as never);
        // Read back what was stored before letting it stand.
        const written = await readAll(tx);
        if (STORES.some((s) => written[s].length !== stores[s].length) || checkStores(written).problems.length) throw new DomainError('invalid', 'That backup did not store correctly. Nothing was changed.');
      }, { copy });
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
