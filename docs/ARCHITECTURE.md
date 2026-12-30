# Architecture

Questkeep is a React app built with Vite. It has no server. IndexedDB holds the data.

```
src/domain     Rules as plain functions: dates, recurrence, rewards, catalog, views
src/data       The IndexedDB schema and the demo data
src/services   Every read and write, with permission checks and transactions
src/art        Pixel art drawn in code
src/ui         Pages, components, and the scene
```

The domain imports nothing from the other layers except the types that describe a character's look. The interface goes through the services and never touches IndexedDB. The demo data also goes through the services, so every demo coin has a real ledger entry behind it. A server could replace `src/services` without changes to the domain or most of the interface.

## Data model

| Store | Holds |
| --- | --- |
| `users` | Name, time zone, and settings |
| `workspaces`, `memberships` | Spaces, roles, and what each member shares |
| `lists`, `tasks` | A task is the series: its name, schedule, list, and defaults |
| `occurrences` | One dated instance of a task, with its status, moves, edits, and finished steps |
| `reminders` | When to remind one person about one occurrence |
| `characters`, `inventory`, `equipment`, `decorations` | The game side, keyed by person |
| `ledger` | Every change to coins and XP |
| `meta` | Demo or own mode, and who is acting |

A task has at most one open occurrence. Its id comes from the task and the date, so two tabs that finish the same task create the same next occurrence.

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
- Owners and admins manage members and settings. Only the owner changes roles.

These rules hold inside the app. They are not a security boundary until a server enforces them.

## Updates across tabs

Every write broadcasts on a `BroadcastChannel`. Each open tab then reloads what it shows. IndexedDB transactions decide the order when two tabs write together.

## The scene

`src/ui/world/engine.ts` draws a 320 by 320 pixel world on one canvas at a whole-number scale. It knows who is present and when to celebrate. It knows nothing about tasks. With reduced motion on, it stops its loop unless the person walks or finishes something.
