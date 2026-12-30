import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** The notices that travel with every build, because the build contains this code and these fonts. */
export const NOTICES = new URL('../public/third-party-licenses.txt', import.meta.url);

interface Package { version: string; license: string; dependencies?: Record<string, string> }

const folder = (name: string) => new URL(`../node_modules/${name}/`, import.meta.url);
const packageOf = (path: URL) => JSON.parse(readFileSync(new URL('package.json', path), 'utf8')) as Package;

/** Everything the app ships, found by following dependencies from its own list. */
function shipped(): string[] {
  const found = new Set<string>();
  const add = (list: Record<string, string> = {}) => { for (const name of Object.keys(list)) if (!found.has(name)) { found.add(name); add(packageOf(folder(name)).dependencies); } };
  add(packageOf(new URL('../', import.meta.url)).dependencies);
  return [...found].sort();
}

export function notices(): string {
  const parts = shipped().map((name) => {
    const { version, license } = packageOf(folder(name));
    const file = readdirSync(folder(name)).find((f) => /^licen[cs]e/i.test(f));
    if (!file) throw new Error(`${name} has no license file. Find its license and add it by hand.`);
    return `${name} ${version}\nLicense: ${license}\n\n${readFileSync(new URL(file, folder(name)), 'utf8').replaceAll('\r\n', '\n').trim()}\n`;
  });
  return `Questkeep includes the software and fonts below. Each keeps its own license.\n\n${parts.join(`\n${'-'.repeat(72)}\n\n`)}`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) writeFileSync(NOTICES, notices());
