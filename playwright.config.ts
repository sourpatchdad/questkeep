import { availableParallelism } from 'node:os';
import { defineConfig } from '@playwright/test';
import { PATH, PORT } from './e2e/one-browser.ts';

/**
 * Browser tests run against the production build. Workers run side by side but
 * share one headless browser. E2E_WORKERS sets how many. By default it is half
 * the processors, from two to eight.
 */
const workers = Number(process.env.E2E_WORKERS) || Math.min(8, Math.max(2, Math.floor(availableParallelism() / 2)));

export default defineConfig({
  testDir: 'e2e',
  testIgnore: 'screenshots.spec.ts',
  outputDir: 'test-results',
  globalSetup: './e2e/one-browser.ts',
  fullyParallel: true,
  workers,
  forbidOnly: !!process.env.CI,
  timeout: 25_000,
  expect: { timeout: 4_000 },
  reporter: [['list']],
  use: { baseURL: 'http://localhost:5181', timezoneId: 'America/Chicago', locale: 'en-US', connectOptions: { wsEndpoint: `ws://127.0.0.1:${PORT}${PATH}` }, trace: process.env.TRACE ? 'on' : 'off', screenshot: 'only-on-failure' },
  webServer: { command: 'npm run build && npm run preview', url: 'http://localhost:5181', reuseExistingServer: false, timeout: 60_000 },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'phone', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
  ],
});
