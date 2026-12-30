import { STORES, type QuestDb, type Tx } from '../data/db.ts';
import type { Clock } from '../domain/clock.ts';
import { localParts } from '../domain/dates.ts';
import { DomainError } from '../domain/errors.ts';
import type { Id, Membership, RewardLedgerEntry, Role, User, Wallet } from '../domain/types.ts';

export interface ServiceContext {
  db: QuestDb;
  clock: Clock;
  newId: () => Id;
  /** Called after every committed write, so open screens and other tabs can refresh. */
  changed: () => void;
  /** Set while several calls share one transaction. They then commit together or not at all. */
  tx?: Tx;
}

/** Run reads that all see the same committed state. */
export async function read<T>(ctx: ServiceContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (ctx.tx) return fn(ctx.tx);
  // The cast hides that this one cannot write. IndexedDB refuses if anything tries.
  return fn(ctx.db.transaction([...STORES], 'readonly') as unknown as Tx);
}

let saving = 0;
const warn = (e: Event) => e.preventDefault();

/** While something is being saved, closing or reloading the page asks first. Outside a browser there is no page to hold. */
export async function holdPage<T>(work: () => Promise<T>): Promise<T> {
  if (!saving++) globalThis.addEventListener?.('beforeunload', warn);
  try { return await work(); } finally { if (!--saving) globalThis.removeEventListener?.('beforeunload', warn); }
}

/**
 * Run one all-or-nothing write. Every store is in scope, so writes from two
 * tabs queue behind each other and each sees the other's committed result.
 */
export async function write<T>(ctx: ServiceContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (ctx.tx) return fn(ctx.tx);
  const result = await holdPage(async () => {
    const tx = ctx.db.transaction([...STORES], 'readwrite') as Tx;
    try {
      const out = await fn(tx);
      await tx.done;
      return out;
    } catch (error) {
      try { tx.abort(); } catch { /* already finished */ }
      await tx.done.catch(() => undefined);
      throw error;
    }
  });
  ctx.changed();
  return result;
}

export async function requireUser(tx: Tx, userId: Id): Promise<User> {
  const user = await tx.objectStore('users').get(userId);
  if (!user) throw new DomainError('not-found', 'That person no longer exists.');
  return user;
}

const RANK: Record<Role, number> = { member: 0, admin: 1, owner: 2 };

/** The access check every space read and write passes through. */
export async function requireMember(tx: Tx, userId: Id, workspaceId: Id, atLeast: Role = 'member'): Promise<Membership> {
  const m = await tx.objectStore('memberships').get(`${workspaceId}:${userId}`);
  if (!m) throw new DomainError('forbidden', 'You are not a member of that space.');
  if (RANK[m.role] < RANK[atLeast]) throw new DomainError('forbidden', `Only ${atLeast === 'owner' ? 'the owner' : 'an owner or admin'} can do that.`);
  return m;
}

export const todayFor = (ctx: ServiceContext, user: User) => localParts(ctx.clock.now(), user.timezone).date;

export async function walletIn(tx: Tx, userId: Id): Promise<Wallet> {
  const entries = await tx.objectStore('ledger').index('byUser').getAll(userId);
  return entries.reduce((w, e) => ({ coins: w.coins + e.coins, xp: w.xp + e.xp }), { coins: 0, xp: 0 });
}

export function ledgerEntry(ctx: ServiceContext, e: Pick<RewardLedgerEntry, 'userId' | 'kind' | 'coins' | 'xp' | 'key'> & Partial<RewardLedgerEntry>): RewardLedgerEntry {
  return { id: ctx.newId(), occurrenceId: null, itemId: null, requestId: null, use: null, createdAt: ctx.clock.now(), ...e };
}
