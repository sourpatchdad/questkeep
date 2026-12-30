# Next stage: one household, more than one device

This is a plan. None of it is built, and the choice of Django and PostgreSQL is a proposal that the owner has not approved.

## Goal

Two people in one home use the same household space from their own devices, and each keeps a private personal space. The React app stays as it is and talks to a server in place of IndexedDB.

## Shape

One origin serves the app and `/api`. Docker Compose runs three parts: a web process, PostgreSQL, and a worker for reminders. The browser keeps `src/domain` for previews and quick add. The server decides everything that is saved.

## What the client may send

The client says what the person did. It never says who they are, what a task pays, what an item costs, or what a balance is. The server takes the person from the session and works out the rest.

| Call | Body | Notes |
| --- | --- | --- |
| `GET /api/state?space=` | | The same `AppData` the interface loads today, limited to what this person may see |
| `POST /api/spaces/{id}/tasks` | `id`, draft | The client picks the id, so a retry adds one task |
| `PATCH /api/tasks/{id}` | draft, `scope`, `expect` | `409 stale` when the versions differ |
| `POST /api/occurrences/{id}/complete` | `version` | Returns the reward and the next date. A repeat returns `changed: false` |
| `POST /api/occurrences/{id}/skip`, `/reopen`, `/claim`, `/move` | `version` and any new date | Same rules as today |
| `POST /api/purchases` | `requestId`, `itemId`, `use` | The server looks up the price |
| `POST /api/reminders/{id}/snooze`, `/dismiss` | choice | |

Errors use the codes the services already throw: `invalid`, `forbidden`, `not-found`, `conflict`, and `stale`. Each carries a sentence a person can read.

## Storage

The tables follow today's stores. PostgreSQL adds what a browser cannot promise:

- Foreign keys between every pair of stores that `backupCheck.ts` compares today.
- A partial unique index that allows one open occurrence per task.
- Unique `(user, key)` on the ledger.
- A row lock on the task while a date is settled, reopened, or rescheduled, so two people finishing at once get one reward.

## Keeping the date rules the same

The server needs the schedule rules in Python. Before writing them, export a file of rules, dates, and expected results from the TypeScript code: every rule in the tests, a few hundred random ones, both clock changes, leap years, and zones more than a day apart. Both languages then run against that file in CI. A mismatch blocks the merge.

## Moving a person's data over

1. The person signs in and picks "Bring my tasks over". The app makes the same backup file it makes today.
2. The server runs the same checks, then shows the same preview.
3. Only the personal space moves. Demo data and demo people are refused.
4. The server gives the space and person new ids and keeps task, occurrence, and ledger ids. It rebuilds the balance from the ledger.
5. The browser copy stays until the person removes it.

Imported coins cannot be proven, because anyone can edit a file. In one household that is a fair trade. It would not be in a public service.

## Accounts and access

- Django sessions in secure, HTTP-only cookies, with CSRF checks on every write.
- Invitations that name one space, work once, expire, and are stored as a hash.
- The [permission table](PERMISSIONS.md) enforced on every read and write, with a test for each cell.
- Removing a member ends their access at once and releases their tasks, as it does today. The owner can hand the space to someone else.
- Limits on sign-in and invitation attempts. Logs never contain task names, notes, or invitation links.

## Done when

- Two devices show the same household space, and a personal space never appears on the other person's device.
- Two people finish the same task at the same moment and one reward is paid.
- The shared date file passes in both languages.
- A backup restores into an empty database, by following the written steps.

## The owner decides first

1. Whether to build this stage, and whether Django and PostgreSQL are the right choice.
2. Where it runs and at what address.
3. How a person gets back in after losing a password, given that email needs a provider.
4. The license, before anyone outside is asked to run or contribute to it.

Notifications with the app closed come after this, because they need the worker and the accounts.
