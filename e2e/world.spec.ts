import { expect, test } from '@playwright/test';
import { add, coins, demo, finish, go, open, own, toast } from './helpers.ts';

test('create a character, keep it after a refresh, and change it later', async ({ page }) => {
  const problems = await open(page);
  await page.getByRole('button', { name: 'Create my character' }).click();
  await page.getByRole('button', { name: 'Save and start' }).click();
  await expect(page.getByRole('alert')).toHaveText('Give your character a name.');
  await page.getByLabel('Name', { exact: true }).fill('Wren');
  await page.getByLabel('Pronouns (optional)').fill('ze/hir');
  await page.getByRole('radio', { name: 'Umber' }).check();
  await page.getByRole('radio', { name: 'Hair', exact: true }).check();
  await page.getByRole('radio', { name: 'Shoulder locs' }).check();
  await expect(page.getByRole('img', { name: 'Preview: Umber skin, shoulder locs hair' })).toBeVisible();
  await page.getByRole('radio', { name: 'Clothes' }).check();
  await page.getByRole('button', { name: 'Harvest' }).click();
  await page.getByRole('button', { name: 'Save and start' }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  await page.reload();
  await go(page, 'character');
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Wren');
  await expect(page.getByLabel('Pronouns (optional)')).toHaveValue('ze/hir');
  await expect(page.getByRole('radio', { name: 'Umber' })).toBeChecked();
  await page.getByRole('radio', { name: 'Broad' }).check();
  await page.getByRole('button', { name: 'Save character' }).click();
  await toast(page, 'Character saved.');
  await expect(page.getByRole('heading', { name: 'Wardrobe' })).toBeVisible();
  expect(problems).toEqual([]);
});

test('try on, buy, and equip an item, then see it with the tasks and in Adventure', async ({ page }, info) => {
  await demo(page);
  await go(page, 'shop');
  await page.getByRole('button', { name: 'Clothing' }).click();
  await page.getByRole('button', { name: /^Longroad leathers/ }).click();
  await expect(page.getByRole('img', { name: 'Robin trying the Longroad leathers' })).toBeVisible();
  await coins(page, 295);
  await page.getByRole('button', { name: /Buy and wear/ }).click();
  await toast(page, 'The Longroad leathers is yours and equipped.');
  await coins(page, 175);
  await expect(page.getByRole('button', { name: /^Longroad leathers/ })).toContainText('Equipped');

  await go(page, 'adventure');
  await expect(page.locator('.world')).toHaveAttribute('aria-label', /Longroad leathers/);
  await go(page, 'today');
  if (info.project.name === 'desktop') await expect(page.locator('.scene-panel .world')).toHaveAttribute('aria-label', /Longroad leathers/);
  else await expect(page.locator('.mini')).toBeVisible();
  await page.reload();
  await coins(page, 175);
  await go(page, 'wardrobe');
  await expect(page.getByRole('button', { name: 'Longroad leathers' })).toHaveAttribute('aria-pressed', 'true');
});

test('not enough coins and locked items say so and offer no buy button', async ({ page }) => {
  await own(page);
  await go(page, 'shop');
  await page.getByRole('button', { name: /^Acorn cap/ }).click();
  await expect(page.locator('.shop-detail')).toContainText('You need 50 more.');
  await expect(page.getByRole('button', { name: /Buy/ })).toHaveCount(0);
  await page.locator('.item', { hasText: 'Level' }).first().click();
  await expect(page.locator('.shop-detail')).toContainText('You are level 1.');
  await expect(page.getByRole('button', { name: /Buy/ })).toHaveCount(0);
});

test('undo after spending the coins goes below zero and recovers', async ({ page }) => {
  await own(page);
  for (const t of ['One', 'Two', 'Three', 'Four']) { await add(page, t); await finish(page, t).click(); await toast(page, `Finished “${t}”`); }
  await coins(page, 40);
  await go(page, 'shop');
  await page.getByRole('button', { name: /^Haymaker straw hat/ }).click();
  await page.getByRole('button', { name: /Buy and wear/ }).click();
  await coins(page, 0);
  await go(page, 'today');
  await page.locator('summary', { hasText: 'Finished today' }).click();
  await page.getByRole('checkbox', { name: 'Reopen Four' }).click();
  await coins(page, -10);
  await finish(page, 'Four').click();
  await coins(page, 0);
});

test('save a look, switch looks, name a pet, and place a garden piece', async ({ page }) => {
  await demo(page);
  await go(page, 'wardrobe');
  await page.getByRole('button', { name: 'Pompom knit cap' }).click();
  await page.getByRole('button', { name: 'Save this look' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Frost');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Starter clothes' }).click();
  await expect(page.getByRole('button', { name: 'Pompom knit cap' })).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Frost', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pompom knit cap' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Rename Biscuit' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Waffle');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await go(page, 'adventure');
  await expect(page.locator('.plaque')).toContainText('with Waffle');
  await page.getByRole('button', { name: 'Arrange the garden' }).click();
  const bench = page.getByRole('checkbox', { name: /bench/i }).or(page.getByRole('switch', { name: /bench/i })).first();
  await bench.click();
  await expect(bench).not.toBeChecked();
});

test('walk around Adventure', async ({ page }) => {
  await demo(page);
  await go(page, 'adventure');
  const world = page.locator('.world');
  await world.focus();
  const before = await world.screenshot();
  await page.keyboard.down('ArrowDown');
  await page.waitForTimeout(700);
  await page.keyboard.up('ArrowDown');
  expect(Buffer.compare(before, await world.screenshot())).not.toBe(0);
});

test('reduced motion holds the scene still', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await demo(page);
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'still');
  await go(page, 'adventure');
  const world = page.locator('.world');
  await page.waitForTimeout(300);
  const before = await world.screenshot();
  await page.waitForTimeout(900);
  expect(Buffer.compare(before, await world.screenshot())).toBe(0);
});

test('turning the character off leaves a plain task manager', async ({ page }) => {
  await demo(page);
  await go(page, 'settings');
  await page.getByLabel('Character and rewards').click();
  await expect(page.locator('.coins')).toHaveCount(0);
  await go(page, 'today');
  await expect(page.getByRole('link', { name: 'Shop' })).toHaveCount(0);
  await expect(page.locator('.world, .mini')).toHaveCount(0);
  await finish(page, 'Book a dental cleaning').click();
  await toast(page, 'Finished “Book a dental cleaning”.');
  await expect(page.locator('.toast', { hasText: 'coins' })).toHaveCount(0);
});
