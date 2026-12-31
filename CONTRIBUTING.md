# Contributing

Questkeep is under the [MIT License](LICENSE), and what you contribute is shared under it too. Send only code and art you made or may share this way. For anything larger than a small fix, please open an issue first.

## Set up

You need Node 22.18 or newer.

```
npm ci
npx playwright install chromium
npm run dev
```

## Before you send a change

```
npm run typecheck
npm test
npm run test:e2e
```

`npm run test:e2e` builds the app first and uses ports 5181 and 5182. With `E2E_BUILD=server` it tests the household server's app instead, which needs a [database for tests](server/README.md#work-on-it). Set `E2E_WORKERS` to run fewer tests at once on a small machine. Set `E2E_BROWSER` to `firefox` or `webkit` to test another browser, after `npx playwright install firefox webkit`. WebKit on Windows takes about 15 milliseconds over every storage request, so run it on Linux or macOS.

The household server in `server/` has its own checks. [Its guide](server/README.md) covers them.

On a pull request, a check is skipped when it passed on the main branch in the last week with the same files, and it links to that job. The newest result on the main branch counts. When it failed, has not finished, or is in any doubt, the check runs. The main branch always runs every check. To run a skipped check anyway, choose Re-run on GitHub. The lists in `.github/workflows/checks.yml` name what a check never reads, so a new folder counts for every check until you add it there.

A change to anything that decides which checks run needs a review of its own. That means `.github/workflows`, `.github/actions`, the lists of files in them, and the required checks in the settings of the main branch. It also means a check that starts to read a file its list says it never reads, such as a unit test that opens something in `docs/`. Nothing in `.github` changes then, and the check could be skipped wrongly. Put it in a pull request without other changes, say what could now be skipped that ran before, and wait for the maintainer to approve it by name. Passing checks are not enough, because such a change can alter what they check. GitHub does not enforce this rule.

Do not run a failed check again to get a pass. [Flaky tests](docs/FLAKY-TESTS.md) says what to do and lists what was found.

- Date, reward, and permission rules exist in TypeScript and Python. Change the TypeScript first, run `npm run contracts`, then make the server's tests pass. [Contracts](contracts/README.md) explains the files.
- Read [What must always be true](docs/INVARIANTS.md) before you touch dates, rewards, or storage.
- Write the failing test first when you fix a bug.
- Change stored records only with a new schema version, an upgrade step, and a fixture written by the old version.
- The interface goes through `src/services`. Rules go in `src/domain`, as plain functions.
- New art comes from the code in `src/art`. See [Art](docs/ART.md) for where everything came from.
- Run `npm run licenses` after you add or update a library the app ships.
- Use made-up data in tests, screenshots, and issues.
