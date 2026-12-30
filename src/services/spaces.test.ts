import { beforeEach, describe, expect, it } from 'vitest';
import { openRows } from '../domain/views.ts';
import { emptyDraft } from './tasks.ts';
import { kit, ZONE, type Kit } from './testKit.ts';

let k: Kit;
let home: string;
let office: string;
beforeEach(async () => {
  k = await kit();
  await k.s.session.startDemo(ZONE, { replace: true });
  const spaces = await k.s.people.spaces('robin');
  home = spaces.find((x) => x.kind === 'household')!.id;
  office = spaces.find((x) => x.kind === 'team')!.id;
});
const rows = async (who: string, space: string) => openRows(await k.s.tasks.space(who, space), '2027-01-05');
const row = async (who: string, space: string, title: string) => (await rows(who, space)).find((r) => r.title === title)!;

describe('who can see what', () => {
  it('keeps personal spaces private, even from housemates', async () => {
    await expect(k.s.tasks.space('sam', 'space-robin')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(k.s.tasks.space('robin', 'space-sam')).rejects.toMatchObject({ code: 'forbidden' });
    const seen = (await Promise.all((await k.s.people.spaces('robin')).map((s) => rows('robin', s.id)))).flat();
    expect(seen.some((r) => r.title.includes('surprise'))).toBe(false);
  });
  it('checks access on every write, not only on reads', async () => {
    const mine = await row('robin', 'space-robin', 'Book a dental cleaning');
    await expect(k.s.tasks.complete('sam', mine.key)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(k.s.tasks.update('sam', mine.task.id, mine.task)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(k.s.tasks.create('sam', 'space-robin', { ...emptyDraft(ZONE), title: 'Hi' })).rejects.toMatchObject({ code: 'forbidden' });
  });
  it('shares a character only by choice, and never a level without permission', async () => {
    expect((await k.s.people.party('robin', home)).map((p) => [p.character.name, p.level])).toEqual([['Sam', null]]);
    await k.db.put('inventory', { id: 'sam:pet-doodle', userId: 'sam', itemId: 'pet-doodle', acquiredAt: 0, nickname: 'Waffles', coat: 'cocoa' });
    expect((await k.s.people.party('robin', home))[0]!.coat, 'it stayed at home').toBeNull();
    await k.db.put('equipment', { id: 'sam:pet', userId: 'sam', slot: 'pet', itemId: 'pet-doodle' });
    expect((await k.s.people.party('robin', home))[0]).toMatchObject({ equipped: { pet: 'pet-doodle' }, coat: 'cocoa' });
    expect(await k.s.people.party('robin', office)).toEqual([]);
    await k.s.people.updateSharing('sam', home, { shareCharacter: false });
    expect(await k.s.people.party('robin', home)).toEqual([]);
  });
  it('drops access as soon as someone leaves', async () => {
    await k.s.people.removeMember('sam', home, 'sam');
    await expect(k.s.tasks.space('sam', home)).rejects.toMatchObject({ code: 'forbidden' });
    expect((await row('robin', home, 'Fix the loose stair rail')).assigneeId).toBeNull();
  });
  it('limits member management to admins and owners', async () => {
    await expect(k.s.people.addMember('sam', home, 'jo')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(k.s.people.setRole('sam', home, 'sam', 'admin')).rejects.toMatchObject({ code: 'forbidden' });
    await k.s.people.setRole('robin', home, 'sam', 'admin');
    await k.s.people.addMember('sam', home, 'jo');
    expect((await k.s.tasks.space('jo', home)).members).toHaveLength(3);
  });
});

describe('shared tasks', () => {
  it('pays only the person who finished it, once', async () => {
    const soap = await row('robin', home, 'Buy dish soap and sponges');
    const before = { robin: (await k.s.shop.belongings('robin')).wallet.coins, sam: (await k.s.shop.belongings('sam')).wallet.coins };
    const results = await Promise.all([k.s.tasks.complete('robin', soap.key), k.s.tasks.complete('sam', soap.key)]);
    expect(results.map((r) => r.changed)).toEqual([true, false]);
    expect((await k.s.shop.belongings('robin')).wallet.coins).toBe(before.robin + 5);
    expect((await k.s.shop.belongings('sam')).wallet.coins).toBe(before.sam);
  });
  it('takes a reward back from someone who has left, and lets them see nothing more', async () => {
    const soap = await row('robin', home, 'Buy dish soap and sponges'), coins = async (who: string) => (await k.s.shop.belongings(who)).wallet.coins;
    const before = { robin: await coins('robin'), sam: await coins('sam') };
    await k.s.tasks.complete('sam', soap.key);
    await k.s.people.removeMember('robin', home, 'sam');
    expect(await coins('sam')).toBe(before.sam + 5);
    await expect(k.s.tasks.reopen('sam', soap.key)).rejects.toMatchObject({ code: 'forbidden' });
    expect((await k.s.tasks.reopen('robin', soap.key)).returned.coins).toBe(5);
    expect((await k.s.tasks.reopen('robin', soap.key)).returned.coins).toBe(0);
    expect({ robin: await coins('robin'), sam: await coins('sam') }).toEqual(before);
    await expect(k.s.tasks.space('sam', home)).rejects.toMatchObject({ code: 'forbidden' });
  });
  it('lets only the assignee finish an assigned task', async () => {
    const rail = await row('robin', home, 'Fix the loose stair rail');
    expect(rail.locked).toBe('Assigned to Sam');
    await expect(k.s.tasks.complete('robin', rail.key)).rejects.toMatchObject({ code: 'forbidden' });
  });
  it('lets one person claim an open task', async () => {
    const soap = await row('robin', home, 'Buy dish soap and sponges');
    await k.s.tasks.claim('sam', soap.key, true);
    await expect(k.s.tasks.claim('robin', soap.key, true)).rejects.toMatchObject({ code: 'conflict' });
    await k.s.tasks.claim('sam', soap.key, false);
    await k.s.tasks.claim('robin', soap.key, true);
  });
});

describe('the demo', () => {
  it('is the same every time for the same clock', async () => {
    const first = await k.s.backup.exportAll();
    await k.s.session.startDemo(ZONE, { replace: true });
    expect(await k.s.backup.exportAll()).toBe(first);
  });
  it('leaves room to shop, with something still out of reach', async () => {
    const { wallet } = await k.s.shop.belongings('robin');
    expect(wallet.coins).toBeGreaterThan(100);
    expect(wallet.coins).toBeLessThan(500);
    expect(wallet.xp).toBeGreaterThanOrEqual(150);
  });
  it.each(['2028-02-29T18:00:00Z', '2027-03-14T18:00:00Z', '2027-12-31T23:30:00Z', '2027-06-06T04:59:00Z'])('seeds on %s', async (now) => {
    k.clock.set(now);
    await k.s.session.startDemo(ZONE, { replace: true });
    expect((await k.s.people.spaces('robin'))).toHaveLength(3);
  });
});

describe('backup', () => {
  it('survives a round trip', async () => {
    const saved = await k.s.backup.exportAll();
    await k.s.session.startOwn(ZONE, { replace: true });
    expect((await k.s.session.current())!.mode).toBe('own');
    await k.s.backup.importAll(saved);
    expect(await k.s.backup.exportAll()).toBe(saved);
  });
  it('changes nothing when the file is bad', async () => {
    const saved = await k.s.backup.exportAll();
    const broken = JSON.parse(saved);
    broken.stores.tasks.push({ no: 'id' });
    for (const text of ['nope', '{}', JSON.stringify(broken)]) await expect(k.s.backup.importAll(text)).rejects.toMatchObject({ code: 'invalid' });
    expect(await k.s.backup.exportAll()).toBe(saved);
  });
});
