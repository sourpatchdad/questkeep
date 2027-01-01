import { expect, test } from '@playwright/test';
import { demo, finish, go, own, saved, space, task, toast } from './helpers.ts';
import { SERVER } from './one-browser.ts';

test('switching spaces shows only what belongs there', async ({ page }) => {
  await demo(page);
  await space(page, 'Maple Street');
  await expect(finish(page, 'Buy dish soap and sponges')).toBeVisible();
  await expect(page.getByText('Book a dental cleaning')).toHaveCount(0);

  await space(page, 'Field office');
  await expect(finish(page, 'Follow up with Hartwell Supply')).toBeVisible();
  await expect(page.locator('.coins, .scene-panel, .mini')).toHaveCount(0);
  await finish(page, 'Follow up with Hartwell Supply').click();
  await toast(page, 'Finished “Follow up with Hartwell Supply”.');
  await expect(page.locator('.toast', { hasText: 'coins' })).toHaveCount(0);
});

test('another person never sees personal tasks, coins, or belongings', async ({ page }) => {
  await demo(page);
  for (const p of ['today', 'all', 'upcoming', 'completed']) { await go(page, p); await expect(page.getByText('surprise birthday present')).toHaveCount(0); }
  await go(page, 'settings');
  await page.getByRole('radio', { name: 'Sam' }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  await go(page, 'all');
  await expect(finish(page, 'Buy a surprise birthday present for Robin')).toBeVisible();
  for (const p of ['today', 'all', 'upcoming', 'completed']) { await go(page, p); await expect(page.getByText(/dental cleaning|library books|HVAC/)).toHaveCount(0); }

  await space(page, 'Maple Street');
  await page.getByRole('button', { name: /^Space: / }).click();
  await expect(page.getByRole('menuitemradio', { name: /Field office/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await go(page, 'adventure');
  await expect(page.locator('.plaque')).toContainText('Here now: Robin');
  await expect(page.locator('.plaque')).not.toContainText('Robin, level');
  await go(page, 'all');
  await expect(page.getByRole('checkbox', { name: 'Finish Pay the electric bill' })).toHaveCount(0);
  await expect(page.getByText('Assigned to Robin', { exact: false }).first()).toBeAttached();
});

test('create a space, change its rules, and leave no trace in the personal one', async ({ page }) => {
  await demo(page);
  await go(page, 'spaces');
  await page.getByRole('button', { name: 'New shared space' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Garden club');
  await page.getByRole('radio', { name: 'Other group' }).check();
  await page.getByRole('button', { name: 'Create space' }).click();
  await toast(page, 'Created Garden club.');
  await page.getByRole('button', { name: 'Add a person' }).click();
  await page.getByRole('menuitem', { name: 'Jo' }).click();
  await expect(page.locator('.members')).toContainText('Jo');
  await page.getByLabel('Tasks only').click();
  await expect(page.locator('.coins')).toHaveCount(0);
});

test('turning off repeats shows who will have the task, and saves that', async ({ page }) => {
  await demo(page);
  await space(page, 'Maple Street');
  await go(page, 'all');
  const open = async () => { await page.getByRole('button', { name: /^Pay the electric bill/ }).click(); await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Pay the electric bill'); };
  const who = page.getByRole('dialog').getByLabel('Assigned to');
  await page.getByRole('button', { name: 'Actions for Pay the electric bill' }).click();
  await page.getByRole('menuitem', { name: 'Hand back' }).click();
  await expect(task(page, 'Pay the electric bill').locator('.person')).toHaveCount(0);
  await open();
  await page.getByRole('radio', { name: 'Every date' }).check();
  await expect(who).toHaveValue('robin');
  await page.getByRole('radio', { name: 'Never' }).check();
  await expect(who).toHaveValue('');
  await page.getByRole('radio', { name: 'After I finish it' }).check();
  await expect(who).toHaveValue('robin');
  await who.selectOption('robin');
  await page.getByRole('radio', { name: 'Never' }).check();
  await expect(who).toHaveValue('robin');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await toast(page, 'Saved.');
  await expect(task(page, 'Pay the electric bill').locator('.person')).toHaveAttribute('title', 'Assigned to Robin');
});

test('turning off repeats over a claim made meanwhile shows it and keeps it', async ({ page, context }) => {
  await demo(page);
  await space(page, 'Maple Street');
  await go(page, 'all');
  const actions = page.getByRole('button', { name: 'Actions for Pay the electric bill' });
  await actions.click();
  await page.getByRole('menuitem', { name: 'Hand back' }).click();
  await expect(task(page, 'Pay the electric bill').locator('.person')).toHaveCount(0);
  await page.getByRole('button', { name: /^Pay the electric bill/ }).click();
  const who = page.getByRole('dialog').getByLabel('Assigned to');
  await page.getByRole('radio', { name: 'Never' }).check();
  await expect(who).toHaveValue('');

  const other = await context.newPage();
  await other.goto('/#/all');
  await other.getByRole('button', { name: 'Actions for Pay the electric bill' }).click();
  await other.getByRole('menuitem', { name: 'Take this on' }).click();
  await expect(task(other, 'Pay the electric bill').locator('.person')).toHaveCount(1);
  await other.close();

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('This task changed since you opened it: who it is assigned to.')).toBeVisible();
  await expect(who).toHaveValue('robin');
  await page.getByRole('button', { name: 'Save mine instead' }).click();
  await toast(page, 'Saved.');
  await expect(task(page, 'Pay the electric bill').locator('.person')).toHaveAttribute('title', 'Assigned to Robin');
});

test('a person picked for one date is not taken for a choice about every date', async ({ page, context }) => {
  await demo(page);
  await space(page, 'Maple Street');
  await go(page, 'all');
  await page.getByRole('button', { name: /^Pay the electric bill/ }).click();
  const form = page.getByRole('dialog'), who = form.getByLabel('Assigned to');
  await form.getByRole('radio', { name: /^Only / }).check();
  await who.selectOption('');
  await form.getByRole('radio', { name: 'Every date' }).check();
  await expect(who).toHaveValue('robin');
  await form.getByLabel('Notes').fill('Account 7');

  const other = await context.newPage();
  await other.goto('/#/all');
  await other.getByRole('button', { name: /^Pay the electric bill/ }).click();
  await other.getByRole('dialog').getByLabel('Assigned to').selectOption('');
  await other.getByRole('button', { name: 'Save', exact: true }).click();
  await toast(other, 'Saved.');
  await other.close();

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('This task changed since you opened it: who it is assigned to.')).toBeVisible();
  await expect(who).toHaveValue('');
});

test('back up, start over, restore, and reset the demo', async ({ page }) => {
  await demo(page);
  await go(page, 'settings/data');
  const text = await saved(page, () => page.getByRole('button', { name: 'Download backup' }).click());
  await page.getByRole('button', { name: 'Start your own' }).click();
  await page.getByRole('button', { name: 'Erase and start' }).click();
  await expect(page.getByRole('heading', { name: 'Create your character' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  await expect(page.getByText('Book a dental cleaning')).toHaveCount(0);
  await go(page, 'settings/data');
  await page.getByLabel('Backup file').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await page.getByRole('button', { name: 'Replace my data' }).click();
  await toast(page, 'Backup restored.');
  await go(page, 'today');
  await finish(page, 'Book a dental cleaning').click();
  await go(page, 'settings/data');
  await page.getByRole('button', { name: 'Reset the demo' }).click();
  await page.getByRole('button', { name: 'Replace with the demo' }).click();
  await expect(finish(page, 'Book a dental cleaning')).toBeVisible();
});

test('a bad backup file is refused and nothing changes', async ({ page }) => {
  test.skip(SERVER, 'Backup files belong to the browser build so far');
  await own(page);
  await go(page, 'settings/data');
  await page.getByLabel('Backup file').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"not":"a backup"}') });
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  await page.keyboard.press('Escape');
  await go(page, 'today');
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
});
