import { expect, test, type Page, type Request } from '@playwright/test';
import { add, finish, go, NOW, own, quick, task, tellTime, toast } from '../helpers.ts';
import { beat, checking, connection, inTime, makeAgain, settled } from './kit.ts';

/* Nothing someone typed may be the only copy and then go without a word. */

const WORDS = 'three-made-up-words';
/** Someone with a password, and a way to sign them in again. */
async function known(page: Page) {
  const me = await (await page.request.post('/test/start', { data: { password: WORDS } })).json() as { username: string };
  await page.clock.install({ time: new Date(NOW) });
  await tellTime(page);
  await page.goto('/');
  return async (tab = page) => {
    await expect(tab.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await tab.getByLabel('Username').fill(me.username);
    await tab.getByLabel('Password', { exact: true }).fill(WORDS);
    await tab.getByRole('button', { name: 'Sign in' }).click();
  };
}
const expire = (page: Page) => page.context().clearCookies({ name: 'questkeep' });
const notes = async (page: Page) => ((await (await page.request.get('/api/state')).json()) as { space: { tasks: { notes: string }[] } }).space.tasks.map((t) => t.notes);
const waiting = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('questkeep.waiting.')).length);
const move = async (page: Page, title: string) => {
  await page.getByRole('button', { name: `Actions for ${title}` }).click();
  await page.getByRole('menuitem', { name: /next Monday/i }).click();
};
const write = async (page: Page, title: string, text: string) => {
  await page.getByRole('button', { name: new RegExp(`^${title}`) }).click();
  await page.getByLabel('Notes').fill(text);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
};
/** A gate that writes to `path` stand at until it opens. */
async function gate(page: Page, path: string) {
  let open = () => {};
  const opened = new Promise<void>((r) => { open = r; });
  await page.route(path, async (route) => { if (route.request().method() !== 'GET') await opened; return route.fallback().catch(() => {}); });
  return open;
}

test('an edit that stands in line behind another change is kept when the session ends', async ({ page }) => {
  const signIn = await known(page);
  await add(page, 'Paint the fence');
  const open = await gate(page, '**/api/dates/*/due');
  await move(page, 'Paint the fence');
  await write(page, 'Paint the fence', 'Ten minutes of typing');
  await expire(page);
  open();
  await signIn();
  await expect(quick(page)).toBeVisible();
  // The move may have come first, and then the person decides about the edit with its words in front of them.
  await expect(async () => {
    await beat(page);
    if ((await notes(page))[0] === 'Ten minutes of typing') return;
    await expect(page.getByRole('region', { name: 'Changes to look at' })).toContainText('Ten minutes of typing', { timeout: 500 });
  }).toPass({ timeout: 10_000 });
});

test('an edit that stands in line comes back as typed when the page reloads', async ({ page }) => {
  await known(page);
  await add(page, 'Paint the fence');
  const open = await gate(page, '**/api/dates/*/due');
  await move(page, 'Paint the fence');
  await write(page, 'Paint the fence', 'Ten minutes of typing');
  await expect(page.getByRole('dialog').getByText('Saving', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Cancel' })).toBeDisabled();
  page.on('dialog', (d) => void d.accept());
  await page.reload();
  open();
  await expect(page.getByLabel('Notes')).toHaveValue('Ten minutes of typing');
  await expect(page.getByRole('dialog')).toContainText('This was not saved yet.');
});

test('a form does not say it is safe to close because of another change to the same task', async ({ page }) => {
  await own(page);
  await add(page, 'Paint the fence');
  // The move does arrive, and there the task stays in view.
  await go(page, 'all');
  const line = await connection(page);
  line.writes('proxy');
  await move(page, 'Paint the fence');
  await expect(checking(page)).toBeVisible();
  await write(page, 'Paint the fence', 'Ten minutes of typing');
  await expect(page.getByRole('dialog').getByText('Saving', { exact: true })).toBeVisible();
  await expect(page.getByText('You can close this.')).toHaveCount(0);
  await page.clock.fastForward(4_000);
  // The first change is still unknown, so this one was not sent, and the form says so and keeps the words.
  await expect(page.getByRole('dialog')).toContainText('Settle that one first');
  await expect(page.getByLabel('Notes')).toHaveValue('Ten minutes of typing');
  line.writes('open');
  await beat(page);
  await expect(async () => { await beat(page); expect(await waiting(page)).toBe(0); }).toPass({ timeout: 8_000 });
  await expect(page.getByLabel('Notes')).toHaveValue('Ten minutes of typing');
});

test('a form that was saved after all does not come back as not saved', async ({ page }) => {
  const signIn = await known(page);
  await add(page, 'Paint the fence');
  await expire(page);
  await write(page, 'Paint the fence', 'Two coats');
  // Reading everything takes longer than saving one thing.
  await page.route('**/api/state*', async (route) => { const r = await route.fetch(); await new Promise((d) => setTimeout(d, 800)); return route.fulfill({ response: r }); });
  await signIn();
  await settled(page);
  await expect(finish(page, 'Paint the fence')).toBeVisible();
  await expect.poll(() => notes(page)).toEqual(['Two coats']);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('making a change again never covers something the person was not shown', async ({ page }) => {
  await own(page);
  await add(page, 'Paint the fence');
  const line = await connection(page);
  line.writes('lost');
  await page.getByRole('button', { name: /^Paint the fence/ }).click();
  await page.getByLabel('Name', { exact: true }).fill('Paint the front fence');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(checking(page)).toBeVisible();
  const mine = line.sent[0]!, body = mine.postDataJSON() as { draft: object; expect: object };
  /** The same task, saved from another device. */
  const other = async (draft: object) => {
    const id = mine.url().split('/').at(-1)!, w = await (await page.request.get(`/api/tasks/${id}`)).json() as { task: { version: number }; dates: { id: string; version: number }[] };
    const r = await page.request.fetch(mine.url(), {
      method: 'PATCH', headers: { ...mine.headers(), 'idempotency-key': crypto.randomUUID() },
      data: { ...body, draft: { ...body.draft, ...draft }, expect: { task: w.task.version, occurrence: { id: w.dates[0]!.id, version: w.dates[0]!.version } } },
    });
    expect(r.ok(), await r.text()).toBe(true);
  };
  await other({ title: 'Paint the back fence' });
  line.writes('open');
  await inTime(page, page.getByRole('row', { name: /^Name/ }));
  await expect(page.getByRole('row', { name: /^Notes/ })).toHaveCount(0);
  await other({ title: 'Paint the back fence', notes: 'Long notes from the phone' });
  // Before the page has heard of it.
  await page.getByRole('button', { name: 'Make this change again' }).click();
  await expect(page.getByRole('row', { name: /^Notes/ })).toContainText('Long notes from the phone');
  expect(await notes(page)).toEqual(['Long notes from the phone']);
  // And news that comes in by itself is shown too.
  await other({ title: 'Paint the back fence', notes: 'Even longer notes' });
  await inTime(page, page.getByRole('row', { name: /^Notes/ }).filter({ hasText: 'Even longer notes' }));
  await makeAgain(page);
  await settled(page);
  await expect(finish(page, 'Paint the front fence')).toBeVisible();
});

test('an edit the rules refuse can be let go when its first answer was lost', async ({ page }) => {
  await own(page);
  await add(page, 'Paint the fence');
  const line = await connection(page);
  line.writes('proxy');
  await page.getByRole('button', { name: /^Paint the fence/ }).click();
  await page.getByLabel('Tags').fill('a b c d e f g h i j k l m');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(checking(page)).toBeVisible();
  line.writes('open');
  await inTime(page, page.getByRole('button', { name: 'Drop it' }));
  await expect(page.getByRole('region', { name: 'Changes to look at' })).toContainText('Keep a task to 12 tags.');
  await expect(page.getByRole('button', { name: 'Make this change again' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Drop it' }).click();
  await settled(page);
  expect(await waiting(page)).toBe(0);
});

test('signing out while a save is on its way asks first and leaves nothing behind', async ({ page }) => {
  await own(page);
  const open = await gate(page, '**/api/spaces/*/tasks');
  await quick(page).fill('Buy a present for Sam');
  await quick(page).press('Enter');
  await go(page, 'settings');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('dialog')).toContainText('Buy a present for Sam');
  await page.getByRole('button', { name: 'Sign out and remove' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  open();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toContain('present');
});

test('signing out finishes when only its answer was lost, and says so when nobody knows', async ({ page }) => {
  await own(page);
  await go(page, 'settings');
  let reads = false;
  await page.route('**/api/**', async (route) => {
    if (route.request().method() !== 'DELETE') return reads ? route.fallback() : route.abort();
    await route.fetch();
    return route.abort();
  });
  await page.getByRole('button', { name: 'Sign out' }).click();
  await toast(page, 'you may or may not be signed out');
  reads = true;
  await expect(async () => { await beat(page); await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible({ timeout: 500 }); }).toPass({ timeout: 8_000 });
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
});

test('a second link pasted into the same tab is the one that is used', async ({ page }) => {
  await page.goto('/join#old-one');
  await page.getByLabel('Your name').fill('Sam');
  await page.getByLabel('Username').fill(`s${Date.now()}`);
  await page.getByLabel(/^Password/).fill(WORDS);
  await page.goto('/join#new-one');
  const sent = page.waitForRequest('**/api/join');
  await page.getByRole('button', { name: 'Create my account' }).click();
  expect((await sent).postDataJSON()).toMatchObject({ token: 'new-one' });
});

test('older dates that could not be read can be asked for again', async ({ page }) => {
  await page.request.post('/test/start');
  await tellTime(page);
  const then = await page.context().newPage();
  await then.clock.install({ time: new Date('2026-09-01T10:00:00-05:00') });
  await then.goto('/');
  await add(then, 'Paint the fence');
  await finish(then, 'Paint the fence').click();
  await toast(then, 'Finished');
  await then.close();
  let fail = true, asked = 0;
  await page.route('**/api/spaces/*/history*', (route) => { asked++; return fail ? route.abort() : route.fallback(); });
  await page.clock.install({ time: new Date(NOW) });
  await page.goto('/#/completed');
  const look = page.getByRole('button', { name: 'Look for older ones' });
  await expect(look).toBeVisible();
  await expect(page.getByText('Looking for older ones.')).toHaveCount(0);
  await page.waitForTimeout(1_500);
  expect(asked, 'it does not keep asking by itself').toBeLessThan(4);
  fail = false;
  await look.click();
  await expect(task(page, 'Paint the fence')).toBeVisible();
});

test('a save that was on its way when the session ended goes again after signing in on the same page', async ({ page }) => {
  const signIn = await known(page);
  const open = await gate(page, '**/api/spaces/*/tasks');
  await quick(page).fill('Water plants');
  await quick(page).press('Enter');
  await expire(page);
  await inTime(page, page.getByRole('heading', { name: 'Sign in' }));
  open();
  await signIn();
  await settled(page);
  await expect(finish(page, 'Water plants')).toHaveCount(1);
});

/** The same browser, with a second tab open. */
async function second(page: Page) {
  const other = await page.context().newPage();
  await other.clock.install({ time: new Date(NOW) });
  await other.goto('/');
  await expect(quick(other)).toBeVisible();
  return other;
}

test('a task that another tab found saved is not called unsaved or offered again', async ({ page }) => {
  await own(page);
  const other = await second(page), line = await connection(page), theirs = await connection(other);
  line.writes('proxy');
  // Neither tab can settle it by asking again. Only the question whether it was saved gets through.
  await other.route('**/api/spaces/*/tasks', (route) => route.abort());
  await quick(page).fill('Water plants');
  await quick(page).press('Enter');
  await expect(checking(page)).toBeVisible();
  const compare = other.getByRole('button', { name: 'Compare with what is there now' });
  await expect(async () => { await beat(other, 20_000); await expect(compare).toBeVisible({ timeout: 300 }); }).toPass({ timeout: 10_000 });
  await compare.click();
  await settled(other);
  expect(theirs.sent.some((r) => r.url().endsWith('/requests/stop'))).toBe(true);
  await expect(page.getByRole('region', { name: 'Changes to look at' })).toHaveCount(0);
  await page.waitForTimeout(300);
  await expect(page.getByText('was not added')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open it' })).toHaveCount(0);
  await expect(finish(page, 'Water plants')).toHaveCount(1);
});

test('signing out in one tab signs out the other, and what was typed there waits for the same person', async ({ page }) => {
  const signIn = await known(page);
  await add(page, 'Paint the fence');
  const other = await second(page);
  await other.getByRole('button', { name: /^Paint the fence/ }).click();
  await other.getByLabel('Notes').fill('Something private');
  await go(page, 'settings');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(other.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(other.getByText('You signed out in another tab.')).toBeVisible();
  await signIn(other);
  await expect(other.getByLabel('Notes')).toHaveValue('Something private');
});

test('a sign-out nobody answered is finished when the app opens again', async ({ page }) => {
  await own(page);
  const line = await connection(page);
  line.writes('lost');
  await quick(page).fill('Buy a present for Sam');
  await quick(page).press('Enter');
  await expect(checking(page)).toBeVisible();
  await go(page, 'settings');
  await page.getByRole('button', { name: 'Sign out' }).click();
  line.all('unheard');
  await page.getByRole('button', { name: 'Sign out and remove' }).click();
  await toast(page, 'you may or may not be signed out');
  line.all('open');
  page.on('dialog', (d) => void d.accept());
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toContain('present');
});

test('signing out names both what waits and what was only typed, and keeps what is typed after that', async ({ page }) => {
  const signIn = await known(page), line = await connection(page);
  line.writes('lost');
  await quick(page).fill('Waiting one');
  await quick(page).press('Enter');
  await expect(checking(page)).toBeVisible();
  await quick(page).fill('A long thought');
  await go(page, 'settings');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('dialog')).toContainText('Waiting one');
  await expect(page.getByRole('dialog')).toContainText('What you typed here and have not saved goes too.');
  line.writes('open');
  const open = await gate(page, '**/api/session');
  await page.getByRole('button', { name: 'Sign out and remove' }).click();
  await go(page, 'today');
  await expect(quick(page)).toHaveValue('A long thought');
  await quick(page).fill('Something newer');
  open();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  const left = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
  expect(left).not.toContain('A long thought');
  expect(left).toContain('Something newer');
  await signIn();
  await expect(quick(page)).toHaveValue('Something newer');
});

test('what one person leaves behind when a sign-out goes unanswered is neither shown to the next person nor sent for them', async ({ page }) => {
  const signIn = await known(page), other = await second(page), line = await connection(page);
  // One tab holds typed text. The other has a change waiting, asks to sign out, and is closed before anyone knows.
  await quick(other).fill('Typed by the first');
  line.writes('lost');
  await quick(page).fill('Waiting from the first');
  await quick(page).press('Enter');
  await expect(checking(page)).toBeVisible();
  await go(page, 'settings');
  await page.getByRole('button', { name: 'Sign out' }).click();
  line.all('lost');
  await page.getByRole('button', { name: 'Sign out and remove' }).click();
  await toast(page, 'you may or may not be signed out');
  await page.close();

  // Someone else signs in on this device, in the tab that is still open.
  const theirs = await connection(other);
  theirs.writes('lost');
  await other.request.post('/test/start', { data: { name: 'Sam' } });
  await inTime(other, other.getByRole('heading', { name: 'Sign in' }));
  theirs.writes('open');
  const before = theirs.sent.length;
  other.on('dialog', (d) => void d.accept());
  await other.reload();
  await expect(quick(other)).toHaveValue('');
  await beat(other);
  await expect(other.getByText(/from the first|by the first/)).toHaveCount(0);
  await expect(other.getByRole('region', { name: 'Changes to look at' })).toHaveCount(0);
  await go(other, 'settings');
  await other.getByRole('button', { name: 'Sign out' }).click();
  // Nothing of the first person's is counted or named here either.
  await expect(other.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(theirs.sent.slice(before).map((r) => r.method())).toEqual(['DELETE']);

  // The first person gets both back.
  await signIn(other);
  await go(other, 'today');
  await expect(quick(other)).toHaveValue('Typed by the first');
  await inTime(other, finish(other, 'Waiting from the first'));
});

for (const [when, last] of [['the last date of its series', true], ['a date, and the next one is open', false]] as const) {
  test(`what was typed for one date comes back when another tab finished ${when}`, async ({ page }) => {
    await own(page);
    await add(page, 'Water plants every day');
    if (last) {
      await page.getByRole('button', { name: /^Water plants/ }).click();
      await page.getByLabel('Ends').selectOption('count');
      await page.getByLabel('Number of times').fill('1');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
    const other = await second(page);
    await page.getByRole('button', { name: /^Water plants/ }).click();
    const form = page.getByRole('dialog');
    await form.getByRole('radio', { name: 'Only Tue, Jan 12' }).check({ force: true });
    await form.getByLabel('Notes').fill('Only the ones by the door');
    await finish(other, 'Water plants').click();
    await toast(other, 'coins');
    page.on('dialog', (d) => void d.accept());
    await page.reload();
    await expect(form.getByLabel('Notes')).toHaveValue('Only the ones by the door');
    await expect(form).toContainText('This date was finished or replaced since you opened it. What you typed is still here to copy.');
    await expect(form.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    // It does not put the name of another date on it.
    await expect(form.getByRole('radio', { name: 'Only one date' })).toBeChecked();
    await form.getByRole('radio', { name: 'Every date' }).check({ force: true });
    await expect(form.getByLabel('Notes')).toHaveValue('');
    await form.getByRole('radio', { name: 'Only one date' }).check({ force: true });
    await expect(form.getByLabel('Notes')).toHaveValue('Only the ones by the door');
  });
}

test('a character changed on another device is shown before this one is saved over it', async ({ page }) => {
  await own(page);
  let lose = true;
  const sent: Request[] = [];
  await page.route('**/api/me/character', (route) => { sent.push(route.request()); return lose ? route.abort() : route.fallback(); });
  await go(page, 'character');
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Robin');
  await page.getByRole('radio', { name: 'Broad' }).check({ force: true });
  await page.getByRole('button', { name: 'Save character' }).click();
  await expect(checking(page)).toBeVisible();
  const mine = sent[0]!, body = mine.postDataJSON() as { appearance: object };
  /** The same character, saved from another device. */
  const other = async (appearance: object) => {
    const r = await page.request.fetch(mine.url(), { method: 'PUT', headers: { ...mine.headers(), 'idempotency-key': crypto.randomUUID() }, data: { ...body, appearance: { ...body.appearance, build: 'slim', ...appearance } } });
    expect(r.ok(), await r.text()).toBe(true);
  };
  await other({});
  const compare = page.getByRole('button', { name: 'Compare with what is there now' });
  await expect(async () => { await beat(page, 20_000); await expect(compare).toBeVisible({ timeout: 300 }); }).toPass({ timeout: 10_000 });
  await compare.click();
  const row = (name: string) => page.getByRole('row', { name: new RegExp(`^${name} `) });
  await expect(row('Build')).toContainText('Narrow');
  await expect(row('Hair color')).toHaveCount(0);
  await other({ hairColor: 'ink' });
  lose = false;
  const before = sent.length;
  // Before the page has heard of it.
  await page.getByRole('button', { name: 'Make this change again' }).click();
  await expect(row('Hair color')).toContainText('Ink');
  await expect(page.getByText('What is there now changed in the meantime.')).toBeVisible();
  expect(sent).toHaveLength(before);
  await makeAgain(page);
  expect(sent).toHaveLength(before + 1);
  await settled(page);
});

for (const typed of [false, true]) {
  test(`the character form ${typed ? 'keeps what someone typed and takes on the rest of' : 'takes on'} the saved details when they arrive after it opened`, async ({ page }) => {
    await own(page);
    const name = page.getByLabel('Name', { exact: true }), pronouns = page.getByLabel('Pronouns (optional)');
    await go(page, 'character');
    await expect(name).toHaveValue('Robin');
    let open = () => {};
    const opened = new Promise<void>((r) => { open = r; });
    await page.route('**/api/state*', async (route) => { await opened; return route.fallback(); });
    await name.fill('Juniper');
    await page.getByRole('button', { name: 'Save character' }).click();
    await expect(page.getByRole('heading', { name: 'Wardrobe', exact: true })).toBeVisible();
    await go(page, 'character');
    await expect(name).toHaveValue('Robin');
    if (typed) await pronouns.fill('they');
    const news = page.waitForResponse('**/api/state*');
    open();
    await (await news).finished();
    await expect(name).toHaveValue('Juniper');
    await expect(pronouns).toHaveValue(typed ? 'they' : '');
  });
}

for (const what of ['notes', 'schedule'] as const) {
  test(`an edit of every date made again says first what one date would lose (${what})`, async ({ page }) => {
    await own(page);
    await add(page, 'Water plants every day');
    const line = await connection(page);
    line.writes('lost');
    await page.getByRole('button', { name: /^Water plants/ }).click();
    if (what === 'notes') await page.getByLabel('Notes').fill('All of them');
    else await page.getByRole('radio', { name: 'After I finish it' }).check({ force: true });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(checking(page)).toBeVisible();
    // Another device writes something on this date only, and moves it.
    const mine = line.sent[0]!, id = mine.url().split('/').at(-1)!;
    type Whole = { task: { version: number; notes: string } & Record<string, unknown>; dates: { id: string; version: number; dueDate: string; override: object | null }[] };
    const whole = async () => (await (await page.request.get(`/api/tasks/${id}`)).json()) as Whole;
    const w = await whole(), body = mine.postDataJSON() as { draft: object };
    const r = await page.request.fetch(mine.url(), {
      method: 'PATCH', headers: { ...mine.headers(), 'idempotency-key': crypto.randomUUID() },
      data: { draft: { ...body.draft, recurrence: w.task.recurrence, notes: 'Gate code 12', dueDate: '2027-01-14' }, scope: 'one', expect: { task: w.task.version, occurrence: { id: w.dates[0]!.id, version: w.dates[0]!.version } } },
    });
    expect(r.ok(), await r.text()).toBe(true);
    line.writes('open');
    await inTime(page, page.getByRole('row', { name: /^Notes on Tue, Jan 12/ }));
    await expect(page.getByRole('row', { name: /^Notes on/ })).toContainText('Gate code 12');
    const moved = page.getByRole('row', { name: /^Moved from Tue, Jan 12/ });
    await expect(moved).toHaveCount(what === 'schedule' ? 1 : 0);
    await makeAgain(page);
    await settled(page);
    // The server replaced what the table said it would, and nothing else.
    const open = (await whole()).dates.at(-1)!;
    expect([open.override, open.dueDate]).toEqual([null, what === 'schedule' ? '2027-01-12' : '2027-01-14']);
  });
}

test('a form that comes back does not say that one date was changed when it was not', async ({ page }) => {
  await own(page);
  await add(page, 'Water plants every day');
  const other = await second(page);
  await page.getByRole('button', { name: /^Water plants/ }).click();
  await page.getByLabel('Notes').fill('All of them');
  // Moved, and then finished, so first the date and then the whole row is different when the form comes back.
  await move(other, 'Water plants');
  page.on('dialog', (d) => void d.accept());
  await page.reload();
  await expect(page.getByLabel('Notes')).toHaveValue('All of them');
  await expect(page.getByText('You also changed')).toHaveCount(0);
  await expect(other.getByRole('button', { name: 'Actions for Water plants' })).toHaveCount(0);
  await go(other, 'all');
  await finish(other, 'Water plants').click();
  await toast(other, 'coins');
  await page.reload();
  await expect(page.getByLabel('Notes')).toHaveValue('All of them');
  await expect(page.getByText('You also changed')).toHaveCount(0);
  await page.getByRole('dialog').getByRole('radio', { name: 'Only one date' }).check({ force: true });
  await page.getByLabel('Notes').fill('Just this one');
  await page.getByRole('dialog').getByRole('radio', { name: 'Every date' }).check({ force: true });
  await expect(page.getByText('You also changed only this date.')).toBeVisible();
});

test('a form for a task that another device made repeat comes back as it was, also from an earlier version', async ({ page }) => {
  await own(page);
  await add(page, 'Water plants');
  const other = await second(page);
  await page.getByRole('button', { name: /^Water plants/ }).click();
  await page.getByLabel('Notes').fill('All of them');
  await other.getByRole('button', { name: /^Water plants/ }).click();
  await other.getByRole('radio', { name: 'After I finish it' }).check({ force: true });
  await other.getByRole('button', { name: 'Save', exact: true }).click();
  await toast(other, 'Saved.');
  // An earlier version did not write down which part was changed.
  await page.evaluate(() => { const k = Object.keys(sessionStorage).find((x) => x.endsWith('.editor'))!, form = JSON.parse(sessionStorage.getItem(k)!) as { by?: object }; delete form.by; sessionStorage.setItem(k, JSON.stringify(form)); });
  page.on('dialog', (d) => void d.accept());
  await page.reload();
  await expect(page.getByLabel('Notes')).toHaveValue('All of them');
  await expect(page.getByText('You also changed')).toHaveCount(0);
  await expect(page.getByRole('dialog').getByRole('radio', { name: /^Only/ })).toHaveCount(0);
});
