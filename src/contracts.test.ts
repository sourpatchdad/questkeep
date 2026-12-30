import { describe, expect, it } from 'vitest';
import { contracts } from '../scripts/contracts.ts';

// To accept a change you meant to make: npm run contracts
describe('the files shared with the server match the app', () => {
  it.each(Object.entries(contracts()))('%s', async (name, text) => {
    await expect(text).toMatchFileSnapshot(`../contracts/${name}`);
  });
});
