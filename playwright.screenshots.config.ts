import base from './playwright.config.ts';

/** Redraws docs/screenshots from the demo. */
export default { ...base, testIgnore: undefined, testMatch: 'screenshots.spec.ts' };
