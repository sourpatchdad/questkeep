import type { Tx } from '../data/db.ts';
import { checkLook, findItem, hasCoat, slotName, type CosmeticItem } from '../domain/catalog.ts';
import { DomainError } from '../domain/errors.ts';
import { levelFor } from '../domain/rewards.ts';
import type { Decoration, EquipSlot, Id, InventoryItem, Wallet } from '../domain/types.ts';
import { ledgerEntry, read, requireUser, walletIn, write, type ServiceContext } from './context.ts';

export type Equipped = Partial<Record<EquipSlot, Id>>;

export interface Belongings {
  wallet: Wallet;
  inventory: InventoryItem[];
  equipped: Equipped;
  placed: Id[];
}

function requireItem(itemId: Id): CosmeticItem {
  const item = findItem(itemId);
  if (!item) throw new DomainError('not-found', 'That item is not in the shop.');
  return item;
}

export function shopService(ctx: ServiceContext) {
  /** Put an owned item on. Returns the ids of anything it replaced. */
  async function wear(tx: Tx, actor: Id, itemId: Id, slot: EquipSlot): Promise<Id[]> {
    const item = requireItem(itemId);
    if (!(await tx.objectStore('inventory').get(`${actor}:${itemId}`))) throw new DomainError('not-owned', `You do not own the ${item.name} yet.`);
    if (item.slot !== slot) throw new DomainError('wrong-slot', item.slot ? `The ${item.name} goes on ${slotName(item.slot).toLowerCase()}.` : `The ${item.name} belongs in the garden.`);
    const store = tx.objectStore('equipment');
    const removed: Id[] = [];
    for (const worn of await store.index('byUser').getAll(actor)) {
      const other = requireItem(worn.itemId);
      const clash = worn.slot === slot || worn.slot === item.alsoUses || other.alsoUses === slot;
      if (clash && worn.itemId !== itemId) {
        await store.delete(worn.id);
        removed.push(worn.itemId);
      }
    }
    await store.put({ id: `${actor}:${slot}`, userId: actor, slot, itemId });
    return removed;
  }

  async function place(tx: Tx, actor: Id, itemId: Id): Promise<void> {
    await tx.objectStore('decorations').put({ id: `${actor}:${itemId}`, userId: actor, itemId } satisfies Decoration);
  }

  return {
    belongings: (actor: Id): Promise<Belongings> => read(ctx, async (tx) => {
      const [wallet, inventory, equipment, decorations] = await Promise.all([
        walletIn(tx, actor), tx.objectStore('inventory').index('byUser').getAll(actor),
        tx.objectStore('equipment').index('byUser').getAll(actor), tx.objectStore('decorations').index('byUser').getAll(actor),
      ]);
      return {
        wallet,
        inventory: inventory.sort((a, b) => b.acquiredAt - a.acquiredAt),
        equipped: Object.fromEntries(equipment.map((e) => [e.slot, e.itemId])),
        placed: decorations.map((d) => d.itemId),
      };
    }),

    /**
     * Buy an item. The debit and the inventory record commit together or not at
     * all. Sending the same request twice returns the first result. The same
     * request id with a different choice is refused, not quietly answered.
     */
    buy(actor: Id, itemId: Id, requestId: Id, opts: { use?: boolean } = {}): Promise<{ replayed: boolean; wallet: Wallet }> {
      return write(ctx, async (tx) => {
        await requireUser(tx, actor);
        const item = requireItem(itemId);
        if (item.upcoming) throw new DomainError('not-found', `The ${item.name} is not in the shop yet.`);
        const key = `purchase:${actor}:${itemId}`;
        const wallet = await walletIn(tx, actor);
        const earlier = await tx.objectStore('ledger').index('byKey').get(key);
        const use = opts.use ?? false;
        if (earlier?.requestId === requestId && (earlier.use ?? use) === use) return { replayed: true, wallet };
        if (earlier?.requestId === requestId) throw new DomainError('conflict', `You already bought the ${item.name}. Change how you use it in your wardrobe.`);
        if (earlier || (await tx.objectStore('inventory').get(`${actor}:${itemId}`))) throw new DomainError('already-owned', `You already own the ${item.name}.`);
        if (levelFor(wallet.xp).level < item.minLevel) throw new DomainError('level-too-low', `The ${item.name} unlocks at level ${item.minLevel}.`);
        if (wallet.coins < item.price) throw new DomainError('insufficient-coins', `You need ${item.price - wallet.coins} more coins for the ${item.name}.`);
        await tx.objectStore('ledger').add(ledgerEntry(ctx, { userId: actor, kind: 'purchase', coins: -item.price, xp: 0, itemId, requestId, use, key }));
        await tx.objectStore('inventory').add({ id: `${actor}:${itemId}`, userId: actor, itemId, acquiredAt: ctx.clock.now(), nickname: null, ...(item.coats && { coat: item.coats[0]!.id }) });
        if (use) {
          if (item.slot) await wear(tx, actor, itemId, item.slot);
          else await place(tx, actor, itemId);
        }
        return { replayed: false, wallet: { coins: wallet.coins - item.price, xp: wallet.xp } };
      });
    },

    equip: (actor: Id, itemId: Id, slot: EquipSlot): Promise<Id[]> => write(ctx, (tx) => wear(tx, actor, itemId, slot)),
    unequip: (actor: Id, slot: EquipSlot): Promise<void> => write(ctx, (tx) => tx.objectStore('equipment').delete(`${actor}:${slot}`)),

    /** Swap the whole outfit in one step. */
    wearLook(actor: Id, items: Partial<Record<EquipSlot, Id | null>>): Promise<void> {
      return write(ctx, async (tx) => {
        const problem = checkLook(Object.fromEntries(Object.entries(items).filter(([, id]) => id)));
        if (problem) throw new DomainError('invalid', problem);
        const store = tx.objectStore('equipment');
        for (const e of await store.index('byUser').getAll(actor)) await store.delete(e.id);
        for (const [slot, itemId] of Object.entries(items)) if (itemId) await wear(tx, actor, itemId, slot as EquipSlot);
      });
    },

    setPlaced(actor: Id, itemId: Id, on: boolean): Promise<void> {
      return write(ctx, async (tx) => {
        const item = requireItem(itemId);
        if (item.slot) throw new DomainError('wrong-slot', `The ${item.name} is worn, not placed.`);
        if (!(await tx.objectStore('inventory').get(`${actor}:${itemId}`))) throw new DomainError('not-owned', `You do not own the ${item.name} yet.`);
        if (on) await place(tx, actor, itemId);
        else await tx.objectStore('decorations').delete(`${actor}:${itemId}`);
      });
    },

    namePet(actor: Id, itemId: Id, name: string): Promise<void> {
      return write(ctx, async (tx) => {
        const owned = await tx.objectStore('inventory').get(`${actor}:${itemId}`);
        if (!owned || requireItem(itemId).slot !== 'pet') throw new DomainError('not-owned', 'You can only name a pet you own.');
        owned.nickname = name.trim().slice(0, 24) || null;
        await tx.objectStore('inventory').put(owned);
      });
    },

    /** Every coat comes with the companion, so changing it is free. */
    chooseCoat(actor: Id, itemId: Id, coat: string): Promise<void> {
      return write(ctx, async (tx) => {
        const item = requireItem(itemId), owned = await tx.objectStore('inventory').get(`${actor}:${itemId}`);
        if (!owned) throw new DomainError('not-owned', `You do not own the ${item.name} yet.`);
        if (!hasCoat(item, coat)) throw new DomainError('invalid', `The ${item.name} does not come in that coat.`);
        await tx.objectStore('inventory').put({ ...owned, coat });
      });
    },
  };
}
