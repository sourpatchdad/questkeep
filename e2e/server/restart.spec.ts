import { expect, test, type Browser, type Page } from '@playwright/test';
import { add, finish, NOW, quick, tellTime } from '../helpers.ts';
import { beat, checking, held, ownServer, settled } from './kit.ts';

// Each stops, restarts, or restores a server, so they have one to themselves and take turns.
test.describe.configure({ mode: 'serial', timeout: 60_000 });
test.skip(({ viewport }) => viewport!.width < 720, 'The server does the same for every screen');

let server: Awaited<ReturnType<typeof ownServer>>;
test.beforeAll(async ({}, info) => { server = await ownServer(5200 + info.parallelIndex); });
test.afterAll(async () => { await server?.done(); });

async function someone(browser: Browser, form: object = {}): Promise<Page> {
  const page = await (await browser.newContext({ baseURL: server.url, timezoneId: 'America/Chicago', locale: 'en-US', viewport: { width: 1440, height: 900 } })).newPage();
  await page.request.post('/test/start', { data: form });
  await page.clock.install({ time: new Date(NOW) });
  await tellTime(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  return page;
}

for (const [when, how] of [['before it saved the change', 'inside'], ['after it saved the change and before it answered', 'after']] as const) {
  test(`a server that stops ${when} adds the task once and pays its coins once`, async ({ browser }) => {
    const page = await someone(browser);
    for (const step of ['add', 'finish'] as const) {
      await page.request.get(`/test/hold?how=${how}`);
      if (step === 'add') { await quick(page).fill('Oil the gate'); await quick(page).press('Enter'); } else await finish(page, 'Oil the gate').click();
      // The server has the change in hand now, and does not get to finish.
      await expect.poll(async () => (await page.request.get('/test/held')).text()).toBe('yes');
      await server.kill();
      await expect(checking(page)).toContainText('Oil the gate');
      await server.again();
      await beat(page);
      await settled(page);
      if (step === 'add') await expect(finish(page, 'Oil the gate')).toHaveCount(1); else await expect.poll(async () => (await held(page)).coins).toBe(10);
    }
    expect(await held(page)).toEqual({ titles: ['Oil the gate'], coins: 10 });
    await page.context().close();
  });
}

test('a change that waits is never sent to a restored server', async ({ browser }) => {
  const page = await someone(browser, { username: 'robin', password: 'three-made-up-words' });
  await add(page, 'Water the ferns');
  let lose = true;
  const sent: string[] = [];
  await page.route('**/api/spaces/*/tasks', (route) => { sent.push(route.request().headers()['idempotency-key']!); return lose ? route.abort() : route.fallback(); });
  await quick(page).fill('Oil the gate');
  await quick(page).press('Enter');
  await expect(checking(page)).toBeVisible();
  await page.request.get('/test/restore');
  lose = false;
  const old = sent.length;
  await beat(page);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.getByLabel('Username').fill('robin');
  await page.getByLabel('Password', { exact: true }).fill('three-made-up-words');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'This server was restored from a backup' })).toBeVisible();
  await expect(page.getByText('The server was restored from a backup before this got an answer, so it was not sent again.')).toBeVisible();
  await beat(page);
  expect(sent).toHaveLength(old);
  expect((await held(page)).titles).toEqual([]);
  // The notice stays until someone has seen it.
  await page.reload();
  await page.getByRole('button', { name: 'I have looked' }).click();
  await page.getByRole('button', { name: 'Make this change again' }).click();
  await settled(page);
  expect((await held(page)).titles).toEqual(['Oil the gate']);
  expect(sent.at(-1)).not.toBe(sent[0]);
  await page.reload();
  await expect(finish(page, 'Oil the gate')).toHaveCount(1);
  await settled(page);
  await page.context().close();
});
