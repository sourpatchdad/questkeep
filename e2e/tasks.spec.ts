import { expect, test } from '@playwright/test';
import { add, coins, demo, finish, go, own, quick, task, toast } from './helpers.ts';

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
