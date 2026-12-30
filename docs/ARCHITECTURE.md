# Architecture

Questkeep is a React app built with Vite. IndexedDB holds the data. The app has no server yet. The start of one is in `server/`, and the app does not use it. [Household alpha](HOUSEHOLD-ALPHA.md) is its design.

```
src/domain     Rules as plain functions: dates, recurrence, rewards, catalog, views
src/data       The IndexedDB schema and the demo data
src/services   Every read and write, with permission checks and transactions
src/art        Pixel art drawn in code
src/ui         Pages, components, and the scene
```

The domain imports nothing from the other layers except the types that describe a character's look. The interface goes through the services and never touches IndexedDB. The demo data also goes through the services, so every demo coin has a real ledger entry behind it. The pages are written against `src/services/api.ts`. `SharedServices` is what a server will answer too, and `DeviceServices` is what only makes sense in one browser.

## Data model

| Store | Holds |
| --- | --- |
| `users` | Name, time zone, and settings |
| `workspaces`, `memberships` | Spaces, roles, and what each member shares |
| `lists`, `tasks` | A task is the series: its name, schedule, list, and defaults |
| `occurrences` | One dated instance of a task, with its status, moves, edits, finished steps, and a record of what it was when settled |
| `reminders` | When to remind one person about one occurrence, and how delivery went |
| `characters`, `inventory`, `equipment`, `decorations` | The game side, keyed by person |
| `ledger` | Every change to coins and XP |
| `meta` | Demo or own mode, and who is acting |
| `recovery` | Copies of own data, one set aside before an upgrade and one more each time it was replaced. Backups leave this store out |

A task has at most one open occurrence. Its id comes from the task, the schedule revision, and the date, so two tabs that finish the same task create the same next occurrence, and a new schedule can never land on an old one's record. New occurrences are added, never put over an existing key.

A task carries two counters. `version` goes up with every saved edit and lets a form notice that it is out of date. `revision` goes up only when the schedule itself changes.

[What must always be true](INVARIANTS.md) lists the rules the data has to satisfy.

## Rewards

| Effort | Coins | XP |
| --- | --- | --- |
| Small | 5 | 5 |
| Medium | 10 | 10 |
| Large | 20 | 20 |

A wallet is the sum of its ledger entries. No separate balance exists that could drift. Completing a task settles the occurrence, writes the ledger entry, and opens the next occurrence in one transaction. The ledger also has a unique index on its key, so the database refuses a second payment for the same completion. Purchases work the same way and carry a request id, so a repeated request returns the first result.

Undo returns exactly what the completion paid. Items stay bought. If the coins are already spent, the balance goes below zero and the next tasks bring it back. This keeps undo honest without taking anything out of the wardrobe.

Level `n` starts at `25 * n * (n - 1)` XP: 0, 50, 150, 300, 500. Nothing expires, decays, or resets.

## Spaces and privacy

- Services take the acting person and check membership on every call.
- A personal space has one member. No shared view reads from it.
- Members of a shared space see its tasks. They never see another person's coins, inventory, or personal tasks.
- A character appears to others only if its owner turns sharing on in that space. The level is a separate choice.
- A "tasks only" space hides the game for everyone in it. Team spaces start that way.
- Only the assignee can finish an assigned task. The first person to finish an unassigned one gets the reward.
- [Who can do what](PERMISSIONS.md) has the full table.

These rules hold inside the app. They are not a security boundary until a server enforces them.

## Updates across tabs

Every write broadcasts on a `BroadcastChannel`. Each open tab then reloads what it shows. IndexedDB transactions decide the order when two tabs write together.

## Opening, upgrading, and restoring

| Schema | Change |
| --- | --- |
| 1 | First version |
| 2 | Schedule revisions, versions on tasks and occurrences, a record on each settled occurrence, delivery state on reminders, and the `recovery` store |

An upgrade runs in the browser's own version-change transaction, so an error undoes all of it. Records that version 1 left unclear keep a revision of 0. They stay in history and cannot be reopened.

A failure to open or read the data has its own screen: storage blocked, a newer version, no space, damaged data, another tab holding the old version, or a read error. Each says what happened. All but the one waiting for another tab offer a retry or a reload. Where data is readable, the screen also offers a copy to download, and where the database opens, a restore and a way to set the data aside. None of them leads to onboarding.

A restore reads and checks the whole file before the database is touched, shows what the file holds, and then replaces everything in one transaction. `src/services/fixtures` keeps two exports from version 1 for the tests.

## Speed

Every change reloads what the screen shows. In Chromium on a desktop with 10,000 finished dates, the app opens in about 0.9 seconds and a finish is saved in about 0.02 seconds, or about 0.5 when it lands during a reload. Reading history takes most of that time. An index on open occurrences would be the next step if someone reaches that size.

## The scene

`src/ui/world/engine.ts` draws a 320 by 320 pixel world on one canvas at a whole-number scale. It knows who is present and when to celebrate. It knows nothing about tasks. With reduced motion on, it stops its loop unless the person walks or finishes something.
