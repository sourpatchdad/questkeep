import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  server: { strictPort: true },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // rrule's CommonJS build hides its named exports from Node.
    server: { deps: { inline: ['rrule'] } },
  },
});
