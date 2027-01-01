import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { add, go, own, saved, toast } from '../helpers.ts';
import { beat, connection, held } from './kit.ts';

/* A backup of the browser version, brought into a new account. */

const file = (name: string) => fileURLToPath(new URL(`../../src/services/fixtures/${name}.json`, import.meta.url));
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Bring your tasks over' });
async function choose(page: Page, name: string) {
  await go(page, 'settings');
  await page.getByLabel('Backup file').setInputFiles(file(name));
}

test('a backup shows what it brings, and brings it', async ({ page }) => {
  const problems = await own(page);
  await choose(page, 'v1-edited');
  await expect(dialog(page)).toContainText('open task');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect((await held(page)).titles, 'looking changes nothing').toEqual([]);
  await dialog(page).getByRole('button', { name: 'Bring them over' }).click();
  await toast(page, 'Your tasks are here.');
  await expect(dialog(page)).toHaveCount(0);
  const now = await held(page);
  expect(now.titles.length).toBeGreaterThan(0);
  // Not offered any more, because the account is not empty.
  await expect(page.getByRole('heading', { name: 'Bring your tasks over' })).toHaveCount(0);
  await page.reload();
  expect(await held(page)).toEqual(now);
  const file = await saved(page, () => page.getByRole('button', { name: 'Save a backup' }).click());
  // What it holds is checked in src/remote/moving.test.ts.
  expect(JSON.parse(file)).toMatchObject({ app: 'questkeep', stores: { meta: [{ mode: 'own' }] } });
  expect(problems).toEqual([]);
});

test('an import without an answer says so, and trying again brings it once', async ({ page }) => {
  await own(page);
  await choose(page, 'v1-edited');
  const bring = dialog(page).getByRole('button', { name: 'Bring them over' });
  await expect(bring).toBeVisible();
  const line = await connection(page);
  line.writes('unheard');
  await bring.click();
  await expect(dialog(page).getByRole('alert')).toContainText('may or may not be here');
  const once = await held(page);
  expect(once.titles.length).toBeGreaterThan(0);
  line.writes('open');
  // The first try can still be running on the server.
  const busy = 'A backup is still being brought over. Try again in a minute.';
  await page.route('**/api/me/import', (r) => r.fulfill({ status: 429, headers: { 'Questkeep-Version': 'test' }, json: { code: 'slow-down', message: busy } }), { times: 1 });
  await dialog(page).getByRole('button', { name: 'Try again' }).click();
  await expect(dialog(page).getByRole('alert')).toContainText(busy);
  await dialog(page).getByRole('button', { name: 'Try again' }).click();
  await toast(page, 'Your tasks are here.');
  expect(await held(page)).toEqual(once);
  expect(new Set(line.keys()).size).toBe(1);
});

test('an import can be tried again after the connection was gone for a while', async ({ page }) => {
  await own(page);
  await choose(page, 'v1-edited');
  const bring = dialog(page).getByRole('button', { name: 'Bring them over' });
  await expect(bring).toBeVisible();
  const line = await connection(page);
  line.all('unheard');
  await bring.click();
  const said = dialog(page).getByRole('alert');
  await expect(said).toContainText('may or may not be here');
  await expect(page.getByText(/^Not connected/)).toBeAttached();
  const once = await held(page);
  line.all('open');
  await expect(async () => { await beat(page); await expect(page.getByText(/^Not connected/)).toHaveCount(0, { timeout: 300 }); }).toPass({ timeout: 8_000 });
  await expect(said).toContainText('may or may not be here');
  await dialog(page).getByRole('button', { name: 'Try again' }).click();
  await toast(page, 'Your tasks are here.');
  expect(await held(page)).toEqual(once);
});

test('the demo is refused, and an account with tasks is not offered it', async ({ page }) => {
  await own(page);
  await choose(page, 'v1-demo');
  await expect(dialog(page).getByRole('alert')).toContainText('from the demo');
  await expect(dialog(page).getByRole('button', { name: 'Bring them over' })).toHaveCount(0);
  await dialog(page).getByRole('button', { name: 'Close' }).last().click();
  await go(page, 'today');
  await add(page, 'Water the fern');
  await go(page, 'settings');
  await expect(page.getByRole('heading', { name: 'Your account' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Bring your tasks over' })).toHaveCount(0);
});
