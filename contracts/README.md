# Contracts

These files are what the app and the household server agree on. Programs write them. Do not edit them by hand.

| File | Written by | Holds |
| --- | --- | --- |
| `rules.json` | The app | Error codes, length limits, a new person's settings, rewards, levels, and the answer for every combination in the permission table |
| `catalog.json` | The app | Every item, its slot, price, and level |
| `cases/schedule.json` | The app | Repeat rules with the dates they give, and tasks lived through one date at a time |
| `cases/clock.json` | The app | Wall-clock times and the moments they name, reminder times, and which day counts as today |
| `cases/drafts.json` | The app | What people type into a task, and what is saved or the reason it is refused |
| `openapi.json` | The server | The server's API |

The server reads `rules.json` when it starts. Its tests work through every case.

## Change a rule

1. Change the TypeScript and its tests.
2. Run `npm run contracts` and read the difference. Only the cases you meant to change should move.
3. Run the server's tests. Change the Python until they pass.

After you change the server's API, run `uv run python manage.py contract --settings=tests.settings` in `server/`. Tests on both sides fail while a file is out of date.

## Where the two differ on purpose

- The server accepts only named time zones, spelled as in `America/Chicago`. A browser also accepts other spellings and a bare offset, such as `+05:00`. The app never offers either.
- Clock rules come from each side's own copy. The server's is pinned. A browser's is as old as the browser, and in a place that changed its clocks lately the two can be an hour apart. The cases stay away from those places. The server's answer is the one that counts.
- The server refuses a request with a field it does not know, a character the database cannot hold, or half of an emoji.
- Describing a schedule in words, previewing its dates, and reading quick add happen only in the app.
