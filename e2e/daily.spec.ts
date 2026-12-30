import { expect, test } from '@playwright/test';
import { add, coins, demo, finish, go, noSidewaysScroll, NOW, own, quick, space, task, toast } from './helpers.ts';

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
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('This task changed since you opened it.');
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
  await finish(other, 'Walk for 20 minutes').check();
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
  await finish(page, 'Stretch').check();
  await toast(page, 'Next:');
  await go(page, 'upcoming');
  await page.getByRole('button', { name: /^Stretch/ }).first().click();
  await page.getByLabel('How many').fill('2');
  await expect(page.getByText('This starts a new schedule.')).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await toast(page, 'Saved.');
  await go(page, 'completed');
  await expect(task(page, 'Stretch')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Reopen Stretch' })).toHaveCount(0);
  await expect(task(page, 'Stretch')).toContainText('From an earlier schedule.');
  await coins(page, 10);
});

test('finishing is saved at once, even if the page closes during the animation', async ({ page }) => {
  await own(page);
  await add(page, 'Lock up');
  await finish(page, 'Lock up').evaluate((el: HTMLInputElement) => { el.click(); setTimeout(() => location.reload(), 60); });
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
  const row = page.getByRole('listitem').filter({ has: page.locator('.check-locked') }).first();
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: /^Actions for/ }).click();
  await expect(page.getByRole('menuitem', { name: 'View details' }).or(page.getByRole('menuitem', { name: 'Edit' }))).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Skip this date' })).toHaveCount(0);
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
  await go(page, 'all');
  await expect(finish(page, 'Old plan')).toBeVisible();
});

test('forty tasks with long names stay readable and sortable', async ({ page }) => {
  await own(page);
  await go(page, 'inbox');
  for (let i = 1; i <= 40; i++) { await quick(page).fill(`${i}. Ask the property manager about ${i % 3 ? 'the gate' : 'replacing every one of the window screens on the north side before the weather turns'}`); await quick(page).press('Enter'); await expect(quick(page)).toHaveValue(''); }
  await go(page, 'all');
  await expect(page.locator('.task')).toHaveCount(40);
  await page.getByLabel('Sort by').selectOption('Name');
  await expect(page.locator('.task-title').first()).toHaveText(/^1\. /);
  await expect(page.locator('.task-title').nth(1)).toHaveText(/^2\. /);
  await noSidewaysScroll(page, 'All tasks with forty rows');
});

test('the preview tucks away while browsing and returns to try something on', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'the preview sits beside the shelf on a desktop');
  await demo(page);
  await go(page, 'shop');
  const stage = page.locator('.shop-stage'), bottom = async () => stage.evaluate((el) => Math.round(el.getBoundingClientRect().bottom));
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
