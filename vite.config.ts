import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/**
 * Two apps share one set of screens. `npm run build` makes the one that keeps
 * everything in the browser. `npm run build:server` makes the one a household
 * server hands out, which starts from another file and holds none of the first one's storage.
 */
const forServer = (): Plugin => ({ name: 'questkeep-server', transformIndexHtml: { order: 'pre', handler: (html) => html.replace('/src/main.tsx', '/src/remote/main.tsx') } });

export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === 'server' ? [forServer()] : [])],
  server: { strictPort: true },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // rrule's CommonJS build hides its named exports from Node.
    server: { deps: { inline: ['rrule'] } },
  },
}));
