import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CATALOG, ITEMS, type CosmeticItem } from '../domain/catalog.ts';
import { levelFor, xpForLevel } from '../domain/rewards.ts';
import { checkStores } from './backupCheck.ts';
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

describe('companions', () => {
  const upcoming = ITEMS.filter((i) => i.upcoming) as { -readonly [K in keyof CosmeticItem]: CosmeticItem[K] }[];
  /** The shop as it will be once their art is in it. */
  const open = () => upcoming.forEach((i) => { delete i.upcoming; });
  const pet = async (id: string) => (await mine()).inventory.find((i) => i.itemId === id);
  afterEach(() => upcoming.forEach((i) => { i.upcoming = true; }));

  it('are not sold before their art is ready', async () => {
    await earn(10);
    expect(upcoming.map((i) => i.id)).toEqual(['pet-doodle', 'pet-shepherd', 'companion-collar', 'companion-bandana']);
    for (const i of upcoming) await expect(k.s.shop.buy(k.me, i.id, 'r')).rejects.toMatchObject({ code: 'not-found', message: `The ${i.name} is not in the shop yet.` });
    expect(CATALOG.some((i) => i.upcoming)).toBe(false);
    expect((await mine()).wallet.coins).toBe(200);
  });
  it.each(ITEMS.filter((i) => i.coats))('come with every coat: $name', async ({ id, name, coats }) => {
    open();
    await earn(10);
    await k.s.shop.buy(k.me, id, 'r1', { use: true });
    expect((await pet(id))!.coat).toBe(coats![0]!.id);
    for (const c of coats!) {
      await k.s.shop.chooseCoat(k.me, id, c.id);
      expect((await pet(id))!.coat).toBe(c.id);
    }
    expect((await mine()).wallet.coins).toBe(20);
    await expect(k.s.shop.chooseCoat(k.me, id, 'tabby')).rejects.toMatchObject({ code: 'invalid', message: `The ${name} does not come in that coat.` });
  });
  it('take turns, and each keeps its own name and coat', async () => {
    open();
    await earn(30);
    for (const id of ['pet-dog', 'pet-doodle', 'pet-shepherd', 'companion-collar', 'companion-bandana']) await k.s.shop.buy(k.me, id, id);
    await k.s.shop.namePet(k.me, 'pet-doodle', 'Waffles');
    await k.s.shop.chooseCoat(k.me, 'pet-shepherd', 'blue-tri');
    await k.s.shop.equip(k.me, 'pet-doodle', 'pet');
    await k.s.shop.equip(k.me, 'companion-collar', 'petWear');
    expect(await k.s.shop.equip(k.me, 'pet-shepherd', 'pet')).toEqual(['pet-doodle']);
    expect(await k.s.shop.equip(k.me, 'companion-bandana', 'petWear')).toEqual(['companion-collar']);
    expect((await mine()).equipped).toEqual({ pet: 'pet-shepherd', petWear: 'companion-bandana' });
    expect(await pet('pet-doodle')).toMatchObject({ nickname: 'Waffles', coat: 'golden' });
    expect(await pet('pet-dog')).not.toHaveProperty('coat');
    await expect(k.s.shop.namePet(k.me, 'companion-collar', 'Buckle')).rejects.toMatchObject({ code: 'not-owned' });
    for (const coat of ['golden', '']) await expect(k.s.shop.chooseCoat(k.me, 'pet-dog', coat)).rejects.toMatchObject({ code: 'invalid' });
    await expect(k.s.shop.chooseCoat(k.me, 'pet-cat', 'golden')).rejects.toMatchObject({ code: 'not-owned' });

    // Everything about them survives an export and an import.
    const before = await mine(), text = await k.s.backup.exportAll();
    await k.s.shop.chooseCoat(k.me, 'pet-shepherd', 'red-tri');
    await k.s.shop.unequip(k.me, 'petWear');
    await k.s.backup.importAll(text);
    expect(await mine()).toEqual(before);
    for (const coat of ['tabby', null, undefined]) {
      const file = JSON.parse(text);
      file.stores.inventory.find((i: { itemId: string }) => i.itemId === 'pet-doodle').coat = coat;
      expect(checkStores(file.stores).problems).toEqual(['A pet has a coat it does not come in.']);
    }

    // A backup from a version that sells them, opened by one that does not.
    upcoming.forEach((i) => { i.upcoming = true; });
    await expect(k.s.backup.importAll(text)).rejects.toMatchObject({ code: 'invalid' });
    expect(checkStores(JSON.parse(text).stores).problems).toEqual(['It has an item from a newer version of Questkeep. Update this one first.']);
  });
});

it('stocks at least twenty items with sensible prices', () => {
  expect(CATALOG.length).toBeGreaterThanOrEqual(20);
  expect(new Set(CATALOG.map((i) => i.id)).size).toBe(CATALOG.length);
  expect(CATALOG.every((i) => Number.isInteger(i.price) && i.price > 0 && i.description)).toBe(true);
});
