import { expect, it } from 'vitest';
import type { Stores } from '../data/db.ts';
import { DomainError } from '../domain/errors.ts';
import { addDays } from '../domain/dates.ts';
import type { RecurrenceEnd, RecurrenceRule } from '../domain/recurrence.ts';
import { REWARDS } from '../domain/rewards.ts';
import type { TaskOccurrence } from '../domain/types.ts';
import { checkStores } from './backupCheck.ts';
import { emptyDraft } from './tasks.ts';
import { kit, ZONE } from './testKit.ts';

/** A small repeatable random source, so a failing run can be replayed from its seed. */
const dice = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };

/**
 * Many people's worth of odd behavior: finish late, undo twice, change the
 * schedule, undo again, archive in between. After every step the whole database
 * has to pass the same check a backup does.
 */
it.each(Array.from({ length: 40 }, (_, i) => i + 1))('stays consistent through random use, seed %i', async (seed) => {
  const k = await kit();
  const roll = dice(seed * 7919);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(roll() * list.length)]!;
  const today = () => new Date(k.clock.now()).toISOString().slice(0, 10);
  const end = (): RecurrenceEnd => pick([{ type: 'never' }, { type: 'never' }, { type: 'count', count: pick([1, 3, 6]) }, { type: 'until', date: addDays(today(), pick([10, 20, 60])) }]);
  const rule = (): RecurrenceRule | null => {
    const start = addDays(today(), pick([-9, -3, -1, 0, 1, 4]));
    return pick<() => RecurrenceRule | null>([
      () => null,
      () => ({ kind: 'after-completion', interval: pick([1, 3, 14]), unit: 'day', start, end: end() }),
      () => ({ kind: 'calendar', freq: 'day', interval: pick([1, 2, 4]), shortMonth: 'last-day', start, end: end() }),
      () => ({ kind: 'calendar', freq: 'week', interval: pick([1, 2]), weekdays: pick([['WE'], ['MO', 'FR'], ['TU']] as const).slice(), shortMonth: 'last-day', start, end: { type: 'never' } }),
    ])();
  };
  const draft = () => {
    const recurrence = rule();
    return { ...emptyDraft(ZONE), title: pick(['Walk', 'Run', 'Swim']), effort: pick(['small', 'medium', 'large'] as const), recurrence, dueDate: recurrence ? recurrence.start : pick([null, today()]), dueTime: recurrence ? pick([null, '09:00']) : null, reminder: recurrence ? pick([null, { type: 'at-due' as const }]) : null };
  };
  const { taskId } = { taskId: (await k.s.tasks.create(k.me, k.space, draft())).id };
  let settledBefore = new Map<string, string>();
  const log: string[] = [];

  for (let step = 0; step < 45; step++) {
    const dates = await k.db.getAllFromIndex('occurrences', 'byTask', taskId);
    const open = dates.find((o) => o.status === 'open'), settled = dates.filter((o) => o.status !== 'open');
    let undone: string | null = null;
    const task = (await k.db.get('tasks', taskId))!;
    const act = pick<[string, () => Promise<unknown>]>([
      ['wait', async () => k.clock.advance(pick([1, 26, 75]) * 3_600_000)],
      ['finish', async () => open && k.s.tasks.complete(k.me, open.id, open.version)], ['finish', async () => open && k.s.tasks.complete(k.me, open.id)], ['finish twice', async () => open && Promise.all([k.s.tasks.complete(k.me, open.id), k.s.tasks.complete(k.me, open.id)])],
      ['skip', async () => open && k.s.tasks.skip(k.me, open.id)],
      ['retry', async () => settled.length && k.s.tasks.complete(k.me, pick(settled).id)],
      ['undo latest', async () => { const last = settled.sort((a, b) => b.settledAt! - a.settledAt! || b.position - a.position)[0]; if (last) { undone = last.id; await k.s.tasks.reopen(k.me, last.id); } }],
      ['back two, forward two', async () => {
        const now = async () => (await k.db.getAllFromIndex('occurrences', 'byTask', taskId)).sort((a, b) => (b.settledAt ?? 0) - (a.settledAt ?? 0) || b.position - a.position);
        for (let i = 0; i < 2; i++) { const last = (await now()).find((o) => o.status === 'done'); if (last) { settledBefore.delete(last.id); await k.s.tasks.reopen(k.me, last.id); } }
        for (let i = 0; i < 2; i++) { const next = (await now()).find((o) => o.status === 'open'); if (next) await k.s.tasks.complete(k.me, next.id); }
      }],
      ['undo any', async () => { if (settled.length) { undone = pick(settled).id; await k.s.tasks.reopen(k.me, undone); } }],
      ['new schedule', () => k.s.tasks.update(k.me, taskId, draft())],
      ['rename', () => k.s.tasks.update(k.me, taskId, { ...task, title: pick(['Hike', 'Row']), effort: pick(['small', 'large']) })],
      ['one date', () => k.s.tasks.update(k.me, taskId, { ...task, title: 'Just once', dueDate: addDays(today(), 2) }, { scope: 'one' })],
      ['move', async () => open && k.s.tasks.reschedule(k.me, open.id, addDays(today(), pick([0, 3])))],
      ['archive', () => k.s.tasks.setState(k.me, taskId, 'archived')], ['restore', () => k.s.tasks.setState(k.me, taskId, 'active')], ['restore', () => k.s.tasks.setState(k.me, taskId, 'active')],
    ]);
    log.push(act[0]);
    let refused = false;
    try { await act[1](); } catch (e) { if (!(e instanceof DomainError)) throw new Error(`step ${step}, after ${log.join(', ')}: ${String(e)}`, { cause: e }); refused = true; }

    const stores = JSON.parse(await k.s.backup.exportAll()).stores as Stores;
    const now = (stores.occurrences as TaskOccurrence[]).filter((o) => o.taskId === taskId);
    const where = `seed ${seed}, step ${step}, after ${log.join(', ')}`;
    expect(checkStores(stores).problems, where).toEqual([]);
    expect(checkStores(stores).warnings, where).toEqual([]);
    // Settled records never change except the one that was just undone.
    for (const [id, before] of settledBefore) if (id !== undone || refused) expect(JSON.stringify(now.find((o) => o.id === id)), where).toBe(before);
    settledBefore = new Map(now.filter((o) => o.status !== 'open').map((o) => [o.id, JSON.stringify(o)]));
    // The balance is exactly what finished dates paid.
    const owed = now.filter((o) => o.status === 'done').reduce((n, o) => n + REWARDS[o.record!.effort].coins, 0);
    expect((await k.s.shop.belongings(k.me)).wallet.coins, where).toBe(owed);
    // An end count limits its own revision.
    const t = (await k.db.get('tasks', taskId))!;
    if (t.recurrence?.kind === 'after-completion' && t.recurrence.end.type === 'count') expect(now.filter((o) => o.revision === t.revision).length, where).toBeLessThanOrEqual(t.recurrence.end.count);
  }
});
