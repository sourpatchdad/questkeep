import { expect, test } from '@playwright/test';
import { add, coins, demo, finish, go, noSidewaysScroll, NOW, own, quick, space, task, toast } from './helpers.ts';
import { SERVER } from './one-browser.ts';

test('an out-of-date form is caught, keeps its text, and can be saved on purpose', async ({ page, context }) => {
  await own(page);
  await add(page, 'Paint the fence');
  const other = await context.newPage();
  await other.clock.install({ time: new Date(NOW) });
  await other.goto('/');
  for (const p of [page, other]) await p.getByRole('button', { name: /^Paint the fence/ }).click();
  await other.getByLabel('Name', { exact: true }).fill('Paint the back fence');
  await other.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(task(other, 'Paint the back fence')).toBeVisible();
  await page.getByLabel('Notes').fill('Two coats');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('This task changed since you opened it: name.');
  await expect(page.getByLabel('Notes')).toHaveValue('Two coats');
  await page.getByRole('button', { name: 'Save mine instead' }).click();
  await toast(page, 'Saved.');
  await expect(task(page, 'Paint the fence')).toBeVisible();
});

test('a one-date change is refused once that date is finished', async ({ page, context }) => {
  await demo(page);
  await page.getByRole('button', { name: /^Walk for 20 minutes/ }).click();
  await page.getByRole('radio', { name: /^Only / }).check();
  await page.getByLabel('Name', { exact: true }).fill('Walk with Lee');
  const other = await context.newPage();
  await other.clock.install({ time: new Date(NOW) });
  await other.goto('/');
  await finish(other, 'Walk for 20 minutes').click();
  await toast(other, 'Next:');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('This date was finished or replaced');
  await expect(page.getByRole('button', { name: 'Save mine instead' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Discard mine' }).click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Walk for 20 minutes');
});

test('a new schedule leaves finished dates alone', async ({ page }) => {
  await own(page);
  await add(page, 'Stretch every day');
  await finish(page, 'Stretch').click();
  await toast(page, 'Next:');
  await expect(finish(page, 'Stretch')).toHaveCount(0);
  await go(page, 'upcoming');
  await page.getByRole('button', { name: /^Stretch/ }).first().click();
  await page.getByLabel('How many').fill('2');
  await expect(page.getByText('This starts a new schedule.')).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await toast(page, 'Saved.');
  await go(page, 'completed');
  // Until then this is still Upcoming, which lists the task on every date.
  await expect(page.getByRole('heading', { name: 'Completed', level: 1 })).toBeVisible();
  await expect(task(page, 'Stretch')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Reopen Stretch' })).toHaveCount(0);
  await expect(task(page, 'Stretch')).toContainText('From an earlier schedule.');
  await coins(page, 10);
});

test('finishing is saved at once, even if the page closes during the animation', async ({ page }) => {
  await own(page);
  await add(page, 'Lock up');
  await finish(page, 'Lock up').evaluate((el: HTMLInputElement) => { el.click(); setTimeout(() => location.reload(), 150); });
  await coins(page, 10);
  await expect(finish(page, 'Lock up')).toHaveCount(0);
});

test('closing the new-task form asks first, and the typed line survives', async ({ page }) => {
  await own(page);
  await quick(page).fill('Order seeds tomorrow');
  await page.getByRole('button', { name: 'Add details' }).click();
  await page.getByLabel('Notes').fill('Tomatoes');
  await page.keyboard.press('Escape');
  await expect(page.getByText('Discard this task?')).toBeVisible();
  await page.getByRole('button', { name: 'Keep editing' }).click();
  await expect(page.getByLabel('Notes')).toHaveValue('Tomatoes');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(quick(page)).toHaveValue('Order seeds tomorrow');
});

test('a phrase quick add cannot use stays in the name, with the reason', async ({ page }) => {
  await own(page);
  await quick(page).fill('Call Ana 13pm');
  await expect(page.locator('.quick-problem')).toContainText('“13pm” stays in the name.');
  await quick(page).press('Enter');
  await expect(finish(page, 'Call Ana 13pm')).toBeVisible();
});

test('a reminder can be set any time before', async ({ page }) => {
  await own(page);
  await quick(page).fill('Board the train tomorrow 9am');
  await page.getByRole('button', { name: 'Add details' }).click();
  await page.getByRole('combobox', { name: /^Reminder/ }).selectOption('Another time before');
  await page.getByLabel('How long before').fill('3');
  await page.getByRole('button', { name: 'Add task' }).click();
  await page.clock.fastForward('19:41:00');
  await expect(page.getByRole('button', { name: 'Reminders, 1 waiting' })).toBeVisible();
});

test('tasks-only applies to every way in', async ({ page }) => {
  await demo(page);
  await space(page, 'Field office');
  for (const p of ['shop', 'wardrobe', 'adventure', 'character']) {
    await go(page, p);
    await expect(page.getByRole('heading', { name: 'Field office shows tasks only' })).toBeVisible();
    await expect(page.locator('.world, .coins, .shelf')).toHaveCount(0);
  }
  await go(page, 'more');
  await expect(page.getByRole('main').getByRole('link', { name: /Wardrobe|Shop|Appearance/ })).toHaveCount(0);
  await go(page, 'shop');
  await page.getByRole('button', { name: 'Switch to Personal' }).click();
  await expect(page.getByRole('heading', { name: 'Shop' })).toBeVisible();
});

test('someone else\'s task can be read but not finished or changed', async ({ page }) => {
  await demo(page);
  await go(page, 'settings');
  await page.getByRole('radio', { name: 'Sam' }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  await space(page, 'Maple Street');
  await go(page, 'all');
  const row = task(page, 'Pay the electric bill');
  await expect(row.locator('.check-locked')).toBeVisible();
  await row.getByRole('button', { name: /^Actions for/ }).click();
  await expect(page.getByRole('menuitem', { name: /Skip|Move|Take|Archive|Delete|Edit/ })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'View details' }).click();
  const form = page.getByRole('dialog');
  await expect(form).toContainText('Only its assignee, the person who added it, or an admin can change this task.');
  await expect(form.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await expect(form.getByRole('button', { name: 'Delete' })).toHaveCount(0);
});

test('a deleted task can be found and restored', async ({ page }) => {
  await own(page);
  await add(page, 'Old plan');
  await page.getByRole('button', { name: 'Actions for Old plan' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await go(page, 'all');
  await page.getByLabel('Status').selectOption('Deleted');
  await page.getByRole('button', { name: 'Actions for Old plan' }).click();
  await page.getByRole('menuitem', { name: 'Restore' }).click();
  await toast(page, 'Restored “Old plan”.');
  await go(page, 'today');
  // Without this the address can change twice before the page does, and All tasks stays open on Deleted.
  await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  await go(page, 'all');
  await expect(finish(page, 'Old plan')).toBeVisible();
});

test('forty tasks with long names stay readable and sortable', async ({ page }) => {
  // Forty saves, one after the other.
  test.slow(SERVER);
  await own(page);
  await go(page, 'inbox');
  // Added out of order, so only sorting can put them right.
  for (let n = 0; n < 40; n++) { const i = (n * 7) % 40 + 1;  await quick(page).fill(`${i}. Ask the property manager about ${i % 3 ? 'the gate' : 'replacing every one of the window screens on the north side before the weather turns'}`); await quick(page).press('Enter'); await expect(quick(page)).toHaveValue(''); }
  await go(page, 'all');
  await expect(page.locator('.task')).toHaveCount(40);
  await page.getByLabel('Sort by').selectOption('Name');
  await expect.poll(async () => (await page.locator('.task-title').allTextContents()).map((t) => parseInt(t.replace(/^\D+/, ''), 10))).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
  await noSidewaysScroll(page, 'All tasks with forty rows');
});

test('the preview tucks away while browsing and returns to try something on', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'the preview sits beside the shelf on a desktop');
  await demo(page);
  await go(page, 'shop');
  const stage = page.locator('.shop-stage'), bottom = async () => stage.evaluate((el) => Math.round(el.getBoundingClientRect().bottom));
  // Each page starts at its top. The title changes in the same step, so a scroll after that stays.
  await expect(page).toHaveTitle(/^Shop/);
  await page.evaluate(() => window.scrollTo(0, 1500));
  await expect.poll(bottom).toBeLessThanOrEqual(0);
  const item = page.locator('.item').filter({ visible: true }).nth(18);
  await item.click();
  await expect.poll(() => stage.evaluate((el) => Math.round(el.getBoundingClientRect().top))).toBe(0);
  expect(await item.evaluate((el) => el.getBoundingClientRect().top - document.querySelector('.shop-stage')!.getBoundingClientRect().bottom)).toBeGreaterThanOrEqual(0);
  await page.evaluate(() => window.scrollBy(0, 200));
  await expect.poll(() => stage.evaluate((el) => Math.round(el.getBoundingClientRect().top))).toBe(-186);
  await expect(page.locator('.shop-detail h2')).toBeInViewport();
});

test('the preview never covers the choices when making a character', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'the preview sits beside the choices on a desktop');
  await demo(page);
  await go(page, 'character');
  for (const name of ['Hair', 'Clothes']) {
    await page.getByRole('radio', { name, exact: true }).check();
    const tiles = page.locator('.tiles input');
    for (let i = 0; i < await tiles.count(); i += 3) {
      await tiles.nth(i).focus();
      const gap = await tiles.nth(i).evaluate((el) => { const r = el.getBoundingClientRect(); return Math.min(r.top - document.querySelector('.maker-ground')!.getBoundingClientRect().bottom, document.querySelector('.maker-foot')!.getBoundingClientRect().top - r.bottom); });
      expect(gap, `${name} choice ${i}`).toBeGreaterThanOrEqual(0);
    }
  }
});

test('the character keeps a small place when the scene is hidden', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'phones always use the small one');
  await demo(page);
  await expect(page.locator('.mini')).toBeHidden();
  await page.getByRole('button', { name: 'Hide character panel' }).click();
  await expect(page.locator('.mini')).toBeVisible();
  await page.reload();
  await expect(page.locator('.mini')).toBeVisible();
  await expect(page.locator('.scene-panel')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show character panel' }).click();
  await page.setViewportSize({ width: 1100, height: 720 });
  await expect(page.locator('.mini')).toBeVisible();
});

test('an archived task can be opened to read, and is changed only after it is restored', async ({ page }) => {
  await own(page);
  await quick(page).fill('Old boiler');
  await page.getByRole('button', { name: 'Add details' }).click();
  await page.getByLabel('Notes').fill('Serial 4471');
  await page.getByRole('button', { name: 'Add task' }).click();
  await page.getByRole('button', { name: 'Actions for Old boiler' }).click();
  await page.getByRole('menuitem', { name: 'Archive' }).click();
  await go(page, 'all');
  await page.getByLabel('Status').selectOption('Archived');
  await page.getByRole('button', { name: /^Old boiler/ }).click();
  await expect(page.getByLabel('Notes')).toHaveValue('Serial 4471');
  await expect(page.getByRole('dialog')).toContainText('Restore this task to change it.');
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
});

test('a number out of range is corrected on screen before it is saved', async ({ page }) => {
  await own(page);
  await quick(page).fill('Board the train tomorrow 9am');
  await page.getByRole('button', { name: 'Add details' }).click();
  await page.getByRole('combobox', { name: /^Reminder/ }).selectOption('Another time before');
  await page.getByLabel('Unit of time before').selectOption('days');
  await page.getByLabel('How long before').fill('400');
  await page.getByLabel('How long before').press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByLabel('How long before')).toHaveValue('60');
  await page.getByLabel('How long before').press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('looking as someone else clears the last person\'s Undo', async ({ page }) => {
  await demo(page);
  await finish(page, 'Walk for 20 minutes').click();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
  await go(page, 'settings');
  await page.getByRole('radio', { name: 'Sam' }).click();
  await toast(page, 'You are looking as Sam.');
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
});

test('the form says what will not be saved or cannot be undone', async ({ page }) => {
  await own(page);
  await add(page, 'Stretch every day');
  await finish(page, 'Stretch').click();
  await toast(page, 'Next:');
  await expect(finish(page, 'Stretch')).toHaveCount(0);
  await go(page, 'upcoming');
  await page.getByRole('button', { name: /^Stretch/ }).first().click();
  await page.getByLabel('Notes').fill('Hips first');
  await page.getByRole('radio', { name: /^Only / }).check();
  await expect(page.getByText('You also changed every date.')).toBeVisible();
  await page.getByRole('radio', { name: 'Every date' }).check();
  await page.getByRole('radio', { name: 'Never' }).check();
  await expect(page.getByText('This stops the series.')).toBeVisible();
  await expect(page.locator('.editor-pair input[type=date]')).toHaveValue('2027-01-13');
  // Escape asks once and then waits for an answer.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Keep editing' })).toBeVisible();
});

test('the scene keeps moving on a real clock', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'phones show the scene on its own page');
  test.skip(SERVER, 'This opens on the first page of the browser build');
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  // The browser may stamp the first frame before the moment it was asked for.
  await page.addInitScript(() => { const real = requestAnimationFrame; let first = true; window.requestAnimationFrame = (f) => real((t) => { if (first) { first = false; t -= 50; } f(t); }); });
  await page.goto('/');
  const look = () => page.locator('.world canvas').first().evaluate((c: HTMLCanvasElement) => c.toDataURL());
  await expect(page.locator('.world canvas').first()).toBeVisible();
  const before = await look();
  await expect.poll(look).not.toBe(before);
  expect(problems).toEqual([]);
});
