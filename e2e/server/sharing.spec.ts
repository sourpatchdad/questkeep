import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { add, finish, go, noSidewaysScroll, NOW, task, tellTime, toast } from '../helpers.ts';
import { beat, inTime } from './kit.ts';

let count = 0;
interface Someone { page: Page; username: string }
/** A person on a device of their own. */
async function someone(page: Page, name: string): Promise<Someone> {
  const who = await (await page.request.post('/test/start', { data: { name, username: `${name.toLowerCase()}-${test.info().workerIndex}x${Date.now().toString(36)}${count++}` } })).json() as { username: string };
  await page.clock.install({ time: new Date(NOW) });
  await tellTime(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  return { page, username: who.username };
}
async function another(page: Page, name: string): Promise<Someone> {
  const { baseURL, viewport } = test.info().project.use;
  return someone(await (await page.context().browser()!.newContext({ baseURL: baseURL!, viewport: viewport ?? null, timezoneId: 'America/Chicago', locale: 'en-US' })).newPage(), name);
}
async function spaces(page: Page) { await go(page, 'spaces'); await expect(page.getByRole('heading', { name: 'Spaces', exact: true })).toBeVisible(); }
async function create(page: Page, name: string) {
  await spaces(page);
  await page.getByRole('button', { name: 'New shared space' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill(name);
  await page.getByRole('button', { name: 'Create space' }).click();
  await toast(page, `Created ${name}.`);
  await expect(page.getByRole('heading', { name: `People in ${name}` })).toBeVisible();
}
async function invite(page: Page, username: string) {
  await page.getByRole('button', { name: 'Invite someone' }).click();
  await page.getByRole('dialog').getByLabel('Username').fill(username);
  await page.getByRole('dialog').getByRole('button', { name: 'Invite', exact: true }).click();
  await toast(page, 'If that username has an account here, the invitation is waiting for them.');
  await expect(page.getByRole('button', { name: `Cancel the invitation for ${username}` })).toBeVisible();
}
/** Robin has a household, and Sam comes in on another device. */
async function household(page: Page) {
  const robin = await someone(page, 'Robin'), sam = await another(page, 'Sam');
  await create(robin.page, 'Maple Street');
  await invite(robin.page, sam.username);
  await inTime(sam.page, sam.page.getByText('Robin invites you to Maple Street.'));
  await sam.page.getByRole('button', { name: 'Look' }).click();
  await sam.page.getByRole('button', { name: 'Join Maple Street' }).click();
  await toast(sam.page, 'You are in Maple Street now.');
  await expect(sam.page.getByRole('heading', { name: 'People in Maple Street' })).toBeVisible();
  return { robin, sam };
}
const person = (page: Page, name: string) => page.getByRole('region', { name: /^People in/ }).getByRole('listitem').filter({ hasText: name });
const manage = async (page: Page, name: string, what: string) => { await page.getByRole('button', { name: `Manage ${name}` }).click(); await page.getByRole('menuitem', { name: what }).click(); };

test('two people share a space, and each sees what the other does', async ({ page }) => {
  const { robin, sam } = await household(page);
  await inTime(robin.page, person(robin.page, 'Sam'));
  await go(robin.page, 'today');
  await add(robin.page, 'Water the plants');
  await go(sam.page, 'today');
  await inTime(sam.page, finish(sam.page, 'Water the plants'));
  await finish(sam.page, 'Water the plants').click();
  await expect(finish(sam.page, 'Water the plants')).toHaveCount(0);
  await expect(async () => { await beat(robin.page); await expect(finish(robin.page, 'Water the plants')).toHaveCount(0, { timeout: 300 }); }).toPass({ timeout: 8_000 });
  await sam.page.context().close();
});

test('a change to one date keeps a claim that someone else made meanwhile, and says so', async ({ page }) => {
  const { robin, sam } = await household(page);
  await go(robin.page, 'today');
  await add(robin.page, 'Feed the cat every day');
  await go(sam.page, 'today');
  await inTime(sam.page, finish(sam.page, 'Feed the cat'));
  await robin.page.getByRole('button', { name: /^Feed the cat/ }).click();
  const form = robin.page.getByRole('dialog');
  await form.getByRole('radio', { name: /^Only / }).check();
  await form.getByLabel('Notes').fill('The blue bowl');
  await sam.page.getByRole('button', { name: 'Actions for Feed the cat' }).click();
  await sam.page.getByRole('menuitem', { name: 'Take this on' }).click();
  await expect(task(sam.page, 'Feed the cat').locator('.person')).toHaveCount(1);
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await inTime(robin.page, form.getByText('This task changed since you opened it: who it is assigned to. What you typed is still here.'));
  await expect(form.getByLabel('Assigned to').locator('option:checked')).toHaveText('Sam');
  await form.getByRole('button', { name: 'Save mine instead' }).click();
  await toast(robin.page, 'Saved.');
  await expect(task(robin.page, 'Feed the cat').locator('.person')).toHaveAttribute('title', 'Assigned to Sam');
  await sam.page.context().close();
});

test('a form that comes back after a reload still says what someone else changed', async ({ page }) => {
  const { robin, sam } = await household(page);
  await go(robin.page, 'today');
  await add(robin.page, 'Feed the cat every day');
  await go(sam.page, 'today');
  await inTime(sam.page, finish(sam.page, 'Feed the cat'));
  await robin.page.getByRole('button', { name: /^Feed the cat/ }).click();
  const form = robin.page.getByRole('dialog');
  await form.getByRole('radio', { name: /^Only / }).check();
  await form.getByLabel('Notes').fill('The blue bowl');
  await sam.page.getByRole('button', { name: 'Actions for Feed the cat' }).click();
  await sam.page.getByRole('menuitem', { name: 'Take this on' }).click();
  await expect(task(sam.page, 'Feed the cat').locator('.person')).toHaveCount(1);
  await robin.page.reload();
  await expect(form.getByLabel('Notes')).toHaveValue('The blue bowl');
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(form.getByText('This task changed since you opened it: who it is assigned to. What you typed is still here.')).toBeVisible();
  await form.getByRole('button', { name: 'Save mine instead' }).click();
  await toast(robin.page, 'Saved.');
  await expect(task(robin.page, 'Feed the cat').locator('.person')).toHaveAttribute('title', 'Assigned to Sam');
  await sam.page.context().close();
});

test('pressing twice makes one space, and the keyboard stays on the page after each step', async ({ page }) => {
  const { robin, sam } = await household(page);
  let posts = 0;
  await robin.page.route('**/api/spaces', async (route) => { posts++; await new Promise((r) => setTimeout(r, 300)); return route.continue(); });
  await robin.page.getByRole('button', { name: 'New shared space' }).click();
  await robin.page.getByRole('dialog').getByLabel('Name').fill('Oak Lane');
  await robin.page.getByRole('button', { name: 'Create space' }).evaluate((b: HTMLButtonElement) => { b.click(); b.click(); });
  await toast(robin.page, 'Created Oak Lane.');
  expect(posts).toBe(1);
  await robin.page.getByRole('button', { name: /^Maple Street/ }).first().click();
  await expect(robin.page.getByRole('heading', { name: 'People in Maple Street' })).toBeVisible();
  await invite(robin.page, 'someone-else');
  await robin.page.getByRole('button', { name: 'Cancel the invitation for someone-else' }).press('Enter');
  await toast(robin.page, 'Invitation cancelled.');
  await expect(robin.page.getByRole('heading', { name: 'People in Maple Street' })).toBeFocused();
  await robin.page.getByLabel('Name of this space').fill('Birch Street');
  await robin.page.getByRole('button', { name: 'Save name' }).press('Enter');
  await toast(robin.page, 'Name saved.');
  await expect(robin.page.getByRole('heading', { name: 'This space' })).toBeFocused();
  await expect(robin.page.getByLabel('Name of this space')).toHaveValue('Birch Street');
  await manage(sam.page, 'Sam', 'Leave this space');
  await sam.page.getByRole('dialog').getByRole('button', { name: 'Leave' }).press('Enter');
  await toast(sam.page, /^You left/);
  await expect(sam.page.getByRole('heading', { name: 'Personal', exact: true })).toBeFocused();
  await sam.page.context().close();
});

test('an invitation that is cancelled takes its message away', async ({ page }) => {
  const robin = await someone(page, 'Robin'), sam = await another(page, 'Sam');
  await create(robin.page, 'Maple Street');
  await invite(robin.page, sam.username);
  await inTime(sam.page, sam.page.getByText('Robin invites you to Maple Street.'));
  await robin.page.getByRole('button', { name: `Cancel the invitation for ${sam.username}` }).click();
  await expect(async () => { await beat(sam.page); await expect(sam.page.getByText('Robin invites you to Maple Street.')).toHaveCount(0, { timeout: 300 }); }).toPass({ timeout: 8_000 });
  await sam.page.context().close();
});

test('someone who is removed is told, sees nothing more, and can be invited again', async ({ page }) => {
  const { robin, sam } = await household(page);
  await go(sam.page, 'today');
  await add(sam.page, 'Sweep the porch');
  await spaces(robin.page);
  await inTime(robin.page, person(robin.page, 'Sam'));
  await manage(robin.page, 'Sam', 'Remove Sam');
  await expect(robin.page.getByRole('dialog')).toContainText('Open tasks assigned to Sam go back to everyone.');
  await robin.page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await toast(robin.page, 'Removed Sam.');
  await expect(person(robin.page, 'Sam')).toHaveCount(0);
  await inTime(sam.page, sam.page.getByText('You are no longer in Maple Street. This is Personal.'));
  await expect(finish(sam.page, 'Sweep the porch')).toHaveCount(0);
  await spaces(sam.page);
  await expect(sam.page.getByRole('button', { name: /^Maple Street/ })).toHaveCount(0);
  await invite(robin.page, sam.username);
  await inTime(sam.page, sam.page.getByRole('button', { name: 'Turn down Maple Street' }));
  await sam.page.getByRole('button', { name: 'Turn down Maple Street' }).click();
  await toast(sam.page, 'Invitation turned down.');
  await inTime(robin.page, robin.page.getByRole('region', { name: /^People in/ }).filter({ hasNotText: 'Waiting for an answer' }));
  await sam.page.context().close();
});

test('an owner hands a space over, leaves it, and the new owner deletes it', async ({ page }) => {
  const { robin, sam } = await household(page);
  await inTime(robin.page, person(robin.page, 'Sam'));
  await manage(robin.page, 'Sam', 'Make the owner');
  await robin.page.getByRole('dialog').getByRole('button', { name: 'Make the owner' }).click();
  await toast(robin.page, 'Sam owns Maple Street now.');
  await expect(robin.page.getByRole('heading', { name: 'People in Maple Street' })).toBeFocused();
  await expect(person(robin.page, 'Sam')).toContainText('Owner');
  await manage(robin.page, 'Robin', 'Leave this space');
  await robin.page.getByRole('dialog').getByRole('button', { name: 'Leave' }).click();
  await toast(robin.page, 'You left Maple Street.');
  await expect(robin.page.getByRole('heading', { name: 'Personal' })).toBeVisible();
  await expect(robin.page.getByText('You are no longer in')).toHaveCount(0);
  await inTime(sam.page, sam.page.getByRole('button', { name: 'Delete this space' }));
  await sam.page.getByRole('button', { name: 'Delete this space' }).click();
  await sam.page.getByRole('button', { name: 'Delete the space' }).click();
  await toast(sam.page, 'Deleted Maple Street.');
  await expect(sam.page.getByRole('button', { name: /^Maple Street/ })).toHaveCount(0);
  await sam.page.context().close();
});

test('leaving whose answer is lost counts once, and a refused new space keeps its name in the form', async ({ page }) => {
  const { robin, sam } = await household(page);
  let lose = true;
  await sam.page.route('**/api/spaces/*/members/*', async (route) => { if (!lose) return route.fallback(); lose = false; await route.fetch(); return route.abort(); });
  await manage(sam.page, 'Sam', 'Leave this space');
  await sam.page.getByRole('dialog').getByRole('button', { name: 'Leave' }).click();
  await inTime(sam.page, sam.page.getByRole('heading', { name: 'Personal' }));
  await expect(sam.page.getByRole('region', { name: 'Changes to look at' })).toHaveCount(0);

  await robin.page.route('**/api/spaces', (route) => route.fulfill({ status: 403, headers: { 'Questkeep-Version': '1' }, json: { code: 'forbidden', message: 'Not now.' } }), { times: 1 });
  await robin.page.getByRole('button', { name: 'New shared space' }).click();
  await robin.page.getByRole('dialog').getByLabel('Name').fill('Oak Lane');
  await robin.page.getByRole('button', { name: 'Create space' }).click();
  await expect(robin.page.getByRole('dialog').getByRole('alert')).toHaveText('Not now.');
  await expect(robin.page.getByRole('dialog').getByLabel('Name')).toHaveValue('Oak Lane');
  await sam.page.context().close();
});

for (const scheme of ['light', 'dark'] as const) test(`the page for a shared space has no axe violations and fits, ${scheme}`, async ({ page }) => {
  await page.emulateMedia({ colorScheme: scheme });
  const { robin, sam } = await household(page);
  await inTime(robin.page, person(robin.page, 'Sam'));
  await invite(robin.page, 'someone-else');
  for (const p of [robin.page, sam.page]) { await noSidewaysScroll(p, 'spaces'); expect((await new AxeBuilder({ page: p }).analyze()).violations).toEqual([]); }
  await robin.page.getByRole('button', { name: 'Invite someone' }).click();
  expect((await new AxeBuilder({ page: robin.page }).analyze()).violations).toEqual([]);
  await sam.page.context().close();
});
