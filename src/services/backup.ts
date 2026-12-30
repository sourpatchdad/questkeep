import { SCHEMA_VERSION, STORES, type StoreName } from '../data/db.ts';
import { DomainError } from '../domain/errors.ts';
import { write, type ServiceContext } from './context.ts';

interface Backup { app: 'questkeep'; schema: number; exportedAt: string; stores: Record<StoreName, unknown[]> }

export function backupService(ctx: ServiceContext) {
  return {
    async exportAll(): Promise<string> {
      const tx = ctx.db.transaction([...STORES], 'readonly');
      const stores = {} as Backup['stores'];
      for (const name of STORES) stores[name] = await tx.objectStore(name).getAll();
      return JSON.stringify({ app: 'questkeep', schema: SCHEMA_VERSION, exportedAt: new Date(ctx.clock.now()).toISOString(), stores } satisfies Backup, null, 2);
    },

    /** Replace everything on this device with a backup. A bad file changes nothing. */
    async importAll(text: string): Promise<void> {
      let data: Backup;
      try { data = JSON.parse(text) as Backup; } catch { throw new DomainError('invalid', 'That file is not a Questkeep backup.'); }
      if (data?.app !== 'questkeep' || !data.stores || STORES.some((s) => !Array.isArray(data.stores[s])) || data.stores.meta.length !== 1) {
        throw new DomainError('invalid', 'That file is not a Questkeep backup.');
      }
      if (data.schema !== SCHEMA_VERSION) throw new DomainError('invalid', 'That backup came from a different version of the app.');
      try {
        await write(ctx, async (tx) => {
          for (const name of STORES) {
            const store = tx.objectStore(name);
            await store.clear();
            for (const row of data.stores[name]) await store.add(row as never);
          }
        });
      } catch {
        throw new DomainError('invalid', 'That backup is damaged. Nothing was changed.');
      }
    },
  };
}
