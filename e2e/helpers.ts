import { expect, test, type Page, type Locator } from '@playwright/test';
import { SERVER } from './one-browser.ts';

/** Tuesday, January 12, 2027, mid-morning in Chicago. */
export const NOW = '2027-01-12T10:20:00-06:00';

export async function open(page: Page, time = NOW): Promise<string[]> {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  await page.clock.install({ time: new Date(time) });
  if (SERVER) await tellTime(page);
  await page.goto('/');
  return problems;
}

/** The server for these tests goes by the clock of whichever page asks. `asked` counts the questions that have no whole answer yet. */
export const tellTime = (page: Page) => page.context().addInitScript(() => {
  const real = window.fetch, here = window as Window & { asked?: number };
  here.asked = 0;
  window.fetch = async (at, how = {}) => {
    here.asked!++;
    const over = () => { here.asked!--; };
    try {
      const r = await real(at, { ...how, headers: { ...(how.headers as Record<string, string>), 'X-Test-Now': String(Date.now()) } });
      void r.clone().text().then(over, over);
      return r;
    } catch (e) { over(); throw e; }
  };
});

/** Tests that need the demo's people and history belong to the browser build. */
export async function demo(page: Page): Promise<string[]> {
  test.skip(SERVER, 'The demo lives in the browser build');
  const problems = await open(page);
  await page.getByRole('button', { name: 'Look around the demo' }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  return problems;
}

/** Someone new, about to make a character. */
export async function arrive(page: Page, time = NOW): Promise<string[]> {
  if (SERVER) await page.request.post('/test/start');
  const problems = await open(page, time);
  if (SERVER) await go(page, 'welcome'); else await page.getByRole('button', { name: 'Create my character' }).click();
  return problems;
}

export async function own(page: Page, time = NOW): Promise<string[]> {
  const problems = await arrive(page, time);
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  return problems;
}

/** What the page saves to the downloads folder when `click` runs. */
export async function saved(page: Page, click: () => Promise<void>): Promise<string> {
  const [file] = await Promise.all([page.waitForEvent('download'), click()]);
  let text = '';
  for await (const part of await file.createReadStream()) text += part;
  return text;
}

export const go = async (page: Page, path: string) => { await page.evaluate((h) => { location.hash = h; }, `#/${path}`); };
export const quick = (page: Page) => page.getByRole('textbox', { name: /^Add a task/ });
export const add = async (page: Page, text: string) => { await quick(page).fill(text); await quick(page).press('Enter'); await expect(quick(page)).toHaveValue(''); };
export const finish = (page: Page, title: string) => page.getByRole('checkbox', { name: `Finish ${title}`, exact: true });
export const task = (page: Page, title: string) => page.getByRole('listitem').filter({ has: page.locator('.task-title', { hasText: title }) });
export const coins = async (page: Page, n: number) => expect(page.locator('.coins').first()).toContainText(new RegExp(`^${n.toLocaleString('en-US')} `));
/** Pick one of a few choices by its label, as a person would. This waits until a form that slides in has stopped, which a forced press does not. */
export async function pick(within: Page | Locator, name: string): Promise<void> {
  const page = 'page' in within ? within.page() : within;
  await within.locator('label', { has: page.getByRole('radio', { name, exact: true }) }).click();
  await expect(within.getByRole('radio', { name, exact: true })).toBeChecked();
}
export const toast = (page: Page, text: string | RegExp) => expect(page.locator('.toast', { hasText: text }).last()).toBeVisible();

export async function space(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: /^Space: / }).click();
  await page.getByRole('menuitemradio', { name }).or(page.getByRole('menuitem', { name })).first().click();
  await expect(page.getByRole('button', { name: `Space: ${name}. Switch space` })).toBeVisible();
}

export async function noSidewaysScroll(page: Page, where: string): Promise<void> {
  const wide = await page.evaluate(() => {
    const edge = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth <= edge) return [];
    return ['page', ...[...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > edge + 1).slice(0, 6).map((e) => `${e.tagName}.${e.className} ${Math.round(e.getBoundingClientRect().right)}`)];
  });
  expect(wide, `${where} scrolls sideways`).toEqual([]);
}
