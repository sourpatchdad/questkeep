import { chromium, firefox, webkit } from '@playwright/test';

/** E2E_BUILD=server runs against the app a household server hands out, with a real server and database behind it. */
export const SERVER = process.env.E2E_BUILD === 'server';
/** Apart from each other, so both builds can be tested at the same time. */
export const PORT = SERVER ? 5184 : 5182;
export const PATH = '/questkeep-tests';

const KINDS = { chromium, firefox, webkit };
/** E2E_BROWSER picks the browser. Chromium unless it says otherwise. */
export const BROWSER = (process.env.E2E_BROWSER || 'chromium') as keyof typeof KINDS;

/** Starts the one headless browser every worker shares. Each test still gets its own private context. */
export default async function start(): Promise<() => Promise<void>> {
  const kind = KINDS[BROWSER];
  if (!kind) throw new Error(`E2E_BROWSER must be one of ${Object.keys(KINDS).join(', ')}`);
  const server = await kind.launchServer({ port: PORT, wsPath: PATH, host: '127.0.0.1' });
  return () => server.close();
}
