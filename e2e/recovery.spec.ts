import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { add, coins, demo, finish, go, NOW, open, own, saved, toast } from './helpers.ts';

const fixture = (name: string) => readFileSync(new URL(`../src/services/fixtures/${name}.json`, import.meta.url), 'utf8');

/** Put a database on this origin before the app ever opens it. `blank` is any page of the origin without the app. */
async function store(page: Page, version: number, text: string): Promise<void> {
  await page.route('**/blank', (r) => r.fulfill({ contentType: 'text/html', body: '<title>blank</title>' }));
  await page.clock.install({ time: new Date(NOW) });
  await page.goto('/blank');
  await page.evaluate(([v, json]) => new Promise<void>((done, fail) => {
    const stores = (JSON.parse(json as string) as { stores: Record<string, unknown[]> }).stores;
    const keys: Record<string, string> = { meta: 'key', characters: 'userId' };
    const indexes: Record<string, [string, string, boolean?][]> = {
      memberships: [['byUser', 'userId'], ['byWorkspace', 'workspaceId']], lists: [['byWorkspace', 'workspaceId']], tasks: [['byWorkspace', 'workspaceId']], occurrences: [['byWorkspace', 'workspaceId'], ['byTask', 'taskId']],
      reminders: [['byUser', 'userId']], inventory: [['byUser', 'userId']], equipment: [['byUser', 'userId']], decorations: [['byUser', 'userId']], ledger: [['byUser', 'userId'], ['byKey', 'key', true]],
    };
    const r = indexedDB.open('questkeep', v as number);
    r.onupgradeneeded = () => { for (const [name, rows] of Object.entries(stores)) { const s = r.result.createObjectStore(name, { keyPath: keys[name] ?? 'id' }); for (const [i, path, unique] of indexes[name] ?? []) s.createIndex(i, path, { unique: !!unique }); rows.forEach((x) => s.add(x)); } };
    r.onsuccess = () => { r.result.close(); done(); };
    r.onerror = () => fail(r.error);
  }), [version, text] as const);
}
const heading = (page: Page, name: string) => expect(page.getByRole('heading', { name })).toBeVisible();
/** The one thing a failure must never look like. */
const notOnboarding = (page: Page) => expect(page.getByRole('button', { name: 'Create my character' })).toHaveCount(0);

test('data from the first version opens with everything in place, and a copy is set aside', async ({ page }) => {
  await store(page, 1, fixture('v1-edited'));
  await page.goto('/');
  await heading(page, 'Today');
  await coins(page, 65);
  await go(page, 'all');
  for (const name of ['Overwritten', 'Mixed', 'Steady', 'Filter', 'Coincide']) await expect(finish(page, name)).toHaveCount(1);
  await go(page, 'completed');
  await expect(page.locator('.task')).toHaveCount(9);
  await go(page, 'wardrobe');
  await expect(page.getByRole('main')).toContainText('Long winter scarf');
  await go(page, 'character');
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Wren');
  await go(page, 'settings/data');
  await expect(page.locator('.copies')).toContainText('Set aside before an update.');
});

test('damaged data from the first version is left alone, can be saved, and can be set aside', async ({ page }) => {
  const broken = JSON.parse(fixture('v1-edited')) as { stores: Record<string, unknown[]> };
  broken.stores.tasks = []; // every date now points at a task that does not exist
  await store(page, 1, JSON.stringify(broken));
  await page.goto('/');
  await expect(page.locator('.trouble')).toBeVisible();
  await notOnboarding(page);
  expect(await saved(page, () => page.getByRole('button', { name: 'Save a copy of my data' }).click())).toContain('"occurrences":[{');
  await page.getByRole('button', { name: 'Set this data aside and start fresh' }).click();
  await page.getByRole('button', { name: 'Set it aside' }).click();
  await expect(page.getByRole('button', { name: 'Create my character' })).toBeVisible();
});

test('data from a newer version is not touched', async ({ page }) => {
  await store(page, 9, fixture('v1-edited'));
  await page.goto('/');
  await heading(page, 'Your data is from a newer version');
  await notOnboarding(page);
  expect(JSON.parse(await saved(page, () => page.getByRole('button', { name: 'Save a copy of my data' }).click()))).toMatchObject({ schema: 9 });
});

test('blocked storage says so and tries again', async ({ page }) => {
  await page.addInitScript(() => { const real = IDBFactory.prototype.open; let first = true; IDBFactory.prototype.open = function (...a) { if (first) { first = false; throw new DOMException('no', 'SecurityError'); } return real.apply(this, a); }; });
  await page.goto('/');
  await heading(page, 'Questkeep cannot store data here');
  await notOnboarding(page);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('button', { name: 'Create my character' })).toBeVisible();
});

test('a read that fails is an error with a retry, not an empty app', async ({ page }) => {
  await own(page);
  await add(page, 'Keep me');
  await expect(finish(page, 'Keep me')).toBeVisible();
  await page.addInitScript(() => { const real = IDBObjectStore.prototype.get; let left = 1; IDBObjectStore.prototype.get = function (...a) { if (this.name === 'meta' && left-- > 0) throw new DOMException('no', 'UnknownError'); return real.apply(this, a); }; });
  await page.reload();
  await heading(page, 'Your data could not be read');
  await notOnboarding(page);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(finish(page, 'Keep me')).toBeVisible();
});

test('an update waits for the old tab, then carries on by itself', async ({ page, context }) => {
  await store(page, 1, fixture('v1-demo'));
  await page.evaluate(() => new Promise<void>((done) => { const r = indexedDB.open('questkeep', 1); r.onsuccess = () => { (window as unknown as { held: IDBDatabase }).held = r.result; done(); }; }));
  const next = await context.newPage();
  await next.clock.install({ time: new Date(NOW) });
  await next.goto('/');
  await heading(next, 'Close your other Questkeep tabs');
  await page.close();
  // The browser decides when a closed tab lets go of the database, and a busy computer can take a while.
  await expect(next.getByRole('heading', { name: 'Today' })).toBeVisible({ timeout: 15_000 });
});

test('a tab left open during an update asks for a reload', async ({ page, context }) => {
  await own(page);
  const other = await context.newPage();
  await other.route('**/blank', (r) => r.fulfill({ contentType: 'text/html', body: '<title>blank</title>' }));
  await other.goto('/blank');
  await other.evaluate(() => { indexedDB.open('questkeep', 9); });
  await heading(page, 'Questkeep was updated in another tab');
});

const upload = (page: Page, text: string) => page.getByLabel('Backup file').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(text) });

test('a restore shows what it holds first, sets the old data aside, and can be put back', async ({ page }) => {
  await own(page);
  await add(page, 'Mine to keep');
  await finish(page, 'Mine to keep').click();
  await coins(page, 10);
  await go(page, 'settings/data');
  await upload(page, fixture('v1-demo'));
  const dialog = page.getByRole('dialog', { name: 'Restore from backup' });
  await expect(dialog).toContainText('The demo');
  await expect(dialog).toContainText('From an earlier version');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await coins(page, 10);

  await upload(page, fixture('v1-demo'));
  await dialog.getByRole('button', { name: 'Replace my data' }).click();
  await toast(page, 'Backup restored.');
  await go(page, 'today');
  await expect(page.locator('.task').first()).toBeVisible();
  await go(page, 'settings/data');
  await page.getByRole('button', { name: 'Copy from before it was replaced' }).click();
  await page.getByRole('menuitem', { name: 'Put this back' }).click();
  await dialog.getByRole('button', { name: 'Restore', exact: true }).click();
  await toast(page, 'Backup restored.');
  await coins(page, 10);
});

test('the buttons in settings hold still while the page loads', async ({ page }) => {
  // The demo people and the copies set aside both arrive after the page does.
  await own(page);
  await add(page, 'Mine to keep');
  await go(page, 'settings/data');
  await upload(page, fixture('v1-demo'));
  await page.getByRole('dialog').getByRole('button', { name: 'Replace my data' }).click();
  await toast(page, 'Backup restored.');
  // The message can show just before the restored data does.
  await expect(page.getByRole('radio', { name: 'Sam' })).toBeAttached();
  await go(page, 'today');
  await expect(page.locator('.task').first()).toBeVisible();
  await page.evaluate(() => {
    const moved: Record<string, number[]> = {};
    Object.assign(window, { moved });
    new MutationObserver(() => {
      for (const el of document.querySelectorAll('#set-data .actions .button')) (moved[el.textContent!] ??= []).push(el.getBoundingClientRect().top + scrollY);
    }).observe(document.body, { childList: true, subtree: true });
  });
  await go(page, 'settings/data');
  await expect(page.getByRole('radio', { name: 'Sam' })).toBeAttached();
  await expect(page.locator('.copies li')).toHaveCount(1);
  const moved = await page.evaluate(() => Object.entries((window as unknown as { moved: Record<string, number[]> }).moved).map(([name, tops]) => ({ name, by: Math.max(...tops) - Math.min(...tops) })));
  expect(moved.map((m) => m.name)).toContain('Reset the demo');
  expect(moved.filter((m) => m.by > 1)).toEqual([]);
});

test('a damaged backup is refused with a reason before anything changes', async ({ page }) => {
  await own(page);
  await add(page, 'Still here');
  await go(page, 'settings/data');
  const bad = JSON.parse(fixture('v1-demo')) as { stores: Record<string, unknown[]> };
  bad.stores.users = [];
  await upload(page, JSON.stringify(bad));
  const dialog = page.getByRole('dialog', { name: 'Restore from backup' });
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Restore|Replace/ })).toHaveCount(0);
  await dialog.locator('.actions').getByRole('button', { name: 'Close' }).click();
  await go(page, 'today');
  await expect(finish(page, 'Still here')).toBeVisible();
});

test('someone new can start from a backup file', async ({ page }) => {
  await open(page);
  await upload(page, fixture('v1-demo'));
  await page.getByRole('button', { name: 'Restore', exact: true }).click();
  await heading(page, 'Today');
});

test('an address with a stray percent sign does not break the app', async ({ page }) => {
  const problems = await demo(page);
  for (const path of ['list/%E0%A4%A', '%', 'constructor', 'toString']) { await go(page, path); await expect(page.locator('h1')).toBeVisible(); }
  await go(page, 'today');
  await heading(page, 'Today');
  expect(problems).toEqual([]);
});

test('data that can never be read still offers a copy, a restore, and a way to start again', async ({ page }) => {
  await own(page);
  await add(page, 'Keep me');
  await expect(finish(page, 'Keep me')).toBeVisible();
  // The person still belongs to a space that is gone, so every read fails.
  await page.evaluate(() => new Promise<void>((done) => { const r = indexedDB.open('questkeep'); r.onsuccess = () => { const tx = r.result.transaction('workspaces', 'readwrite'); tx.objectStore('workspaces').clear(); tx.oncomplete = () => { r.result.close(); done(); }; }; }));
  await page.reload();
  await expect(page.locator('.trouble h1')).toBeFocused();
  await notOnboarding(page);
  await expect(page.getByRole('button', { name: 'Restore from backup' })).toBeVisible();
  await page.getByRole('button', { name: 'Set this data aside and start fresh' }).click();
  await page.getByRole('button', { name: 'Set it aside' }).click();
  await page.getByRole('button', { name: 'Create my character' }).click();
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await heading(page, 'Today');
  await go(page, 'settings/data');
  await page.getByRole('button', { name: 'Copy from before it was replaced' }).click();
  expect(await saved(page, () => page.getByRole('menuitem', { name: 'Download' }).click())).toContain('Keep me');
});

test('going to the demo and back twice keeps both copies', async ({ page }) => {
  await own(page);
  const toDemo = async () => { await go(page, 'settings/data'); await page.getByRole('button', { name: 'Load the demo' }).click(); await page.getByRole('button', { name: 'Replace with the demo' }).click(); await toast(page, 'The demo is reset.'); };
  await add(page, 'First life');
  await toDemo();
  await go(page, 'settings/data');
  await page.getByRole('button', { name: 'Start your own' }).click();
  await expect(page.getByRole('dialog')).toContainText('Copies set aside here stay.');
  await page.getByRole('button', { name: 'Erase and start' }).click();
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await add(page, 'Second life');
  await toDemo();
  await go(page, 'settings/data');
  await expect(page.locator('.copies li')).toHaveCount(2);
  await page.getByRole('button', { name: 'Copy from before it was replaced' }).last().click();
  await page.getByRole('menuitem', { name: 'Put this back' }).click();
  await page.getByRole('button', { name: 'Restore', exact: true }).click();
  await go(page, 'inbox');
  await expect(finish(page, 'First life')).toBeVisible();
});
