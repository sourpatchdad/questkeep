import { expect, test } from '@playwright/test';
import { add, coins, finish, go, own, task, toast } from './helpers.ts';

test('a page that stays open turns to the new year at midnight', async ({ page }) => {
  const problems = await own(page, '2027-12-31T23:50:00-06:00'), main = page.getByRole('main');
  await expect(main).toContainText('Friday, December 31');
  for (const t of ['Walk every day', 'Sweep the step today', 'Call Sam tomorrow']) await add(page, t);
  await finish(page, 'Walk').click();
  await toast(page, 'Next: Sat, Jan 1, 2028.');
  await expect(task(page, 'Call Sam')).toHaveCount(0);
  // The next date is tomorrow's. Until the page shows that, a press would finish the same date again, and nothing would happen.
  await expect(finish(page, 'Walk')).toHaveCount(0);

  await page.clock.fastForward('11:00');
  await expect(main).toContainText('Saturday, January 1');
  await expect(task(page, 'Walk')).toBeVisible();
  await expect(task(page, 'Call Sam')).toBeVisible();
  await expect(task(page, 'Sweep the step')).toContainText('Due yesterday');
  await finish(page, 'Walk').click();
  await toast(page, 'Next: Sun, Jan 2.');
  await coins(page, 20);

  await go(page, 'completed');
  await expect(page.getByRole('heading', { name: 'Yesterday' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
  await page.clock.fastForward('24:00:00');
  await expect(page.getByRole('heading', { name: 'Friday, December 31, 2027' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Friday, December 31, 2027' })).toBeVisible();
  await coins(page, 20);
  expect(problems).toEqual([]);
});
