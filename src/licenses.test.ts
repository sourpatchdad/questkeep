import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { NOTICES, notices } from '../scripts/licenses.ts';

it('ships the license of every library and font in the build', () => {
  expect(readFileSync(NOTICES, 'utf8').replaceAll('\r\n', '\n'), 'Run npm run licenses').toBe(notices());
});
