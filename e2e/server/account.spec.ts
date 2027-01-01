import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { finish, go, noSidewaysScroll, NOW, own, quick, tellTime, toast } from '../helpers.ts';
import { beat, checking, connection, held, inTime, settled } from './kit.ts';

const WORDS = 'three-made-up-words';
let count = 0;
const username = (info: { workerIndex: number }) => `p${info.workerIndex}x${Date.now().toString(36)}${count++}`;

async function start(page: Page, form: object = {}): Promise<{ id: string; username: string }> {
  const who = await (await page.request.post('/test/start', { data: { password: WORDS, ...form } })).json() as { id: string; username: string };
  await page.clock.install({ time: new Date(NOW) });
  await tellTime(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  return who;
}
/** A browser of its own, as another device would be. */
async function device(page: Page): Promise<Page> {
  const { baseURL, viewport } = test.info().project.use;
  const other = await (await page.context().browser()!.newContext({ baseURL: baseURL ?? 'http://localhost:5183', viewport: viewport ?? null, timezoneId: 'America/Chicago', locale: 'en-US' })).newPage();
  await other.clock.install({ time: new Date(NOW) });
  await tellTime(other);
  return other;
}
async function signIn(page: Page, name: string, password = WORDS) {
  await page.getByLabel('Username').fill(name);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}
const linkOf = async (page: Page) => page.getByRole('dialog').getByLabel('Link', { exact: true }).inputValue();

test('the button to invite someone stays in its place while the list of people loads or fails', async ({ page }) => {
  await start(page, { name: 'Robin', admin: true });
  let answer = () => {}, works = true;
  const held = new Promise<void>((done) => { answer = done; });
  await page.route('**/api/admin/people', async (route) => { await held; return works ? route.fallback() : route.abort(); });
  const invite = page.getByRole('button', { name: 'Invite someone' }), me = page.getByRole('listitem').filter({ hasText: '(you)' });
  const place = async () => (await invite.boundingBox())!.y;
  await go(page, 'people');
  await expect(invite).toBeVisible();
  await expect(me).toHaveCount(0);
  const before = await place();
  answer();
  await expect(me).toBeVisible();
  expect(await place()).toBe(before);

  works = false;
  await go(page, 'today');
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  await go(page, 'people');
  await expect(page.getByRole('alert')).toBeVisible();
  expect(await place()).toBe(before);
  await invite.click();
  expect(await linkOf(page)).toContain('/join#');
});

test('an invitation makes one account, and the person who sent it sees nothing inside', async ({ page }, info) => {
  await start(page, { name: 'Robin', admin: true });
  await go(page, 'people');
  await page.getByRole('button', { name: 'Invite someone' }).click();
  const link = await linkOf(page);
  expect(link).toContain('/join#');

  const theirs = await device(page), name = username(info);
  await theirs.goto(link);
  await theirs.getByLabel('Your name').fill('Sam');
  await theirs.getByLabel('Username').fill(name);
  await theirs.getByLabel(/^Password/).fill('short');
  await expect(theirs.getByText('Other people here cannot open your private lists.')).toBeVisible();
  await theirs.getByRole('button', { name: 'Create my account' }).click();
  await expect(theirs.getByRole('alert')).toContainText('10');
  await theirs.getByLabel(/^Password/).fill(WORDS);
  await theirs.getByRole('button', { name: 'Create my account' }).click();
  // The link has done its work, so it is no longer in the address.
  await expect(theirs.getByLabel('Name', { exact: true })).toBeVisible();
  expect(new URL(theirs.url()).pathname + new URL(theirs.url()).hash).toBe('/#/welcome');
  await theirs.getByLabel('Name', { exact: true }).fill('Ember');
  await theirs.getByRole('button', { name: 'Save and start' }).click();
  await quick(theirs).fill('Buy a present for Robin');
  await quick(theirs).press('Enter');
  await expect(finish(theirs, 'Buy a present for Robin')).toBeVisible();
  // A character's name is not the person's name.
  await go(theirs, 'account');
  await expect(theirs.getByLabel('Your name')).toHaveValue('Sam');

  await page.getByRole('button', { name: 'Done' }).click();
  await page.reload();
  const row = page.getByRole('listitem').filter({ hasText: name });
  await expect(row).toContainText('Sam');
  await expect(page.getByText('Buy a present')).toHaveCount(0);

  const third = await device(page);
  await third.goto(link);
  await third.getByLabel('Your name').fill('Lee');
  await third.getByLabel('Username').fill(username(info));
  await third.getByLabel(/^Password/).fill(WORDS);
  await third.getByRole('button', { name: 'Create my account' }).click();
  await expect(third.getByRole('alert')).toBeVisible();
  await theirs.context().close();
  await third.context().close();
});

test('a link for a new password signs the person out elsewhere, and they can see that it happened', async ({ page }) => {
  const theirs = await device(page), who = await start(theirs, { name: 'Sam' });
  await start(page, { name: 'Robin', admin: true });
  await go(page, 'people');
  await page.getByRole('listitem').filter({ hasText: who.username }).getByRole('button', { name: 'Manage Sam' }).click();
  await page.getByRole('menuitem', { name: 'Make a link for a new password' }).click();
  const link = await linkOf(page), fresh = await device(page);
  await fresh.goto(link);
  await fresh.getByLabel('New password').fill('four-more-made-up-words');
  await fresh.getByRole('button', { name: 'Save and sign in' }).click();
  await expect(fresh.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  await go(fresh, 'account');
  await expect(fresh.getByText(/^Your password was reset with a link on /)).toBeVisible();
  await inTime(theirs, theirs.getByRole('heading', { name: 'Sign in' }));
  await signIn(theirs, who.username);
  await expect(theirs.getByRole('alert')).toBeVisible();
  await signIn(theirs, who.username, 'four-more-made-up-words');
  await expect(theirs.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  await theirs.context().close();
  await fresh.context().close();
});

test('a person sees where they are signed in, ends one, and changes the password', async ({ page }) => {
  const who = await start(page), other = await device(page);
  await other.goto('/');
  await signIn(other, who.username);
  await expect(other.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  await go(page, 'account');
  await expect(page.getByText('Test browser (this one)')).toBeVisible();
  await page.getByRole('button', { name: /^Sign out Chrome|^Sign out Firefox|^Sign out Safari/ }).click();
  await toast(page, 'That device is signed out.');
  await inTime(other, other.getByRole('heading', { name: 'Sign in' }));
  await page.getByLabel('Current password').fill('not-the-password');
  await page.getByLabel('New password').fill('four-more-made-up-words');
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByLabel('Current password').fill(WORDS);
  await page.getByRole('button', { name: 'Change password' }).click();
  await toast(page, 'Password changed.');
  // This device stays signed in, and can still save.
  await page.getByLabel('Your name').fill('Rowan');
  await page.getByRole('button', { name: 'Save name' }).click();
  await toast(page, 'Name saved.');
  await signIn(other, who.username, 'four-more-made-up-words');
  await expect(other.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  await other.context().close();
});

test('an account that is turned off is signed out, and nothing in it is erased', async ({ page }) => {
  const theirs = await device(page), who = await start(theirs, { name: 'Sam' });
  await quick(theirs).fill('Oil the gate');
  await quick(theirs).press('Enter');
  await expect(finish(theirs, 'Oil the gate')).toBeVisible();
  await start(page, { name: 'Robin', admin: true });
  await go(page, 'people');
  const manage = page.getByRole('listitem').filter({ hasText: who.username }).getByRole('button', { name: 'Manage Sam' });
  await manage.click();
  await page.getByRole('menuitem', { name: 'Turn this account off' }).click();
  await page.getByRole('button', { name: 'Turn off', exact: true }).click();
  await toast(page, 'account is off');
  await beat(theirs);
  await signIn(theirs, who.username);
  await expect(theirs.getByRole('alert')).toBeVisible();
  await manage.click();
  await page.getByRole('menuitem', { name: 'Turn this account on' }).click();
  await toast(page, 'can sign in again');
  await signIn(theirs, who.username);
  await expect(finish(theirs, 'Oil the gate')).toBeVisible();
  await theirs.context().close();
});

test('signing out asks first while a change waits, and never claims to have worked without an answer', async ({ page }) => {
  await own(page);
  const line = await connection(page);
  line.writes('lost');
  await go(page, 'settings');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await toast(page, 'you are still signed in');
  await go(page, 'today');
  await quick(page).fill('Oil the gate');
  await quick(page).press('Enter');
  await expect(checking(page)).toBeVisible();
  await go(page, 'settings');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('dialog')).toContainText('One change is not settled yet.');
  await expect(page.getByRole('dialog')).toContainText('Oil the gate');
  await page.getByRole('button', { name: 'Stay signed in' }).click();
  await expect(checking(page)).toBeVisible();
  line.writes('open');
  await settled(page);
  expect((await held(page)).titles).toEqual(['Oil the gate']);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('questkeep.waiting')).length + sessionStorage.length)).toBe(0);
});

test('someone who does not look after the server is offered no way in', async ({ page }) => {
  await start(page);
  await go(page, 'settings');
  await expect(page.getByRole('link', { name: 'People on this server' })).toHaveCount(0);
  await go(page, 'people');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(0);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`the server's own pages have no axe violations and do not scroll sideways, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    const check = async (where: string) => {
      const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
      expect.soft(r.violations.map((v) => `${where}: ${v.id} ${v.nodes.slice(0, 3).map((n) => `${n.target} ${n.any[0]?.message ?? ''}`).join(' | ')}`)).toEqual([]);
      const size = page.viewportSize()!;
      await page.screenshot({ path: test.info().outputPath(`${where}.png`), fullPage: true });
      await page.setViewportSize({ width: 320, height: size.height });
      await noSidewaysScroll(page, `${where} at 320px`);
      await page.setViewportSize(size);
    };
    for (const [path, title] of [['/', 'Sign in'], ['/join#made-up', 'Join Questkeep'], ['/recover#made-up', 'Choose a new password']] as const) {
      // No blank page in between: in WebKit, a page with our headers sometimes never arrives after one.
      await page.goto(path);
      await expect(page.getByRole('heading', { name: title })).toBeVisible();
      await check(title);
    }
    await page.request.post('/test/start', { data: { admin: true } });
    await page.clock.install({ time: new Date(NOW) });
    await tellTime(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
    for (const [p, title] of [['settings', 'Settings'], ['account', 'Your account'], ['people', 'People'], ['spaces', 'Spaces']] as const) {
      await go(page, p);
      await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
      if (p === 'account') await expect(page.getByText('(this one)')).toBeVisible();
      if (p === 'people') await expect(page.getByRole('listitem').filter({ hasText: '(you)' })).toBeVisible();
      await check(p);
    }
    await go(page, 'today');
    const line = await connection(page);
    line.writes('lost');
    await quick(page).fill('Rename the-very-long-unbroken-file-name-from-the-scanner-that-never-ends and tell everyone');
    await quick(page).press('Enter');
    await expect(checking(page)).toBeVisible();
    await check('a waiting change');
    line.all('lost');
    await beat(page, 25 * 3_600_000);
    line.all('open');
    await inTime(page, page.getByRole('button', { name: 'Drop it' }));
    line.all('lost');
    await inTime(page, page.locator('.offline'));
    await check('a change to decide about, without a connection');
  });
}

test('a trial says so before and after someone signs in', async ({ page }) => {
  await page.route('**/api/session', async (route) => { const r = await route.fetch(); await route.fulfill({ response: r, json: { ...await r.json(), trial: true } }); });
  const notice = page.getByRole('complementary', { name: 'Trial' });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(notice).toContainText('Everything here will be deleted.');
  await start(page);
  await expect(notice).toBeVisible();
  await go(page, 'settings');
  await expect(notice).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
  await page.setViewportSize({ width: 320, height: 640 });
  await noSidewaysScroll(page, 'a trial at 320px');
  await page.screenshot({ path: test.info().outputPath('trial.png') });
});
