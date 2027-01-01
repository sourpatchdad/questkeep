import { expect, test, type Page } from '@playwright/test';
import { add, finish, go, own, quick } from '../helpers.ts';
import { beat, checking, connection, held, inTime, makeAgain, settled } from './kit.ts';

/* A wrong press or a screen that stops working must not take the only copy of someone's words. */

const waiting = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('questkeep.waiting.')).length);
const list = (page: Page) => page.getByRole('region', { name: 'Changes to look at' });
const STOPPED = 'This screen stopped working';

/** A task that never arrived and is too old to send, which only this device still holds. */
async function old(page: Page) {
  await own(page);
  const line = await connection(page);
  line.writes('lost');
  await quick(page).fill('Oil the gate');
  await quick(page).press('Enter');
  await expect(checking(page)).toBeVisible();
  line.all('lost');
  await inTime(page, page.locator('.offline'));
  await beat(page, 25 * 3_600_000);
  line.all('open');
  await inTime(page, page.getByRole('button', { name: 'Drop it' }));
  return line;
}

/** The page asks the server when it is looked at again. Unlike a jump of the clock, that cuts off nothing that is on its way. */
const look = (page: Page) => page.evaluate(() => { dispatchEvent(new Event('focus')); });

/** Have the page draw something it cannot. Gives back a way to end that, which waits until the page has the right answer. */
async function breaks(page: Page) {
  // Another number in both answers, so the page loads when this starts and again when it ends.
  const news = <T extends { me: number }>(c: T) => ({ ...c, me: c.me + 1000 });
  let broken = true;
  await page.route('**/api/changes', async (route) => { if (!broken) return route.fallback(); const r = await route.fetch(); return route.fulfill({ response: r, json: news(await r.json() as { me: number }) }); });
  await page.route('**/api/state*', async (route) => {
    if (!broken) return route.fallback();
    const r = await route.fetch(), s = await r.json() as { changes: { me: number }; space: { tasks: object[] } };
    return route.fulfill({ response: r, json: { ...s, changes: news(s.changes), space: { ...s.space, tasks: s.space.tasks.map((t) => ({ ...t, tags: null })) } } });
  });
  await expect(async () => { if (!(await page.getByRole('heading', { name: STOPPED }).count())) { await look(page); throw new Error('Not yet'); } }).toPass({ timeout: 8_000, intervals: [100, 250, 500] });
  return async () => {
    let loaded = false;
    page.on('request', (r) => { if (r.url().includes('/api/state')) void r.response().then(() => { loaded = true; }, () => undefined); });
    broken = false;
    await expect(async () => { if (!loaded) { await look(page); throw new Error('Not loaded yet'); } }).toPass({ timeout: 8_000, intervals: [100, 250, 500] });
  };
}

test('a dropped change comes back with Undo, and is made once', async ({ page }) => {
  const line = await old(page);
  await page.getByRole('button', { name: 'Drop it' }).click();
  await expect(list(page)).toHaveCount(0);
  expect(await waiting(page)).toBe(0);
  const message = page.locator('.toast', { hasText: 'Add “Oil the gate”' });
  await expect(message).toBeVisible();
  // It stays until someone closes it, because this may be the only copy.
  await beat(page, 60_000);
  const sent = line.sent.length;
  await message.getByRole('button', { name: 'Undo' }).click();
  await expect(list(page)).toContainText('Oil the gate');
  await expect(message).toHaveCount(0);
  await beat(page);
  expect(line.sent.slice(sent).filter((r) => r.url().endsWith('/tasks')), 'nothing goes by itself').toHaveLength(0);
  expect((await held(page)).titles).toEqual([]);
  await makeAgain(page);
  await settled(page);
  await expect(finish(page, 'Oil the gate')).toHaveCount(1);
  expect((await held(page)).titles).toEqual(['Oil the gate']);
});

test('Undo goes with the session, so the next person never sees what someone dropped', async ({ page }) => {
  await old(page);
  await page.getByRole('button', { name: 'Drop it' }).click();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
  // Someone else signs in here.
  await page.request.post('/test/start');
  await inTime(page, page.getByRole('heading', { name: 'Sign in' }));
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
  await page.reload();
  await expect(quick(page)).toBeVisible();
  await expect(page.getByText('Oil the gate')).toHaveCount(0);
  expect(await waiting(page)).toBe(0);
});

for (const way of ['back', 'link', 'reload'] as const) {
  test(`typed text comes back after the screen stopped working: ${way}`, async ({ page }) => {
    await own(page);
    await add(page, 'Paint the fence');
    await page.evaluate(() => { location.hash = '#/all'; });
    await page.getByRole('button', { name: /^Paint the fence/ }).click();
    await page.getByLabel('Notes').fill('Ten minutes of typing');
    const mend = await breaks(page);
    await mend();
    page.on('dialog', (d) => void d.accept());
    if (way === 'back') await page.goBack(); else if (way === 'link') await page.evaluate(() => { location.hash = '#/lists'; }); else await page.reload();
    await expect(page.getByRole('heading', { name: STOPPED })).toHaveCount(0);
    await expect(page.getByLabel('Notes')).toHaveValue('Ten minutes of typing');
    await expect(page.getByRole('dialog')).toContainText('This was not saved yet.');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
}

test('a form that was saved before the screen stopped working does not come back', async ({ page }) => {
  await own(page);
  await add(page, 'Paint the fence');
  await page.evaluate(() => { location.hash = '#/all'; });
  const line = await connection(page);
  line.writes('unheard');
  await page.getByRole('button', { name: /^Paint the fence/ }).click();
  await page.getByLabel('Name', { exact: true }).fill('Paint the front fence');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Questkeep is checking whether this was saved.');
  const mend = await breaks(page);
  line.writes('open');
  await mend();
  await page.goBack();
  await settled(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(finish(page, 'Paint the front fence')).toHaveCount(1);
});

/** A save that stands at the door while the screen stops working. The server will refuse it, for too many tags. */
async function refusedLater(page: Page) {
  await own(page);
  await add(page, 'Paint the fence');
  await page.evaluate(() => { location.hash = '#/all'; });
  let answer = () => {}, asked = Promise.resolve();
  await page.route('**/api/tasks/*', async (route) => { if (route.request().method() === 'PATCH') await asked; return route.fallback(); });
  const messages = page.locator('.toast', { hasText: 'was not saved. Keep a task to 12 tags.' });
  /** Save the open form, and go on after the screen stopped working. */
  const save = async (to: string) => {
    const before = await messages.count();
    asked = new Promise<void>((r) => { answer = r; });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('dialog').getByText('Saving', { exact: true })).toBeVisible();
    const mend = await breaks(page);
    await mend();
    await go(page, to);
    await expect(page.getByRole('heading', { name: STOPPED })).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    answer();
    await expect(messages).toHaveCount(before + 1);
  };
  await page.getByRole('button', { name: /^Paint the fence/ }).click();
  await page.getByLabel('Notes').fill('Ten minutes of typing');
  await page.getByLabel('Tags').fill('a b c d e f g h i j k l m');
  await save('today');
  return { messages, save };
}

test('a save that is refused after the screen stopped working hands the text back', async ({ page }) => {
  const { messages } = await refusedLater(page);
  await messages.getByRole('button', { name: 'Open it' }).click();
  await expect(page.getByLabel('Notes')).toHaveValue('Ten minutes of typing');
  await expect(page.getByLabel('Tags')).toHaveValue('a b c d e f g h i j k l m');
  // Given up here, it does not come back.
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Discard' }).click();
  await page.reload();
  await expect(quick(page)).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('text that was handed back survives a reload and another form', async ({ page }) => {
  await refusedLater(page);
  // A form that is opened and closed in between takes nothing with it.
  await page.getByRole('button', { name: /^Paint the fence/ }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  let asked = false;
  page.on('dialog', (d) => { asked = true; void d.accept(); });
  await page.reload();
  expect(asked, 'leaving asks first').toBe(true);
  await expect(page.getByLabel('Notes')).toHaveValue('Ten minutes of typing');
});

test('an older message opens the newest text, and a second press opens nothing', async ({ page }) => {
  const { messages, save } = await refusedLater(page);
  // Stopped once more, so the form comes back by itself and its message stays.
  const mend = await breaks(page);
  await mend();
  await go(page, 'all');
  await expect(page.getByLabel('Notes')).toHaveValue('Ten minutes of typing');
  await page.getByLabel('Notes').fill('Twenty minutes of typing');
  await save('today');
  await messages.first().getByRole('button', { name: 'Open it' }).click();
  await expect(page.getByLabel('Notes')).toHaveValue('Twenty minutes of typing');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Discard' }).click();
  await messages.getByRole('button', { name: 'Open it' }).click();
  await expect(messages).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('refused text can be opened when the browser has no room to keep it', async ({ page }) => {
  await page.addInitScript(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) { if (k.endsWith('.unsaved')) throw new DOMException('full', 'QuotaExceededError'); set.call(this, k, v); };
  });
  const { messages } = await refusedLater(page);
  await messages.getByRole('button', { name: 'Open it' }).click();
  await expect(page.getByLabel('Notes')).toHaveValue('Ten minutes of typing');
});

test('handed back text is not lost when there is room for one copy and its form stops working', async ({ page }) => {
  await refusedLater(page);
  // A shape this version cannot draw, and a browser with no room for the same text twice.
  await page.evaluate(() => { const k = Object.keys(sessionStorage).find((x) => x.endsWith('.unsaved'))!; sessionStorage.setItem(k, JSON.stringify((JSON.parse(sessionStorage.getItem(k)!) as object[]).map((f) => ({ ...f, tags: null })))); });
  await page.addInitScript(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k.endsWith('.editor') && Object.keys(this).some((x) => x.endsWith('.unsaved'))) throw new DOMException('full', 'QuotaExceededError');
      set.call(this, k, v);
    };
  });
  page.on('dialog', (d) => void d.accept());
  const form = page.getByRole('dialog', { name: 'This form stopped working' });
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await expect(form.getByLabel('What you typed')).toHaveValue(/Ten minutes of typing/);
  }
});

test('a save that stood in line never covers what was typed since', async ({ page }) => {
  await own(page);
  await add(page, 'Paint the fence');
  await page.evaluate(() => { location.hash = '#/all'; });
  let open = () => {};
  const opened = new Promise<void>((r) => { open = r; });
  await page.route('**/api/dates/*/due', async (route) => { await opened; return route.fallback(); });
  await page.getByRole('button', { name: 'Actions for Paint the fence' }).click();
  await page.getByRole('menuitem', { name: /next Monday/i }).click();
  await page.getByRole('button', { name: /^Paint the fence/ }).click();
  await page.getByLabel('Notes').fill('First words');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('dialog').getByText('Saving', { exact: true })).toBeVisible();
  const mend = await breaks(page);
  await mend();
  await page.goBack();
  await expect(page.getByLabel('Notes')).toHaveValue('First words');
  await page.getByLabel('Notes').fill('First words and more');
  const sent = page.waitForResponse((r) => r.request().method() === 'PATCH');
  open();
  await sent;
  page.on('dialog', (d) => void d.accept());
  await page.reload();
  await expect(page.getByLabel('Notes')).toHaveValue('First words and more');
});

test('the message about a dropped change fits the screen, however long the notes', async ({ page }) => {
  await own(page);
  const line = await connection(page);
  line.writes('lost');
  await quick(page).fill('Oil the gate');
  await page.getByRole('button', { name: 'Add details' }).click();
  await page.getByLabel('Notes').fill('Long notes. '.repeat(400));
  await page.getByRole('button', { name: 'Add task' }).click();
  await expect(checking(page)).toBeAttached();
  await page.keyboard.press('Escape');
  line.all('lost');
  await inTime(page, page.locator('.offline'));
  await beat(page, 25 * 3_600_000);
  line.all('open');
  await inTime(page, page.getByRole('button', { name: 'Drop it' }));
  await page.getByRole('button', { name: 'Drop it' }).click();
  const undo = page.getByRole('button', { name: 'Undo' });
  await expect(undo).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: 'Dismiss message' })).toBeInViewport({ ratio: 1 });
  await undo.click();
  await expect(list(page)).toContainText('Long notes. '.repeat(400).trim());
});

test('a form that stops working itself leaves the app usable and shows what was typed', async ({ page }) => {
  await own(page);
  await add(page, 'Paint the fence');
  await page.getByRole('button', { name: /^Paint the fence/ }).click();
  await page.getByLabel('Notes').fill('Ten minutes of typing');
  // A form kept in a shape this version cannot draw.
  const spoil = () => page.evaluate(() => { const k = Object.keys(sessionStorage).find((x) => x.endsWith('.editor'))!; sessionStorage.setItem(k, JSON.stringify({ ...JSON.parse(sessionStorage.getItem(k)!) as object, tags: null })); });
  await spoil();
  page.on('dialog', (d) => void d.accept());
  await page.reload();
  const form = page.getByRole('dialog', { name: 'This form stopped working' });
  await expect(form).toContainText('Ten minutes of typing');
  // Opening it again stops again, and still loses nothing.
  await form.getByRole('button', { name: 'Open it again' }).click();
  await expect(form).toContainText('Ten minutes of typing');
  // The question is announced, and the focus goes along, also when the button that had it is gone.
  for (const ask of [() => page.keyboard.press('Escape'), () => form.getByRole('button', { name: 'Discard' }).press('Enter')]) {
    await ask();
    await expect(form.getByRole('alert')).toHaveText('Discard what you typed?');
    await expect(form.getByRole('button', { name: 'Keep it' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(form.getByRole('button', { name: 'Open it again' })).toBeFocused();
  }
  await expect(form).toContainText('Ten minutes of typing');
  await form.getByRole('button', { name: 'Discard' }).click();
  await form.getByRole('button', { name: 'Discard' }).click();
  await expect(form).toHaveCount(0);
  await expect(finish(page, 'Paint the fence')).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
});
