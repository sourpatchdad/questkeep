import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { SERVER } from './one-browser.ts';
import { add, demo, finish, go, noSidewaysScroll, open, own, quick, toast } from './helpers.ts';

const PAGES = ['today', 'upcoming', 'inbox', 'lists', 'all', 'completed', 'shop', 'wardrobe', 'adventure', 'character', 'settings', 'spaces', 'more'];

const GROUPS = [['welcome', 'today', 'upcoming', 'inbox', 'lists'], ['all', 'completed', 'shop', 'wardrobe', 'adventure'], ['character', 'settings', 'spaces', 'more', 'quick add', 'editor']];

for (const scheme of ['light', 'dark'] as const) for (const group of GROUPS) {
  test(`no axe violations, ${scheme}: ${group.join(', ')}`, async ({ page }) => {
    test.skip(SERVER, 'This starts with the demo');
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    const check = async (where: string) => {
      const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
      expect.soft(r.violations.map((v) => `${where}: ${v.id} ${v.nodes.slice(0, 3).map((n) => `${n.target} ${n.any[0]?.message ?? ''}`).join(' | ')}`)).toEqual([]);
    };
    await open(page);
    await page.getByRole('button', { name: 'Look around the demo' }).waitFor();
    if (group.includes('welcome')) await check('welcome');
    await page.getByRole('button', { name: 'Look around the demo' }).click();
    await expect(page.locator('h1', { hasText: 'Today' })).toBeVisible();
    for (const p of group) {
      if (p === 'welcome') continue;
      if (p === 'quick add') { await go(page, 'today'); await quick(page).fill('Pay rent monthly on the 31st'); }
      else if (p === 'editor') await page.getByRole('button', { name: 'Add details' }).click();
      else { await go(page, p); await expect(page.locator('h1')).toBeVisible(); }
      await check(p);
    }
  });
}

test('the core loop works from the keyboard alone', async ({ page }) => {
  await own(page);
  await page.keyboard.press('n');
  await expect(quick(page)).toBeFocused();
  await page.keyboard.type('Water the ferns');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Sweep the porch');
  await page.keyboard.press('Enter');
  await expect(finish(page, 'Water the ferns')).toBeVisible();
  await expect(finish(page, 'Sweep the porch')).toBeVisible();
  const tabTo = async (name: string, on: ReturnType<typeof finish>) => { for (let i = 0; i < 40; i++) { if (await on.evaluate((el) => el === document.activeElement)) return; await page.keyboard.press('Tab'); } throw new Error(`Could not reach ${name}`); };
  await page.keyboard.press('Escape');
  const row = page.getByRole('button', { name: /^Water the ferns/ });
  await page.locator('body').press('Tab');
  await tabTo('the task', row);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(row).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(finish(page, 'Water the ferns')).toBeFocused();
  await page.keyboard.press('Space');
  await toast(page, 'Finished “Water the ferns”');
  await expect(finish(page, 'Sweep the porch')).toBeFocused();
  await page.keyboard.press('/');
  await expect(page.getByRole('searchbox')).toBeFocused();
});

for (const size of ['100%', '200%']) for (const width of [320, 390, 768, 820, 1024, 1180, 1440]) {
  test(`nothing scrolls sideways at ${width}px with long names, text ${size}`, async ({ page }, info) => {
    test.skip((info.project.name === 'phone') !== width < 720, 'covered by the other project');
    await demo(page);
    await add(page, `Rename ${'the-very-long-unbroken-file-name-from-the-scanner'.repeat(3)} and then tell everyone who was waiting for it that it has finally been done`);
    await page.setViewportSize({ width, height: 844 });
    await page.addStyleTag({ content: `html { font-size: ${size} !important; }` });
    for (const p of PAGES) { await go(page, p); await expect(page.locator(`.page-${p} h1`)).toBeAttached(); await noSidewaysScroll(page, `${p} at ${width}px, text ${size}`); }
    await go(page, 'today');
    await expect(page.locator('h1')).toBeAttached();
    await page.screenshot({ path: info.outputPath('today.png') });
  });
}

test('the first task is on screen without scrolling', async ({ page }) => {
  await demo(page);
  await expect(page.locator('.task').first()).toBeInViewport({ ratio: 1 });
});

test('every list has a useful empty state', async ({ page }) => {
  await own(page);
  for (const p of ['today', 'upcoming', 'inbox', 'all', 'completed']) { await go(page, p); await expect(page.locator('.empty-title')).toBeVisible(); }
});
