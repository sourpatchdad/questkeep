import { spawn, type ChildProcess } from 'node:child_process';
import { env } from 'node:process';
import { expect, type Locator, type Page, type Request } from '@playwright/test';
import { toast } from '../helpers.ts';

type Way = 'lost' | 'unheard' | 'proxy' | 'open';

/**
 * A connection that fails on request. `lost` never reaches the server.
 * `unheard` reaches it, and the answer is lost. `proxy` reaches it, and a page
 * from something in between comes back in its place.
 */
export async function connection(page: Page) {
  let writes: Way = 'open', reads: Way = 'open';
  const sent: Request[] = [];
  await page.route('**/api/**', async (route) => {
    const read = route.request().method() === 'GET', way = read ? reads : writes;
    if (!read) sent.push(route.request());
    if (way === 'open') return route.fallback();
    if (way !== 'lost') await route.fetch();
    return way === 'proxy' ? route.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad gateway</h1>' }) : route.abort();
  });
  return {
    /** Every save sent so far, whether or not it arrived. */
    sent, keys: () => sent.map((r) => r.headers()['idempotency-key']),
    /** Only saves are in trouble, so the page still knows the server is there. */
    writes(way: Way) { writes = way; },
    all(way: Way) { writes = way; reads = way; },
  };
}

/** What the server holds, asked past the page and past its broken connection. */
export async function held(page: Page): Promise<{ titles: string[]; coins: number }> {
  const s = await (await page.request.get('/api/state')).json() as { space: { tasks: { title: string }[] }; belongings: { wallet: { coins: number } } };
  return { titles: s.space.tasks.map((t) => t.title).sort(), coins: s.belongings.wallet.coins };
}

/**
 * Let the app's next question to the server come now instead of in five seconds. When one is out already, the jump
 * does not bring its answer sooner and may cut it off, and the next one takes the full five seconds. So wait for what it brings with `inTime` or `settled`, which jump again.
 */
export const beat = (page: Page, ms = 5_100) => page.clock.fastForward(ms);
/** The same once every question that is out has its answer, so the jump cuts off none of them. One that hangs is not waited for longer than three seconds. */
async function beatAfterAnswers(page: Page): Promise<void> {
  const until = Date.now() + 3_000;
  while (Date.now() < until && await page.evaluate(() => (window as Window & { asked?: number }).asked)) await page.waitForTimeout(25);
  await beat(page);
}
export const checking = (page: Page) => page.getByText('Checking whether this was saved:');
/** Something that shows once the server has been asked again, however often that takes. */
export const inTime = (page: Page, what: Locator) => expect(async () => { if (!(await what.count())) { await beatAfterAnswers(page); throw new Error('Not yet'); } }).toPass({ timeout: 8_000, intervals: [100, 250, 500] });
/** Make a waiting change again, and stay until it is saved. The clock may not jump before that, because a jump cuts off a question that is out. */
export async function makeAgain(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Make this change again' }).click();
  await toast(page, 'Saved.');
}
/** Nothing waits any more, and the page is connected, without which it refuses to save. The app asks again every five seconds, so those are let pass quickly. */
export const settled = (page: Page) => expect(async () => {
  if (await page.getByRole('region', { name: 'Changes to look at' }).count()) { await beatAfterAnswers(page); throw new Error('A change still waits'); }
  if (await page.getByText('Not connected.').count()) { await beatAfterAnswers(page); throw new Error('Not connected yet'); }
}).toPass({ timeout: 8_000, intervals: [100, 250, 500] });

/** A server and database of a test's own, which it may stop, restart, and restore. */
export async function ownServer(port: number) {
  const url = `http://localhost:${port}`;
  const up = () => fetch(`${url}/readyz`).then((r) => r.status, () => 0);
  let running: ChildProcess;
  const start = async (keep: boolean) => {
    running = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.serve'], {
      cwd: 'server', stdio: ['ignore', 'ignore', 'inherit'],
      env: { ...env, QUESTKEEP_TEST_PORT: String(port), QUESTKEEP_TEST_NAME: `questkeep_browser_${port}`, QUESTKEEP_PUBLIC_URL: url, ...(keep ? { QUESTKEEP_TEST_KEEP: '1' } : {}) },
    });
    await expect.poll(up, { timeout: 20_000 }).toBe(200);
  };
  /** Ends it the way a power cut does. It tells nobody and finishes nothing. */
  const kill = async () => {
    await fetch(`${url}/test/die`).catch(() => {});
    await expect.poll(up).toBe(0);
  };
  await start(false);
  return { url, kill, again: () => start(true), done: async () => { await kill(); running.kill(); } };
}
