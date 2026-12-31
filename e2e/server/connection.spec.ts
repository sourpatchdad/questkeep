import { expect, test } from '@playwright/test';
import { STATUS } from '../../src/domain/errors.ts';
import { add, arrive, coins, finish, go, NOW, own, quick, task, tellTime, toast } from '../helpers.ts';
import { beat, checking, connection, held, inTime, makeAgain, settled } from './kit.ts';

for (const [how, way] of [['is lost', 'unheard'], ['is a page from a proxy', 'proxy'], ['never comes because the save never arrived', 'lost']] as const) {
  test(`when the answer to a save ${how}, the task is added once`, async ({ page }) => {
    await own(page);
    const line = await connection(page);
    line.writes(way);
    await quick(page).fill('Oil the gate');
    await quick(page).press('Enter');
    await expect(checking(page)).toContainText('Oil the gate');
    // It does not claim to be saved, and does not claim to have failed.
    await expect(page.locator('.toast')).toHaveCount(0);
    // The box is free for the next one, which does not have to wait for this one.
    await expect(quick(page)).toHaveValue('');
    line.writes('open');
    await beat(page);
    await settled(page);
    await expect(finish(page, 'Oil the gate')).toHaveCount(1);
    expect(new Set(line.keys()).size).toBe(1);
    expect(line.sent.length).toBeGreaterThan(1);
    expect((await held(page)).titles).toEqual(['Oil the gate']);
  });

  test(`when the answer to finishing a task ${how}, its coins are paid once`, async ({ page }) => {
    await own(page);
    await add(page, 'Oil the gate');
    const line = await connection(page);
    line.writes(way);
    await finish(page, 'Oil the gate').click();
    await expect(checking(page)).toContainText('Oil the gate');
    line.writes('open');
    await beat(page);
    await settled(page);
    await coins(page, 10);
    expect((await held(page)).coins).toBe(10);
  });
}

test('a save without an answer survives a reload and is settled with the same request', async ({ page }) => {
  await own(page);
  const line = await connection(page);
  line.writes('unheard');
  await quick(page).fill('Oil the gate');
  await quick(page).press('Enter');
  await expect(checking(page)).toBeVisible();
  await page.reload();
  await expect(checking(page)).toContainText('Oil the gate');
  // The text is in the change that waits, so offering it for typing again would invite a second one.
  await expect(quick(page)).toHaveValue('');
  line.writes('open');
  await beat(page);
  await settled(page);
  expect(new Set(line.keys()).size).toBe(1);
  expect((await held(page)).titles).toEqual(['Oil the gate']);
});

test('a lost connection shows within ten seconds, nothing is claimed, and what was typed stays', async ({ page }) => {
  await own(page);
  await add(page, 'Water the ferns');
  const line = await connection(page);
  line.all('lost');
  await expect(page.getByText('Not connected. Changes cannot be saved right now.')).toBeVisible({ timeout: 10_000 });
  await quick(page).fill('Oil the gate');
  await quick(page).press('Enter');
  await toast(page, 'Not connected');
  await expect(quick(page)).toHaveValue('Oil the gate');
  // Refused here, so there is nothing to be unsure of.
  expect(line.sent).toHaveLength(0);
  await expect(finish(page, 'Water the ferns')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Questkeep is not answering' })).toBeVisible();
  line.all('open');
  await beat(page);
  await expect(quick(page)).toHaveValue('Oil the gate');
  await expect(page.locator('.offline')).toHaveCount(0);
  // Without a reload in between, too, and a screen reader hears that it is back.
  line.all('lost');
  await inTime(page, page.locator('.offline'));
  await expect(page.locator('.offline')).toContainText(/This is how things were at 10:2\d AM\./);
  line.all('open');
  await inTime(page, page.getByRole('status').filter({ hasText: 'Connected again.' }));
  await quick(page).press('Enter');
  await expect(finish(page, 'Oil the gate')).toHaveCount(1);
  expect((await held(page)).titles).toEqual(['Oil the gate', 'Water the ferns']);
});

test('an answer that hangs counts as unknown, not as failed', async ({ page }) => {
  await own(page);
  let hang = true;
  await page.route('**/api/spaces/*/tasks', async (route) => { if (hang) await new Promise(() => {}); return route.fallback(); });
  await quick(page).fill('Oil the gate');
  await Promise.all([page.waitForRequest('**/api/spaces/*/tasks'), quick(page).press('Enter')]);
  await beat(page, 10_500);
  await expect(checking(page)).toBeVisible();
  hang = false;
  await beat(page);
  await settled(page);
  expect((await held(page)).titles).toEqual(['Oil the gate']);
});

test('after a minute the person can compare and make the change again, and a late first copy counts for nothing', async ({ page }) => {
  await own(page);
  const line = await connection(page);
  line.writes('lost');
  await quick(page).fill('Oil the gate');
  await quick(page).press('Enter');
  await expect(checking(page)).toBeVisible();
  const compare = page.getByRole('button', { name: 'Compare with what is there now' });
  await expect(compare).toHaveCount(0);
  await beat(page, 61_000);
  const first = line.sent[0]!;
  // Only the copies are still lost. The question about them gets through.
  await page.route('**/api/spaces/*/tasks', (route) => route.abort());
  line.writes('open');
  await compare.click();
  await expect(page.getByText('This was not saved, and it will not be unless you make it again.')).toBeVisible();
  await page.unroute('**/api/spaces/*/tasks');
  await makeAgain(page);
  await settled(page);
  await expect(finish(page, 'Oil the gate')).toHaveCount(1);
  // The first copy was held up somewhere, and arrives now.
  const late = await page.request.fetch(first.url(), { method: first.method(), headers: { ...first.headers(), 'X-Test-Now': String(new Date(NOW).getTime() + 90_000) }, data: first.postData()! });
  expect(late.ok()).toBe(false);
  expect((await held(page)).titles).toEqual(['Oil the gate']);
});

test('a change that waited more than a day is never sent again by itself', async ({ page }) => {
  await own(page);
  const line = await connection(page);
  // Only saves are lost at first. An app that has already noticed a lost connection sends nothing.
  line.writes('lost');
  await quick(page).fill('Oil the gate');
  await quick(page).press('Enter');
  await expect(checking(page)).toBeVisible();
  line.all('lost');
  // A last question may still be out, and its answer would have the save tried once more.
  await inTime(page, page.locator('.offline'));
  const before = line.sent.length;
  await beat(page, 25 * 3_600_000);
  line.all('open');
  await inTime(page, page.getByText('This waited for more than a day, so it was not sent again.'));
  expect(line.sent.slice(before).filter((r) => r.url().endsWith('/tasks'))).toHaveLength(0);
  await page.getByRole('button', { name: 'Drop it' }).click();
  await settled(page);
  expect((await held(page)).titles).toEqual([]);
});

test('a change that waited more than a day and was saved after all just leaves the list', async ({ page }) => {
  await own(page);
  const line = await connection(page);
  line.writes('unheard');
  await quick(page).fill('Oil the gate');
  await quick(page).press('Enter');
  await expect(checking(page)).toBeVisible();
  line.all('lost');
  await beat(page, 25 * 3_600_000);
  line.all('open');
  await beat(page);
  await settled(page);
  await go(page, 'all');
  await expect(finish(page, 'Oil the gate')).toHaveCount(1);
  expect((await held(page)).titles).toEqual(['Oil the gate']);
});

test('a waiting change that another device overtook is not saved over it, and both versions are shown', async ({ page }) => {
  await own(page);
  await add(page, 'Paint the fence');
  const line = await connection(page);
  line.writes('lost');
  await page.getByRole('button', { name: /^Paint the fence/ }).click();
  await page.getByLabel('Name', { exact: true }).fill('Paint the front fence');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Questkeep is checking whether this was saved.');
  // The other device's change, which gets through.
  const mine = line.sent[0]!, body = mine.postDataJSON() as { draft: object };
  const theirs = await page.request.fetch(mine.url(), { method: mine.method(), headers: { ...mine.headers(), 'idempotency-key': crypto.randomUUID() }, data: { ...body, draft: { ...body.draft, title: 'Paint the back fence' } } });
  expect(theirs.ok()).toBe(true);
  line.writes('open');
  await inTime(page, page.getByText(/^This was not saved\. /));
  // The form makes way for the question, which is behind it.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const row = page.getByRole('row', { name: /^Name/ });
  await expect(row).toContainText('Paint the front fence');
  await expect(row).toContainText('Paint the back fence');
  expect((await held(page)).titles).toEqual(['Paint the back fence']);
  await makeAgain(page);
  await settled(page);
  await expect(task(page, 'Paint the front fence')).toBeVisible();
  expect((await held(page)).titles).toEqual(['Paint the front fence']);
});

test('two tabs with one waiting change work on it one at a time', async ({ page }) => {
  await own(page);
  const line = await connection(page);
  line.writes('lost');
  await quick(page).fill('Oil the gate');
  await quick(page).press('Enter');
  await expect(checking(page)).toBeVisible();
  const other = await page.context().newPage();
  await other.clock.install({ time: new Date(NOW) });
  const second = await connection(other);
  await other.goto('/');
  await expect(checking(other)).toBeVisible();
  await beat(other);
  await expect(checking(other)).toBeVisible();
  // The first tab works on it, so the second leaves it alone.
  expect(second.sent).toHaveLength(0);
  // Closing the first tab hands it over.
  await page.close();
  await beat(other);
  await settled(other);
  await expect(finish(other, 'Oil the gate')).toHaveCount(1);
  expect(new Set([...line.keys(), ...second.keys()]).size).toBe(1);
  expect((await held(other)).titles).toEqual(['Oil the gate']);
});

test('an expired session loses neither a change that was sent nor one that was only typed', async ({ page }) => {
  const me = await (await page.request.post('/test/start', { data: { password: 'three-made-up-words' } })).json() as { username: string };
  await page.clock.install({ time: new Date(NOW) });
  await tellTime(page);
  await page.goto('/');
  const signIn = async () => {
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await page.getByLabel('Username').fill(me.username);
    await page.getByLabel('Password', { exact: true }).fill('three-made-up-words');
    await page.getByRole('button', { name: 'Sign in' }).click();
  };
  await quick(page).fill('Paint the fence');
  await page.getByRole('button', { name: 'Add details' }).click();
  await page.getByLabel('Notes').fill('Two coats');
  await page.context().clearCookies({ name: 'questkeep' });
  await page.getByRole('button', { name: 'Add task' }).click();
  await signIn();
  // It was sent once already, so it goes by itself, and the form does not come back to invite a second one.
  await settled(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await finish(page, 'Paint the fence').waitFor();
  expect((await held(page)).titles).toEqual(['Paint the fence']);
  await page.getByRole('button', { name: /^Paint the fence/ }).click();
  await expect(page.getByLabel('Notes')).toHaveValue('Two coats');
  // One that was only typed, and never sent, does come back.
  await page.getByLabel('Notes').fill('Three coats');
  await page.context().clearCookies({ name: 'questkeep' });
  await inTime(page, page.getByRole('heading', { name: 'Sign in' }));
  await signIn();
  await expect(page.getByLabel('Notes')).toHaveValue('Three coats');
  await expect(page.getByRole('dialog')).toContainText('This was not saved yet.');
});

test('someone else signing in on the same browser neither sees nor sends what waits', async ({ page }) => {
  await own(page);
  const cookies = await page.context().cookies();
  const line = await connection(page);
  line.writes('lost');
  await quick(page).fill('Buy a present');
  await quick(page).press('Enter');
  await expect(checking(page)).toBeVisible();
  await page.request.post('/test/start', { data: { name: 'Sam' } });
  line.writes('open');
  await inTime(page, page.getByRole('heading', { name: 'Sign in' }));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  const before = line.sent.length;
  await beat(page);
  await expect(page.getByText('Buy a present')).toHaveCount(0);
  await expect(quick(page)).toHaveValue('');
  expect(line.sent.length).toBe(before);
  expect((await held(page)).titles).toEqual([]);
  await page.context().addCookies(cookies);
  await page.reload();
  await settled(page);
  await expect(finish(page, 'Buy a present')).toHaveCount(1);
});

test('an app that is too old asks for a reload, and then saves what it could not', async ({ page }) => {
  await own(page);
  let old = true;
  await page.route('**/api/**', (route) => (old ? route.fulfill({ status: STATUS['update-needed'], headers: { 'Questkeep-Version': 'test' }, json: { code: 'update-needed', message: 'Reload.' } }) : route.fallback()));
  await quick(page).fill('Oil the gate');
  await quick(page).press('Enter');
  await expect(page.getByRole('heading', { name: 'Questkeep was updated' })).toBeVisible();
  old = false;
  await page.getByRole('button', { name: 'Reload' }).click();
  await settled(page);
  await expect(finish(page, 'Oil the gate')).toHaveCount(1);
  await expect(quick(page)).toHaveValue('');
  expect((await held(page)).titles).toEqual(['Oil the gate']);
});

test('a late answer closes only the form it belongs to', async ({ page }) => {
  await own(page);
  await add(page, 'Paint the fence');
  await add(page, 'Water the ferns');
  const line = await connection(page);
  line.writes('unheard');
  await page.getByRole('button', { name: /^Paint the fence/ }).click();
  await page.getByLabel('Name', { exact: true }).fill('Paint the front fence');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Questkeep is checking whether this was saved.');
  // Escape closes it without asking, because nothing here is the only copy.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: /^Water the ferns/ }).click();
  await page.getByLabel('Notes').fill('Not the cactus');
  // Checked twice, so a failure says whether the text was gone before the answer came or only after it.
  await expect(page.getByLabel('Notes')).toHaveValue('Not the cactus');
  line.writes('open');
  // The app asks again by itself within seconds. A jump of the clock could take the message away before it is seen.
  await expect(page.locator('.toast', { hasText: 'Saved.' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel('Notes')).toHaveValue('Not the cactus');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await held(page)).titles).toEqual(['Paint the front fence', 'Water the ferns']);
});

test('what one device does shows on the other', async ({ page }) => {
  await own(page);
  const other = await page.context().newPage();
  await other.clock.install({ time: new Date(NOW) });
  await other.goto('/');
  await add(page, 'Oil the gate');
  await inTime(other, finish(other, 'Oil the gate'));
  await finish(other, 'Oil the gate').click();
  await toast(other, 'Finished');
  await inTime(page, page.locator('.coins').filter({ hasText: /^10 / }));
  await expect(finish(page, 'Oil the gate')).toHaveCount(0);
});

test('leaving with text that is not saved asks first', async ({ page }) => {
  await own(page);
  const asked: string[] = [];
  page.on('dialog', (d) => { asked.push(d.type()); void d.dismiss(); });
  await quick(page).fill('Oil the gate');
  await page.evaluate(() => { location.reload(); });
  await expect.poll(() => asked).toEqual(['beforeunload']);
  await expect(quick(page)).toHaveValue('Oil the gate');
  await quick(page).fill('');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  expect(asked).toHaveLength(1);
});

test('dates from months ago are fetched when someone goes looking, and can be reopened', async ({ page }) => {
  await page.request.post('/test/start');
  const then = await page.context().newPage();
  await tellTime(page);
  await then.clock.install({ time: new Date('2026-09-01T10:00:00-05:00') });
  await then.goto('/');
  await add(then, 'Paint the fence');
  await finish(then, 'Paint the fence').click();
  await toast(then, 'Finished');
  await then.close();
  await page.clock.install({ time: new Date(NOW) });
  await page.goto('/#/completed');
  await expect(task(page, 'Paint the fence')).toBeVisible();
  await page.getByRole('checkbox', { name: 'Reopen Paint the fence' }).click();
  await go(page, 'all');
  await expect(finish(page, 'Paint the fence')).toHaveCount(1);
});

test('a new person sees Today only once their character is there, so nothing moves under a press', async ({ page }, info) => {
  await arrive(page);
  await expect(page.getByRole('button', { name: 'Skip for now' })).toBeVisible();
  let letGo = () => {};
  const until = new Promise<void>((r) => { letGo = r; });
  await page.route('**/api/state*', async (route) => { await until; await route.fallback(); });
  const [answer] = await Promise.all([page.waitForResponse((r) => r.url().endsWith('/me/character')), page.getByRole('button', { name: 'Skip for now' }).click()]);
  expect(answer.ok()).toBe(true);
  const today = page.getByRole('heading', { name: 'Today', exact: true });
  await expect(page.getByText('Your character is saved. Opening Questkeep.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Skip for now' })).toBeDisabled();
  await expect(today).toHaveCount(0);
  letGo();
  await expect(today).toBeVisible();
  // At once, not a moment later. A phone has no room for the panel.
  if (info.project.name === 'desktop') expect(await page.getByRole('button', { name: 'Hide character panel' }).count()).toBe(1);
  await expect(page).toHaveURL(/#\/today$/);
});

test('moving a task to another day keeps its time', async ({ page }) => {
  await own(page);
  await add(page, 'Board the train at 5pm');
  await page.getByRole('button', { name: 'Actions for Board the train' }).click();
  await page.getByRole('menuitem', { name: /tomorrow/i }).click();
  await toast(page, 'Moved to tomorrow');
  await go(page, 'upcoming');
  await expect(task(page, 'Board the train')).toContainText('5:00 PM');
});
