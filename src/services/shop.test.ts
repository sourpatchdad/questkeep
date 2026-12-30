import { beforeEach, describe, expect, it } from 'vitest';
import { CATALOG } from '../domain/catalog.ts';
import { levelFor, xpForLevel } from '../domain/rewards.ts';
import { kit, type Kit } from './testKit.ts';

let k: Kit;
beforeEach(async () => { k = await kit(); });

const earn = async (n: number) => { for (let i = 0; i < n; i++) await k.s.tasks.complete(k.me, await (await k.add(`Task ${i}`, { effort: 'large' })).occ()); };
const mine = () => k.s.shop.belongings(k.me);

describe('buying', () => {
  it('debits and delivers together', async () => {
    await earn(2);
    await k.s.shop.buy(k.me, 'knit-cap', 'r1', { use: true });
    expect(await mine()).toMatchObject({ wallet: { coins: 10, xp: 40 }, equipped: { head: 'knit-cap' } });
  });
  it('refuses when coins run short and changes nothing', async () => {
    await expect(k.s.shop.buy(k.me, 'knit-cap', 'r1')).rejects.toMatchObject({ code: 'insufficient-coins', message: 'You need 30 more coins for the Pompom knit cap.' });
    expect(await mine()).toMatchObject({ wallet: { coins: 0 }, inventory: [] });
  });
  it('treats a retried request as the same purchase', async () => {
    await earn(4);
    expect((await k.s.shop.buy(k.me, 'knit-cap', 'r1')).replayed).toBe(false);
    expect((await k.s.shop.buy(k.me, 'knit-cap', 'r1')).replayed).toBe(true);
    expect((await mine()).wallet.coins).toBe(50);
  });
  it('refuses a second copy', async () => {
    await earn(4);
    await k.s.shop.buy(k.me, 'knit-cap', 'r1');
    await expect(k.s.shop.buy(k.me, 'knit-cap', 'r2')).rejects.toMatchObject({ code: 'already-owned' });
  });
  it('cannot spend the same coins twice from two tabs', async () => {
    await earn(2); // 40 coins, enough for one of these
    const tab = await k.otherTab();
    const r = await Promise.allSettled([k.s.shop.buy(k.me, 'knit-cap', 'r1'), tab.shop.buy(k.me, 'straw-hat', 'r2')]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const after = await mine();
    expect(after.wallet.coins).toBeGreaterThanOrEqual(0);
    expect(after.inventory).toHaveLength(1);
  });
  it('holds items back until their level', async () => {
    await k.db.add('ledger', { id: 'x', userId: k.me, kind: 'demo-grant', coins: 999, xp: 0, key: 'g', occurrenceId: null, itemId: null, requestId: null, use: null, createdAt: 0 });
    await expect(k.s.shop.buy(k.me, 'wizard-hat', 'r1')).rejects.toMatchObject({ code: 'level-too-low' });
  });
  it('keeps the item and lets the balance go negative when a spent reward is undone', async () => {
    const t = await k.add('Big', { effort: 'large' });
    const id = await t.occ();
    await k.s.tasks.complete(k.me, id);
    await earn(1);
    await k.s.shop.buy(k.me, 'knit-cap', 'r1');
    await k.s.tasks.reopen(k.me, id);
    const after = await mine();
    expect(after.wallet).toEqual({ coins: -10, xp: 20 });
    expect(after.inventory.map((i) => i.itemId)).toEqual(['knit-cap']);
    await expect(k.s.shop.buy(k.me, 'straw-hat', 'r2')).rejects.toMatchObject({ code: 'insufficient-coins' });
  });
});

describe('equipping', () => {
  beforeEach(async () => {
    await earn(20);
    for (const id of ['knit-cap', 'straw-hat', 'wooden-sword', 'fishing-rod', 'storm-lantern', 'decor-bench']) await k.s.shop.buy(k.me, id, id);
  });
  it('swaps items that share a slot and costs nothing', async () => {
    const before = (await mine()).wallet.coins;
    await k.s.shop.equip(k.me, 'knit-cap', 'head');
    expect(await k.s.shop.equip(k.me, 'straw-hat', 'head')).toEqual(['knit-cap']);
    await k.s.shop.unequip(k.me, 'head');
    expect(await mine()).toMatchObject({ equipped: {}, wallet: { coins: before } });
  });
  it('rejects the wrong slot, unowned items, and garden pieces', async () => {
    await expect(k.s.shop.equip(k.me, 'knit-cap', 'neck')).rejects.toMatchObject({ code: 'wrong-slot' });
    await expect(k.s.shop.equip(k.me, 'oak-shield', 'offHand')).rejects.toMatchObject({ code: 'not-owned' });
    await expect(k.s.shop.equip(k.me, 'decor-bench', 'head')).rejects.toMatchObject({ code: 'wrong-slot' });
  });
  it('frees both hands for the fishing rod, and the rod for a lantern', async () => {
    await k.s.shop.equip(k.me, 'wooden-sword', 'mainHand');
    await k.s.shop.equip(k.me, 'storm-lantern', 'offHand');
    expect((await k.s.shop.equip(k.me, 'fishing-rod', 'mainHand')).sort()).toEqual(['storm-lantern', 'wooden-sword']);
    expect(await k.s.shop.equip(k.me, 'storm-lantern', 'offHand')).toEqual(['fishing-rod']);
    expect((await mine()).equipped).toEqual({ offHand: 'storm-lantern' });
  });
});

describe('levels', () => {
  it('starts at one and grows by fifty XP a level', () => {
    expect([1, 2, 3, 4, 5].map(xpForLevel)).toEqual([0, 50, 150, 300, 500]);
    expect(levelFor(0)).toMatchObject({ level: 1, into: 0, span: 50 });
    expect(levelFor(149)).toMatchObject({ level: 2, into: 99, span: 100 });
    expect(levelFor(150).level).toBe(3);
  });
});

it('stocks at least twenty items with sensible prices', () => {
  expect(CATALOG.length).toBeGreaterThanOrEqual(20);
  expect(new Set(CATALOG.map((i) => i.id)).size).toBe(CATALOG.length);
  expect(CATALOG.every((i) => Number.isInteger(i.price) && i.price > 0 && i.description)).toBe(true);
});
