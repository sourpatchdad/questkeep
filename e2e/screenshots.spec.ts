import { expect, test, type Page } from '@playwright/test';
import { demo, finish, go, open, quick } from './helpers.ts';

const SHOTS: Record<string, (page: Page) => Promise<unknown>> = {
  today: demo,
  'today-finished': async (page) => { await demo(page); await finish(page, 'Book a dental cleaning').check(); await expect(page.locator('.toast')).toBeVisible(); },
  'character-creation': async (page) => {
    await open(page);
    await page.getByRole('button', { name: 'Create my character' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Wren');
    await page.getByRole('radio', { name: 'Umber' }).check();
    await page.getByRole('radio', { name: 'Hair', exact: true }).check();
    await page.getByRole('radio', { name: 'Shoulder locs' }).check();
  },
  'recurrence-editor': async (page) => {
    await demo(page);
    await quick(page).fill('Review household finances every third Tuesday, quarterly');
    await page.getByRole('button', { name: 'Add details' }).click();
    await page.getByRole('list', { name: 'Next dates' }).scrollIntoViewIfNeeded();
  },
  shop: async (page) => { await demo(page); await go(page, 'shop'); await page.getByRole('button', { name: /^Crooked star hat/ }).click(); await expect(page.locator('.shop-detail h2')).toBeVisible(); await page.evaluate(() => scrollTo(0, 0)); },
  wardrobe: async (page) => { await demo(page); await go(page, 'wardrobe'); await page.getByRole('button', { name: 'Pompom knit cap' }).click(); },
  adventure: async (page) => { await demo(page); await go(page, 'adventure'); await expect(page.locator('.plaque')).toBeVisible(); },
  'today-dark': async (page) => { await page.emulateMedia({ colorScheme: 'dark' }); await demo(page); },
  'shared-space': async (page) => { await demo(page); await page.getByRole('button', { name: /^Space: / }).click(); await page.getByRole('menuitemradio', { name: /Maple Street/ }).click(); await expect(finish(page, 'Buy dish soap and sponges')).toBeVisible(); },
};

for (const [name, arrange] of Object.entries(SHOTS)) test(name, async ({ page }, info) => {
  await arrange(page);
  await page.mouse.move(0, 0);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `docs/screenshots/${name}-${info.project.name}.png` });
});
