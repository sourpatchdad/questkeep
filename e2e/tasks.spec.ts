import { expect, test, type Page } from '@playwright/test';
import { add, coins, demo, finish, go, own, quick, task, toast } from './helpers.ts';
import { SERVER } from './one-browser.ts';
import { STATUS } from '../src/domain/errors.ts';

const QUARTER = ['Tue, Jan 19, 2027', 'Tue, Apr 20, 2027', 'Tue, Jul 20, 2027', 'Tue, Oct 19, 2027', 'Tue, Jan 18, 2028'];

test('add, edit, finish, and reopen a task, with everything kept after a refresh', async ({ page }) => {
  const problems = await own(page);
  await add(page, 'Call the dentist');
  await page.getByRole('button', { name: /^Call the dentist/ }).click();
  await page.getByLabel('Name', { exact: true }).fill('Call the dentist about Thursday');
  await page.getByLabel('Notes').fill('Ask about the late slot');
  await page.getByLabel('Time (optional)').fill('15:30');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(task(page, 'Call the dentist about Thursday')).toContainText('3:30 PM');

  await finish(page, 'Call the dentist about Thursday').click();
  await toast(page, '+10 coins, +10 XP');
  await coins(page, 10);
  await page.reload();
  await coins(page, 10);
  await expect(page.getByRole('checkbox', { name: 'Reopen Call the dentist about Thursday' })).toBeChecked();
  await page.getByRole('checkbox', { name: 'Reopen Call the dentist about Thursday' }).click();
  await toast(page, '10 coins and 10 XP returned');
  await coins(page, 0);
  expect(problems).toEqual([]);
});

test('every third Tuesday, quarterly, from one line of text', async ({ page }) => {
  await own(page);
  await quick(page).fill('Review household finances every third Tuesday, quarterly');
  await expect(page.locator('.quick-read')).toContainText('Every 3 months on the third Tuesday');
  await page.getByRole('button', { name: 'Add details' }).click();
  await expect(page.getByRole('list', { name: 'Next dates' }).getByRole('listitem')).toHaveText(QUARTER);
  await page.getByRole('button', { name: 'Add task' }).click();
  await go(page, 'upcoming');
  await expect(page.locator('.task-title', { hasText: 'Review household finances' }).first()).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: /^Review household finances/ }).first().click();
  await expect(page.getByRole('list', { name: 'Next dates' }).getByRole('listitem')).toHaveText(QUARTER);
});

test('the same schedule built by hand in the editor', async ({ page }) => {
  await own(page);
  await quick(page).fill('Review household finances');
  await page.getByRole('button', { name: 'Add details' }).click();
  await page.getByRole('radio', { name: 'On a schedule' }).check();
  await page.getByLabel('Unit').selectOption('month');
  await page.getByLabel('How many').fill('3');
  await page.getByRole('radio', { name: 'By weekday' }).check();
  await page.getByLabel('Which one').selectOption('third');
  await page.getByLabel('Weekday', { exact: true }).selectOption('Tuesday');
  await expect(page.getByRole('list', { name: 'Next dates' }).getByRole('listitem')).toHaveText(QUARTER);
});

test('finishing a repeating task brings up the right next date', async ({ page }) => {
  await demo(page);
  // Monday's watering, finished on Tuesday: Wednesday is next.
  await finish(page, 'Water the plants').click();
  await toast(page, /Next: Tomorrow|Next: Wed/);
  await go(page, 'upcoming');
  await expect(finish(page, 'Water the plants')).toHaveCount(1);

  // Counted from completion: 14 days after today.
  await page.getByRole('button', { name: /^Space: / }).click();
  await page.getByRole('menuitemradio', { name: /Field office/ }).click();
  await go(page, 'today');
  await finish(page, 'Follow up with Hartwell Supply').click();
  await toast(page, /Next: .*Jan 26/);
});

test('a missed date can be skipped, moved, or edited alone without touching the series', async ({ page }) => {
  await demo(page);
  await page.getByRole('button', { name: 'Actions for Walk for 20 minutes' }).click();
  await page.getByRole('menuitem', { name: 'Skip this date' }).click();
  await toast(page, 'Skipped. Next:');
  await coins(page, 295);
  await page.locator('.toast', { hasText: 'Skipped' }).getByRole('button', { name: 'Undo' }).click();
  await expect(finish(page, 'Walk for 20 minutes')).toBeVisible();

  await page.getByRole('button', { name: /^Walk for 20 minutes/ }).click();
  await page.getByRole('radio', { name: /^Only / }).check();
  await page.getByLabel('Name', { exact: true }).fill('Walk with Lee');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await finish(page, 'Walk with Lee').click();
  await go(page, 'upcoming');
  await expect(finish(page, 'Walk for 20 minutes')).toBeVisible();
});

test('two fast clicks and a second tab still pay once', async ({ page, context }) => {
  await demo(page);
  const other = await context.newPage();
  await other.clock.install({ time: new Date('2027-01-12T10:20:00-06:00') });
  await other.goto('/');
  await expect(finish(other, 'Book a dental cleaning')).toBeVisible();
  await Promise.all([page, other].map((p) => finish(p, 'Book a dental cleaning').evaluate((el: HTMLInputElement) => { el.click(); el.click(); })));
  await coins(page, 300);
  await coins(other, 300);
  await page.reload();
  await coins(page, 300);
});

test('delete, archive, duplicate, search, and filter', async ({ page }) => {
  await demo(page);
  const menu = async (title: string, item: string) => { await page.getByRole('button', { name: `Actions for ${title}` }).first().click(); await page.getByRole('menuitem', { name: item, exact: true }).click(); };
  await menu('Pick up a parcel from the post office', 'Delete');
  await expect(finish(page, 'Pick up a parcel from the post office')).toHaveCount(0);
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(finish(page, 'Pick up a parcel from the post office')).toBeVisible();
  await menu('Pick up a parcel from the post office', 'Duplicate');
  await expect(finish(page, 'Pick up a parcel from the post office (copy)')).toBeVisible();

  await go(page, 'all');
  await page.getByRole('searchbox').fill('car');
  await expect(finish(page, 'Renew the car registration')).toBeVisible();
  await expect(finish(page, 'Walk for 20 minutes')).toHaveCount(0);
  await page.getByRole('searchbox').fill('no such thing');
  await expect(page.locator('.empty')).toBeVisible();
});

test('steps can be ticked from the list', async ({ page }) => {
  await demo(page);
  await go(page, 'upcoming');
  const row = task(page, 'Review household finances').first();
  await row.getByRole('button', { name: /^0\/3 steps done/ }).click();
  await row.getByRole('checkbox', { name: 'Check subscriptions' }).click();
  await expect(row.getByRole('button', { name: /^1\/3 steps done/ })).toBeVisible();
});

test('a reminder arrives, snoozes, and goes away when dismissed', async ({ page }) => {
  await demo(page);
  await page.getByRole('button', { name: 'Reminders, 1 waiting' }).click();
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(page.getByText('Nothing waiting.')).toBeVisible();
  await page.clock.fastForward('03:11:00');
  await expect(page.getByRole('button', { name: 'Reminders, 1 waiting' })).toBeVisible();
  await expect(page.locator('.bell-panel')).toContainText('Call the plumber about the kitchen tap');
  await page.getByRole('button', { name: 'Snooze Call the plumber about the kitchen tap' }).click();
  await page.getByRole('menuitem', { name: '10 minutes' }).click();
  await expect(page.getByText('Nothing waiting.')).toBeVisible();
  await page.clock.fastForward('11:00');
  await expect(page.getByRole('button', { name: 'Reminders, 1 waiting' })).toBeVisible();
});

/** Hold every save up, as another tab in the middle of a write would, until the result is called. */
async function holdSaves(page: Page): Promise<() => Promise<void>> {
  if (SERVER) {
    let letGo = () => {};
    const held = new Promise<void>((r) => { letGo = r; });
    await page.route('**/api/**', async (route) => { if (route.request().method() !== 'GET') await held; await route.fallback(); });
    return async () => letGo();
  }
  await page.evaluate(() => new Promise<void>((held) => {
    const w = window as unknown as { letGo: boolean };
    const r = indexedDB.open('questkeep');
    r.onsuccess = () => {
      const store = r.result.transaction([...r.result.objectStoreNames], 'readwrite').objectStore('meta');
      const hold = () => { if (!w.letGo) store.count().onsuccess = hold; else r.result.close(); };
      store.count().onsuccess = () => { held(); hold(); };
    };
  }));
  return () => page.evaluate(() => { (window as unknown as { letGo: boolean }).letGo = true; });
}

/** The server says no to the next saves, once `ready` is over. Refused means not saved, and the person hears that it was not. */
async function refuseSaves(page: Page, left: number, ready: () => Promise<unknown> = async () => {}) {
  await page.route('**/api/**', async (route) => {
    if (route.request().method() === 'GET' || left-- <= 0) return route.fallback();
    await ready();
    return route.fulfill({ status: STATUS.invalid, headers: { 'Questkeep-Version': 'test' }, json: { code: 'invalid', message: 'That did not save.' } });
  });
}

test('a new task keeps its text until it is stored, and is added once', async ({ page }) => {
  await own(page);
  const letGo = await holdSaves(page);
  await quick(page).fill('Oil the gate');
  await quick(page).press('Enter');
  await expect(page.locator('.quick')).toHaveAttribute('aria-busy', 'true');
  await quick(page).press('Enter');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Add details' }).click();
  await quick(page).press('Escape');
  await expect(quick(page)).toHaveValue('Oil the gate');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(finish(page, 'Oil the gate')).toHaveCount(0);

  await letGo();
  await expect(quick(page)).toHaveValue('');
  // Empty means stored, so leaving at once loses nothing.
  await page.reload();
  await expect(finish(page, 'Oil the gate')).toHaveCount(1);
});

test('typing goes on through a slow save, and no letter is lost', async ({ page }) => {
  await own(page);
  const letGo = await holdSaves(page);
  await quick(page).fill('Oil the gate');
  await quick(page).press('Enter');
  await page.keyboard.type('Sweep the porch');
  await expect(quick(page)).toHaveValue('Sweep the porch');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Feed');
  await letGo();
  await expect(finish(page, 'Oil the gate')).toHaveCount(1);
  await expect(finish(page, 'Sweep the porch')).toHaveCount(1);
  await expect(quick(page)).toHaveValue('Feed');
});

test('typing over a task that is being saved starts the next one, wherever the cursor is', async ({ page, browserName }) => {
  await own(page);
  const start = async (letGo?: () => Promise<void>) => { await letGo?.(); await expect(quick(page)).toHaveValue(''); const next = await holdSaves(page); await quick(page).fill('Oil the gate'); return next; };
  let letGo = await start();
  await quick(page).evaluate((el: HTMLInputElement) => el.setSelectionRange(3, 3));
  await page.keyboard.press('Enter');
  await page.keyboard.press('Backspace');
  await expect(quick(page)).toHaveValue('Oil the gate');
  await page.keyboard.type('Sweep');
  await expect(quick(page)).toHaveValue('Sweep');
  await letGo();
  await expect(finish(page, 'Oil the gate')).toHaveCount(1);
  await expect(quick(page)).toHaveValue('Sweep');
  await quick(page).fill('');

  letGo = await start();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Order seeds');
  await expect(quick(page)).toHaveValue('Order seeds');
  await letGo();
  await expect(finish(page, 'Oil the gate')).toHaveCount(2);
  await quick(page).fill('');

  letGo = await start();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+c');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ControlOrMeta+v');
  await page.keyboard.type(' again');
  await expect(quick(page)).toHaveValue('Oil the gate again');
  await letGo();
  await expect(finish(page, 'Oil the gate')).toHaveCount(3);
  await quick(page).fill('');

  // Only Chromium lets a test drive an input method.
  if (browserName !== 'chromium') return;
  letGo = await start();
  await page.keyboard.press('Enter');
  const cdp = await page.context().newCDPSession(page);
  for (const text of ['k', 'か', 'かw', 'かわ']) {
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: 229, key: 'Process' });
    await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
  }
  await cdp.send('Input.insertText', { text: '川' });
  await expect(quick(page)).toHaveValue('川');
  await letGo();
  await expect(finish(page, 'Oil the gate')).toHaveCount(4);
  await expect(quick(page)).toHaveValue('川');
});

test('undo takes back everything typed or pasted during a save', async ({ page }) => {
  await own(page);
  for (const how of ['type', 'paste']) {
    await quick(page).fill('Oil the gate');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('ControlOrMeta+c');
    const letGo = await holdSaves(page);
    await page.keyboard.press('Enter');
    if (how === 'type') await page.keyboard.type('Sweep'); else await page.keyboard.press('ControlOrMeta+v');
    await expect(quick(page)).toHaveValue(how === 'type' ? 'Sweep' : 'Oil the gate');
    for (let i = 0; i < 8; i++) await page.keyboard.press('ControlOrMeta+z');
    await expect(quick(page)).toHaveValue('');
    await page.keyboard.type('Feed');
    await expect(quick(page)).toHaveValue('Feed');
    await letGo();
    await expect(finish(page, 'Oil the gate')).toHaveCount(how === 'type' ? 1 : 2);
    await expect(quick(page)).toHaveValue('Feed');
    await quick(page).fill('');
  }
});

test('closing or reloading the page during a save asks first, and only then', async ({ page, browserName }) => {
  await own(page);
  await add(page, 'Oil the gate');
  const asked: string[] = [];
  page.on('dialog', (d) => { asked.push(d.type()); void d.dismiss(); });
  const letGo = await holdSaves(page);
  await finish(page, 'Oil the gate').click();
  await page.evaluate(() => { location.reload(); });
  await expect.poll(() => asked).toEqual(['beforeunload']);
  // A test can close a WebKit page only without the question.
  if (browserName !== 'webkit') {
    await page.close({ runBeforeUnload: true });
    await expect.poll(() => asked).toEqual(['beforeunload', 'beforeunload']);
  }
  const before = asked.length;
  await letGo();
  await toast(page, 'Finished “Oil the gate”');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  await expect(finish(page, 'Oil the gate')).toHaveCount(0);
  expect(asked).toHaveLength(before);
});

test('a second Enter the instant a task is stored does not add it again', async ({ page }) => {
  await own(page);
  if (SERVER) await page.evaluate(() => {
    const real = window.fetch;
    window.fetch = async (at, how) => {
      const r = await real(at, how);
      if (how?.method !== 'GET') for (let i = 0; i < 5; i++) setTimeout(() => document.querySelector<HTMLFormElement>('.quick')?.requestSubmit(), i);
      return r;
    };
  }); else await page.evaluate(() => {
    const real = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...a) {
      const tx = real.apply(this, a);
      if (a[1] === 'readwrite') tx.addEventListener('complete', () => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => document.querySelector<HTMLFormElement>('.quick')?.requestSubmit();
        port2.postMessage(0);
      });
      return tx;
    };
  });
  for (const name of ['Oil the gate', 'Sweep the porch', 'Feed the cat']) await add(page, name);
  for (const name of ['Oil the gate', 'Sweep the porch', 'Feed the cat']) await expect(finish(page, name)).toHaveCount(1);
});

test('tasks that fail after the next one was started are all offered back', async ({ page }) => {
  await own(page);
  if (SERVER) await refuseSaves(page, 2); else await page.evaluate(() => {
    const real = IDBObjectStore.prototype.add;
    let left = 2;
    IDBObjectStore.prototype.add = function (...a) { const r = real.apply(this, a); if (this.name === 'tasks' && left-- > 0) this.transaction.abort(); return r; };
  });
  const letGo = await holdSaves(page);
  await quick(page).fill('Oil the gate');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Sweep the porch');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Feed the cat');
  await letGo();
  await toast(page, '“Oil the gate” was not added.');
  await toast(page, '“Sweep the porch” was not added.');
  await expect(quick(page)).toHaveValue('Feed the cat');
  await page.keyboard.press('Enter');
  await expect(finish(page, 'Feed the cat')).toHaveCount(1);
  // Long after other messages have gone, the text can still be had.
  await page.clock.fastForward(60_000);
  for (const name of ['Oil the gate', 'Sweep the porch']) {
    await page.locator('.toast', { hasText: name }).getByRole('button', { name: 'Open it' }).click();
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue(name);
    await page.getByRole('button', { name: 'Add task' }).click();
    await expect(finish(page, name)).toHaveCount(1);
  }
});

test('a task that fails to save stays in the box, and trying again adds it once', async ({ page }) => {
  await own(page);
  if (SERVER) await refuseSaves(page, 1); else await page.evaluate(() => {
    const real = IDBObjectStore.prototype.add;
    let left = 1;
    // The browser takes the task, then cancels the whole write.
    IDBObjectStore.prototype.add = function (...a) { const r = real.apply(this, a); if (this.name === 'tasks' && left-- > 0) this.transaction.abort(); return r; };
  });
  await quick(page).fill('Oil the gate tomorrow #garden');
  await quick(page).press('Enter');
  await toast(page, /did not save/);
  await expect(quick(page)).toHaveValue('Oil the gate tomorrow #garden');
  await expect(quick(page)).toBeFocused();
  await expect(page.locator('.quick')).toHaveAttribute('aria-busy', 'false');
  await quick(page).press('Enter');
  await expect(quick(page)).toHaveValue('');
  await go(page, 'all');
  await expect(finish(page, 'Oil the gate')).toHaveCount(1);
});

test('a save that fails after leaving the page offers the text back', async ({ page }) => {
  await own(page);
  if (SERVER) await refuseSaves(page, 1, () => page.locator('.quick').waitFor({ state: 'detached' })); else await page.evaluate(() => {
    const real = IDBObjectStore.prototype.add;
    let left = 1;
    IDBObjectStore.prototype.add = function (...a) {
      const r = real.apply(this, a);
      if (this.name === 'tasks' && left-- > 0) { const store = this; const wait = () => { if (document.querySelector('.quick')) store.count().onsuccess = wait; else store.transaction.abort(); }; wait(); }
      return r;
    };
  });
  await quick(page).fill('Oil the gate');
  await quick(page).press('Enter');
  await go(page, 'settings');
  await toast(page, '“Oil the gate” was not added.');
  await page.getByRole('button', { name: 'Open it' }).click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Oil the gate');
  // This form holds the only copy, so closing it asks first.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Keep editing' }).click();
  await page.getByRole('button', { name: 'Add task' }).click();
  await go(page, 'all');
  await expect(finish(page, 'Oil the gate')).toHaveCount(1);
});
