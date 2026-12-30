import { chromium } from '@playwright/test';

export const PORT = 5182;
export const PATH = '/questkeep-tests';

/** Starts the one headless browser every worker shares. Each test still gets its own private context. */
export default async function start(): Promise<() => Promise<void>> {
  const server = await chromium.launchServer({ port: PORT, wsPath: PATH, host: '127.0.0.1' });
  return () => server.close();
}
