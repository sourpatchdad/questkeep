# Household alpha: architecture

Status: a design for review, written December 30, 2026. The owner approved the direction, the choices under [Decisions made](#decisions-made), and the start of Phase 0. Phases 0 to 2 are built, except that deleted spaces are not erased after 30 days and spaces with one member cannot be brought over yet. Phases 3 and 4 are not built. It replaces an earlier, shorter plan for the next stage.

## Summary

The alpha gives each person an account, a private space, a character, and a coin balance, and lets a household share one task list across devices. Django and PostgreSQL hold the data and decide every rule. The React app stays, and talks to the server through the same service calls it makes to browser storage today. Docker Compose runs it on any machine that runs containers.

The choices that shape everything else:

| Choice | Why |
| --- | --- |
| Writes to one space happen one at a time, by locking that space's row | The browser version already works this way, and its rules depend on it. It removes a whole class of races and deadlocks. A household writes a few times a minute, so the wait is not noticeable |
| The server runs the schedule rules in Python, checked against cases exported from the TypeScript code | Two languages must agree on every date. A shared file of cases proves it on each change |
| Devices ask "has anything changed?" every few seconds, and fetch only when it has | No extra service, no open connections, and it works through any proxy. Live streaming can replace it later without changing the data |
| Reminders wait in a PostgreSQL table, and one worker process sends them | No Redis or Celery to run and back up |
| No writes while offline | Merging two people's offline edits is a project of its own. The app says it is offline and keeps what was typed |
| The browser-only version stays a separate build at a separate address | Demo data and real data can never mix |

## What the alpha covers

A person can:

- sign in on several devices and see the same tasks,
- keep private lists nobody else can open in the app,
- share, claim, assign, and finish household tasks,
- get reminders with the app closed,
- see other members' characters in a shared scene, for those who turn sharing on.

It is built for one server that holds many people and many spaces. A person can use it alone. A household or a team is a space with members, and a team space can hide the game. Nothing in the code or data model names a particular household, and two households on one server cannot see each other. Setup is written for the common case: one household, whose first admin creates the shared space and invites everyone else.

Not in the alpha: offline editing, email, social sign-in, passkeys, two-step sign-in, file attachments, native phone apps, shared coins, rankings, public sign-up, and running more than one copy of the server at once.

## Parts

```
 phone or computer
   React app (installed or in a tab)
   service worker: app files and push display only
        |
        | HTTPS, one address for the app and /api
        |
   TLS proxy (any)
        |
   web       Django, serves /api and the built app
   worker    Django, sends due reminders         ---> browser push services
   postgres  the only place data lives                (Apple, Google, Mozilla, Microsoft)
```

`web`, `worker`, and the one-time `migrate` job run the same image with different commands. The image is built in two steps: Node builds the app, then a Python image receives the result. The app needs no internet access except to push services, and works without that if nobody turns on notifications.

| Piece | Version | Note |
| --- | --- | --- |
| Django | 6.1, then 6.2 LTS after its planned release in April 2027 | 6.1 gets fixes until December 2027. 6.2 gets them until April 2030 [1] |
| PostgreSQL | 18 | Supported until November 2030. Version 19 came out in November 2026, and nothing here needs it [2] |
| Python | 3.14 | |
| API layer | Django Ninja, if its current release supports Django 6.1 when Phase 0 starts. Otherwise Django REST Framework | Either one publishes an OpenAPI file, which is the contract |
| Web server | Gunicorn, with WhiteNoise for the app's files | |

Django includes an interface for background tasks but no worker to run them [3]. The reminder worker is a small loop of our own over one table, described under [Notifications](#notifications).

### Where code lives

```
src/            the app, as now
src/services/   browser storage, as now (the browser-only build)
src/remote/     the same calls over HTTP (the server build)
server/         Django: accounts, spaces, tasks, rewards, characters, notifications
contracts/      files both languages read: OpenAPI, schedule cases, permissions, catalog, errors
deploy/         Compose files and examples for a proxy
```

The app calls about 45 service methods. They become one TypeScript interface with two implementations, picked when the app is built. Pages do not know which one they have. The parts of the interface that make sense in only one build (switching demo people, set-aside copies, account pages) are separate and shown only there.

The item catalog, rewards, permission table, and error codes are written once and exported to `contracts/`. CI fails when an exported file is out of date.

## Data model

Ids are UUIDs, made by the server except where a call says the client picks one. Moments are `timestamptz`. Due dates and times stay a calendar date, a wall-clock time, and a zone name, never a shifted timestamp.

### People and access

| Table | Main columns | Rules the database holds |
| --- | --- | --- |
| `person` | username, password hash, display name, time zone, settings, `is_admin`, `is_active`, `rev` | Username unique, ignoring case. No email column |
| `sign_in` | person, device label, created, last seen | One row per session in Django's own table. It goes when the session goes |
| `link` | kind (join or recover), hash, person or none, makes an admin, made by, expires | Only a SHA-256 hash of the random 256-bit token is stored. Using or cancelling a link deletes it. A person has at most one to recover with |
| `space` | name, kind (personal, household, team, group), `plain`, `personal_for`, `rev`, deleted | `personal_for` is unique, and set exactly when the kind is personal |
| `membership` | space, person, role, share character, share level | One per person and space. One owner per space, by a partial unique index |
| `space_invitation` | space, person, invited by, expires | One waiting invitation per person and space |

### Tasks

| Table | Main columns | Rules the database holds |
| --- | --- | --- |
| `task_list` | space, name, color, icon, position | |
| `task` | space, list, title, notes, start or due date, time, zone, priority, effort, tags, steps, reminder, recurrence, assignee, created by, `version`, `revision`, archived, deleted | List must be in the same space. Assignee must be a member of the same space |
| `occurrence` | task, space, revision, position, `version`, scheduled date, due date, time, status, one-date changes, finished steps, settled at and by, payments, successor, record | One open date per task. One date per task, revision, and position. A settled date has a person, a moment, and a record. An open one has none |
| `reminder` | occurrence (primary key), person, due at, fire at, status, delivered at | One per date. Person must be a member of the space |

Recurrence, steps, one-date changes, and settled records are JSON columns, checked by the same schema that checks requests. They are always read and written whole, and splitting them would add tables without adding a rule.

"In the same space" is a foreign key on two columns, such as `(space, assignee)` to `membership (space, person)`. Django does not create these itself, so a migration adds them in SQL. Services check first and give a readable message. The constraint is the backstop.

An occurrence keeps its readable key, such as `r2:2027-01-19`, unique within its task. Two requests that finish the same date try to create the same next one, and the database allows it once.

Two columns are deliberately not foreign keys. An occurrence remembers which one followed it, and a ledger entry which date it paid for. Undoing a finish removes the date that followed, and a payment must outlive whatever it paid for. `check_records` compares both.

### Characters and coins

| Table | Main columns | Rules the database holds |
| --- | --- | --- |
| `character`, `saved_look` | person, name, pronouns, appearance | One character per person |
| `inventory_item`, `equipment`, `decoration` | person, item, slot | An item is owned once. A slot holds one item. Worn and placed items must be owned. The companion beside someone is the one in the `pet` slot, and what it wears is in `petWear`. An owned pet keeps its name, and its coat when it comes in several |
| `ledger_entry` | person, kind, coins, XP, key, occurrence, item, request, reverses | `(person, key)` is unique. `reverses` is unique, and `(reverses, person)` must match the payment. The app's database user can add rows and cannot change or delete them |

A balance is still the sum of ledger entries.

### Taking back a reward

Reopening a finished date returns what it paid, to the coin, from the person it paid. That still holds when they have left the space since, or their account is off. Leaving a space must not turn a mistake into coins, and a ledger with one side of a pair is wrong.

The server does this in one narrow function. Nothing else can touch the coins of someone outside the space.

1. A current admin or owner reopens the date, or a member reopens one they finished. The usual rules for reopening apply. Someone who has left cannot reopen anything.
2. With the space locked, the server looks up the payment by the date's own key. The request names no person and no amount.
3. It locks that person's row, whatever their memberships say, and no other person's. Then it reads the payment again, in case the account was erased in between.
4. It adds one `task-reversal` entry with the same coins and XP, negated. The entry points at the payment. The database allows one per payment, and only for the same person.
5. The date opens again in the same transaction, assigned to nobody if its holder has left or their account is off.

The former member gets no access from this. They see their balance and an entry that says a reward was returned, without the task or the space. Their balance can go below zero, as it can today. The admin sees the amount returned, which the task's effort already told them, and nothing else about the person.

If the person was erased, their ledger went with them. The date reopens and returns nothing.

### Running the service

| Table | Holds |
| --- | --- |
| `push_device` | One browser's push address and keys, its person and session, a label, whether task names may be shown, last success, failures |
| `push_send` | One reminder event for one device: state, tries, next try, lease. Unique by reminder, moment, and device |
| `repeat_request` | The answer already given for a request id, kept 48 hours |
| `security_event` | Sign-ins, failures, recovery links, role changes, removals. Never task names, notes, tokens, or passwords. Kept 180 days |
| `tries` | Failed tries for each username and address, as hashes |
| `server_state` | One row: a random `epoch`, the schema version, the version of the clock rules, and the worker's last heartbeat |

### Locking

Each write runs in one transaction, in this order. A write that carries a request id saves the id first, so a second copy waits there.

1. Lock every space it affects, lowest id first.
2. Lock the person whose coins or character changes. They are the caller or a member of a locked space. [Taking back a reward](#taking-back-a-reward) is the one exception.
3. Check membership and permission, then versions.
4. Write, and add one to `rev` on each locked space and person.

Two people who press Finish together queue on step 1. The second sees a finished date and gets `changed: false`. Removing a member and claiming a task queue the same way, so nobody is assigned a task after they have left.

`GET /api/state` reads everything in one repeatable-read transaction, so coins and tasks always agree.

## API

### Conventions

- JSON over HTTPS at `/api`, on the same address as the app. No cross-origin access.
- The session names the person. No request says who is acting, what a task pays, what an item costs, or what a balance is.
- Every write needs the CSRF token in a header.
- Unknown fields are refused, so a client and server that disagree fail loudly.
- A space, task, or person the caller may not know about answers `404`, the same as one that does not exist.
- The client sends its build number. A server that no longer supports it answers `426`, and the app offers a reload without losing what was typed.

Errors use the codes the services already throw, plus a few that only a server can cause:

```json
{ "code": "stale", "message": "This task changed since you opened it." }
```

| Code | Status |
| --- | --- |
| `invalid`, `wrong-slot` | 422 |
| `signed-out` | 401 |
| `forbidden`, `not-owned`, `level-too-low`, `insufficient-coins` | 403 |
| `not-found` | 404 |
| `conflict`, `stale`, `already-owned`, `restored`, `too-old` | 409 |
| `update-needed` | 426 |
| `slow-down` | 429 |
| `server-error` | 500 |

### Repeating a request safely

A phone can lose its connection after the server has saved and before the answer arrives. Each write is therefore safe to send twice:

- Every change to tasks, spaces, characters, and belongings carries a request id, which the app picks once per press. The server saves its answer in the same transaction as the change, and gives that answer again to a second copy.
- Adding a task also carries the task's own id, picked by the app, so the app can look for it later. An id that is already used elsewhere is refused, and only at the very end, so nobody can ask about an id without adding a task. These ids are random and never shown outside their space.
- Finish, skip, and edits carry the version the person saw.
- Each request also carries the `epoch` the app loaded, and the server's own time when it was first sent. The three travel as the headers `Idempotency-Key`, `Questkeep-Epoch`, and `Questkeep-First-Sent`. `GET /api/session` gives the last two their values. Inside the transaction, the server refuses one from before a restore, one first sent more than 24 hours ago, or one stamped more than a few minutes in the future. Answers are kept twice that long, so none is gone while its request is still accepted.
- `POST /api/requests/stop`, with the same three headers, settles a request for good. It gives the saved answer, or it says that nothing was saved and refuses every later copy. Without it, a first copy that was held up on the way could arrive after the person made the change again, and both would count.
- Each request says which person the tab shows, in `Questkeep-Person`. Tabs share one sign-in, so a tab that still shows someone else is told to sign in instead of saving under another name.
- Each request says how old the app is, in `Questkeep-App`. The server refuses one it no longer works with, and the app asks for a reload. Every answer carries `Questkeep-Version`, so the app can tell the server's answers from a proxy's.
- A link to join or recover carries none, because returning it again would mean storing it. If the answer is lost, nobody has the link. The admin makes another, and the lost one expires.
- Changing a password carries none either. If the answer is lost, the device may be signed out. The person signs in with the new password, or with the old one if the change was not saved.

What the app does when no answer comes is under [When a save gets no answer](#when-a-save-gets-no-answer).

Two calls change because the browser version did not need this. Checking a step sends `done: true` or `false` instead of flipping it. Moving a date sends the version it was moved from.

### Sessions and accounts

| Call | Body | Answer |
| --- | --- | --- |
| `GET /api/session` | | The signed-in person or `null`, CSRF token, `epoch`, and the server's time |
| `POST /api/session` | username, password, device label | Signs in. The same message and timing for a wrong name and a wrong password |
| `DELETE /api/session` | | Signs out and removes this device's push address |
| `GET /api/me/sessions`, `DELETE /api/me/sessions/{id}` | | See and end sessions, and see when a link was used to choose a new password |
| `PUT /api/me/password` | current, new | Ends every other session, and cancels an open recovery link |
| `POST /api/join` | token, username, name, password, zone | Uses an invitation to make an account |
| `POST /api/recover` | token, new password | Ends every session, then signs in |
| `PATCH /api/me` | name, zone, settings | |
| `GET /api/me/export` | | A backup file the browser version can open |
| `POST /api/me/import/preview`, `POST /api/me/import` | the personal space from a backup file | See [Bringing browser data over](#bringing-browser-data-over) |

### Server administration

For people with `is_admin` only.

| Call | Notes |
| --- | --- |
| `GET /api/admin/people` | Username, name, active, admin, last sign-in day. No spaces, tasks, or balances |
| `POST /api/admin/invitations` | Returns a link once. Works once, for 7 days |
| `POST /api/admin/people/{id}/recovery` | Returns a link once. Works once, for 1 hour. A new one cancels the last |
| `PATCH /api/admin/people/{id}` | Deactivate, reactivate, or make an admin. The last admin cannot be removed. The links that a former admin made stop working |

### Reading

| Call | Answer |
| --- | --- |
| `GET /api/changes` | `{ epoch, now, today, me: rev, spaces: { id: rev }, due: [reminder ids] }`. `today` is the date where this person is. Small and cheap |
| `GET /api/state?space={id}` | The `AppData` the app loads today, limited to what this person may see. Characters that others share are not in it until the shared village in Phase 4. Open dates, and dates settled in the last 30 days. Also a later date that was finished early, and the last date of each archived or deleted task, because pages show those. It holds the answer of `changes` from the same moment |
| `GET /api/spaces/{id}/history?before=&query=&list=` | Settled dates, newest first, 50 at a time. `before` is what the last page said, `query` is words to look for, and `list` is the list each was in that day |
| `GET /api/tasks/{id}` | One task with the dates it has settled, which the editor needs to preview a new schedule |

Today the app loads all history at once. Splitting it off keeps the main load the same size for years. The Completed page, the finished tasks under a list, and the editor's preview change to use the last two calls.

### Tasks

| Call | Body | Answer |
| --- | --- | --- |
| `POST /api/spaces/{id}/tasks` | `id`, draft, `shown` (what the preview showed) | The task, or `stale` |
| `GET /api/tasks/{id}` | | The task and every date it has had |
| `PATCH /api/tasks/{id}` | draft, `scope`, `expect`, `shown` | The task and its open date, or `stale` |
| `PUT /api/tasks/{id}/state` | `active`, `archived`, or `deleted` | |
| `POST /api/tasks/{id}/duplicate` | | The copy |
| `POST /api/dates/{id}/finish` | `version` | `{ changed, reward, next }` |
| `POST /api/dates/{id}/skip` | `version` | `{ next }` |
| `POST /api/dates/{id}/reopen` | | `{ returned }` |
| `PUT /api/dates/{id}/due` | date, time, `version` | |
| `PUT /api/dates/{id}/claim`, `DELETE` | | |
| `PUT /api/dates/{id}/steps/{step}` | `done` | |

Bodies use the shapes in `src/domain/types.ts`. A draft is today's `TaskDraft`. Adding a task that repeats every Tuesday:

```
POST /api/spaces/3f1c.../tasks
{ "id": "b2a4...", "shown": { "date": "2027-01-19", "here": null },
  "draft": {
    "title": "Take out the recycling", "notes": "", "listId": null,
    "dueDate": "2027-01-19", "dueTime": null, "timezone": "America/Chicago",
    "reminder": { "type": "at-due" }, "priority": 0, "effort": "small",
    "tags": [], "assigneeId": null, "subtasks": [],
    "recurrence": { "kind": "calendar", "freq": "week", "interval": 1, "weekdays": ["TU"],
                    "shortMonth": "last-day", "start": "2027-01-19", "end": { "type": "never" } } } }
```

`here` is the date and time in the viewer's zone, when the preview converted one. When `shown` is not what the server makes of the draft, nothing is saved, and the `stale` answer carries the server's own `shown` for the app to show. An edit that changes the schedule without `shown` is answered the same way. Sending it again with the same `id` returns the first task. `expect` in an edit is `{ "task": 4, "occurrence": { "id": "0b6f...", "version": 3 } }`: the versions the form was showing. `occurrence` is `null` only when the task has no open date. Otherwise an edit could land on a date that opened since, or remove a claim nobody saw.

Finishing one date of a repeating task:

```
POST /api/dates/0b6f.../finish
{ "version": 3 }

200
{ "changed": true,
  "reward": { "coins": 5, "xp": 5 },
  "next": { "id": "77ac...", "dueDate": "2027-01-26", "dueTime": null, "version": 1 } }
```

A second identical call answers `{ "changed": false, "reward": { "coins": 0, "xp": 0 }, "next": null }`, as the services do now.

### Spaces, lists, and characters

| Call | Notes |
| --- | --- |
| `POST /api/spaces`, `PATCH /api/spaces/{id}` | One person can own 20 shared spaces, with those deleted in the last 30 days |
| `POST /api/spaces/{id}/invitations` | Takes an exact username. The answer is the same whether or not the account exists. An invitation runs out after 14 days. One for a name that nobody has stays with nobody, also when someone takes the name later. It ends when whoever sent it leaves, is removed, becomes a member, or has their account turned off. Each person can send 30 in an hour |
| `DELETE /api/invitations/{id}` | Cancels one, by an owner or admin |
| `PUT /api/invitations/{id}` | `{ "accept": true }` or `false`, by the person invited |
| `PATCH /api/spaces/{id}/members/{person}` | Role |
| `DELETE /api/spaces/{id}/members/{person}` | Remove someone, or leave |
| `PUT /api/spaces/{id}/owner` | Hand the space to another member. New: the browser version cannot do this |
| `DELETE /api/spaces/{id}` | Hides the space at once. `manage.py spaces bring-back` undoes it. New. Nothing erases it after 30 days yet |
| `PUT /api/spaces/{id}/sharing` | What this person shows here |
| `POST /api/spaces/{id}/lists`, `PATCH`, `DELETE /api/lists/{id}` | |
| `PUT /api/me/character`, `POST /api/me/looks`, `DELETE /api/me/looks/{id}` | Each answers with the character |
| `POST /api/me/purchases` | `itemId`, `use`. The server looks up the price. The request's own key is kept with the purchase |
| `PUT /api/me/equipment/{slot}` | One item, or `null`. Says what had to come off |
| `PUT /api/me/equipment` | A whole outfit in one step |
| `PUT /api/me/garden/{item}`, `PUT /api/me/pets/{item}` | `placed`, and a pet's `name` |
| `PUT /api/me/pets/{item}/coat` | One of the coats the companion comes in. Owning a companion includes them all, so this is free |

### Reminders and devices

| Call | Notes |
| --- | --- |
| `POST /api/reminders/{id}/snooze`, `/dismiss` | |
| `POST /api/me/devices` | Push address, keys, label |
| `PATCH`, `DELETE /api/me/devices/{id}` | Label, whether to show task names |
| `POST /api/me/devices/{id}/test` | Sends one test notification |

## Who can do what

Every call checks this inside the transaction that does the work. `contracts/permissions.json` holds the task and space tables. The TypeScript and Python code both read it, and a test calls every endpoint as every kind of person in it.

### Tasks

The rules are the [current ones](PERMISSIONS.md). "Creator" is the person who added the task.

| Action | Not a member | Member | Assignee | Creator | Admin or owner of the space |
| --- | --- | --- | --- | --- | --- |
| See it | 404 | Yes | Yes | Yes | Yes |
| Add, duplicate | 404 | Yes | Yes | Yes | Yes |
| Finish, skip, check a step: unassigned | 404 | Yes | | Yes | Yes |
| Finish, skip, check a step: assigned to someone | 404 | No | Yes | No | No |
| Claim: unassigned | 404 | Yes | | Yes | Yes |
| Hand back | 404 | No | Yes | No | No |
| Edit, move, reassign, archive, delete, restore: unassigned | 404 | Yes | | Yes | Yes |
| Edit, move, reassign, archive, delete, restore: assigned | 404 | No | Yes | Yes | Yes |
| Reopen a settled date | 404 | Only their own | Only their own | Only their own | Yes |

For a repeating task, the assignee of one date may change that date. Changing the whole series goes by who the series is assigned to, or by who holds the open date when it is assigned to nobody.

### Spaces

| Action | Not a member | Member | Admin | Owner |
| --- | --- | --- | --- | --- |
| See members' names and roles | 404 | Yes | Yes | Yes |
| Add or edit a list | 404 | Yes | Yes | Yes |
| Remove a list | 404 | No | Yes | Yes |
| Rename, change what the space shows | 404 | No | Yes | Yes |
| Invite, remove a member | 404 | No | Yes, not the owner | Yes |
| Change roles, hand over or delete the space | 404 | No | No | Yes |
| Leave | 404 | Yes | Yes | After handing it over |

A personal space has one member, its owner. Nobody can be invited to it, and it cannot be handed over or deleted on its own.

### People and the server

| Information or action | The person | Another member of a shared space | Server admin |
| --- | --- | --- | --- |
| Personal space, lists, and tasks | Yes | No | No |
| Coins, inventory, ledger | Yes | No | No |
| Character, and separately level | Yes | Only where the person turned it on | No |
| Username, time zone, settings, sessions, devices | Yes | No | Username and last sign-in day |
| Reset a password | Their own, with the current one | No | Makes a one-time link |
| Invite an account, deactivate one | No | No | Yes |

A server admin has no special rights inside a space. They are a member there or they are not.

What this cannot promise: whoever runs the machine can read the database and its backups. An admin can also make a recovery link and use it themselves. That ends the person's sessions and stops their old password, and the account page shows the date of each reset for 180 days, so it cannot happen without a trace. The app says this once when a person joins, and keeps it on the account page:

> Other people here cannot open your private lists. Questkeep runs on a computer that someone you know looks after. Like the owner of any computer, they could reach what is stored on it, including backups. If they reset your password, you will see the date here.

It is a plain fact beside the other account facts, not a warning. A child or a coworker should not have to guess what "private" covers.

## Signing in and recovery

- Django sessions in a cookie named with the `__Host-` prefix: secure, HTTP-only, `SameSite=Lax`. A session lasts 60 days from last use.
- Passwords use Argon2, take at least 10 characters, and are checked against Django's list of common ones.
- Sign-in slows down after 5 failures for one username from one address, 20 from one address, or 50 for one username from everywhere. Each count ends 15 minutes after its first failure, and tries while waiting do not count. A guesser at another address therefore does not keep the person out, unless they guess from many addresses. One at the same address can, for as long as they go on. Devices that are signed in keep working, and a recovery link ends the wait. The address comes from the proxy only when the proxy is listed as trusted.
- Links for joining and recovery carry the token after `#`, which browsers do not send to servers. It stays out of proxy and server logs.

To recover, the person asks an admin. The admin makes a link and passes it on in person or by message. The person opens it, picks a password, and every old session ends.

If the only admin is locked out, someone with access to the machine runs `manage.py recovery_link <username>`. The first admin joins with a link from `manage.py invite --admin`, so a new install never shows an open setup page. Have two admins from the start, so that this stays rare.

Email can be added later as another way to deliver the same link. Nothing in the data model assumes it.

## Keeping devices in step

While the app is on screen it calls `GET /api/changes` every 5 seconds. It also calls when the app comes to the front, when the network returns, and right after its own writes. When a number differs from what it holds, it fetches the state again. A hidden tab stops asking.

`rev` changes inside the lock, so a reader never sees a newer number with older data. `epoch` changes only when a database is restored. The app then drops what it holds and loads again, since numbers may have gone backward.

If polling proves too slow or too chatty, PostgreSQL notifications and a streaming response can carry the same numbers. Nothing else changes.

An open form keeps what is being typed when new data arrives, and warns on save if the task changed, as it does now.

Without a connection the app keeps showing what was loaded, says it is offline and since when, and turns off actions that save. Closing the app loses the view, because task data is not stored on the device.

A lost connection has to be obvious, and typed text has to survive it:

- A bar across the top says "Not connected. Changes cannot be saved right now." It stays until the server answers again, and a screen reader announces both changes.
- Actions that save are turned off and say why when pressed. Nothing looks saved when it is not.
- Quick add and open forms stay usable. Their text is kept in this tab, survives a reload and a screen that stopped working, and is offered back after signing in again. When the form itself cannot be drawn, the rest of the app still works, and the text is shown to copy. A save that is refused after its form is gone hands its text back the same way, also after a reload. It is removed once saved, when the person discards it, and on sign-out after asking.
- Leaving with unsaved text asks first, where the browser allows it.

### When a save gets no answer

A save ends in one of three ways, and the app never shows one as another.

| Outcome | When | What the person sees |
| --- | --- | --- |
| Saved | The server said so | The change |
| Not saved | The server refused the first copy sent and gave a reason. Or the app was not connected and never sent it | "Not saved", the reason, and what they typed |
| Not known | It was sent, and no answer came. A server error or an answer from a proxy counts too, because the change may have been saved first | "Checking whether this was saved", until it is known |

An unknown save never appears as saved or as failed, and the app offers no plain "Try again" for it, because that would do it twice.

1. **Written down first.** Before sending, the app stores the request on the device: its id, who asked, what it says, the `epoch`, and the server's time. It survives a reload and a phone that closes the app. It is removed when the outcome is known. A form keeps its own copy of what was typed until then, and goes only by its own request, so another change to the same task never closes it. The ids of the last 50 settled requests stay with how each ended, without what they said. A form that was saved then does not come back as unsaved, and another tab does not report a change as lost that this one settled.
2. **Asked again with the same id.** When the server answers again, the app sends the same request with the same id. If the first copy was saved, the server gives its answer and does nothing more. If not, it is done now, once. Another change to the same task waits until then. Only an answer that says it was saved settles a repeat. A refusal of the repeat says nothing about the first copy, because the person may have lost access, or the task may have changed, after the first was saved. If the refusal asks the person to sign in, wait, or update, the app does that and asks again. The same goes for a first copy, so a session that ends in the middle of a save loses nothing. After any other refusal the app has the server settle the request and then compares, as in step 3. When a save is still unknown after a minute, the app offers to compare at once, so a server that keeps failing blocks nobody.
3. **Too old to ask.** After 24 hours the server no longer promises to remember, so the app does not send it again. It loads what is there now and compares. If the change is there, it is done. If it is not, or the app cannot tell, it shows the change beside what is there now, and the person chooses to make it again or drop it. Dropping it leaves a message that names the change, with Undo, until the person closes the message, reloads, or the session ends. Undo puts the change back for the person to decide about and sends nothing. It does nothing once the change was settled elsewhere or the person signed out. A change is not made again while a newer one to the same thing is still unknown. Making it again is a new request with a new id, and is checked first: if something else is there by now, nothing is sent and the person sees that first. The app says that a change was not saved only when the server said so.
4. **After a restore.** A new `epoch` means that the server went back to an earlier day. The app sends nothing it had waiting. It says that the server was restored, loads everything, and shows each waiting change for the person to make again or drop. The server refuses an old `epoch` too, so an app that has not noticed yet cannot slip one in.
5. **Only for the person who asked.** After a session ends, a waiting change stays until the same person signs in on that device. Someone else never sees or sends it. Signing out with one waiting or on its way lists it and asks first, and then removes what it listed. It also says when typed text that was never saved would go. Nothing written after that is removed. If signing out gets no answer, the app says that it does not know, and removes the same things once it does, also after a reload. Closing the tab before that leaves them for the same person's next sign-in. Other tabs of that browser sign out with it. What was typed there stays in that tab until the same person signs in or the tab is closed.

This is the only private text that the app keeps on a device, and only until the outcome is known. Text that was never sent stays in its tab. The browser-only version saves to the device itself, so none of this applies there.

Signing out has limits that the alpha accepts. Look at them again before anyone outside the household uses a server. In each one, only the same person gets anything back. For the first two, a browser test signs in someone else on the same device and checks that they see and send nothing.

| When | What happens |
| --- | --- |
| Signing out gets no answer, and the tab is closed before it is known whether it worked | Changes that still waited stay on the device until that person signs in there again |
| Another tab holds typed text | It stays in that tab until that person signs in there or the tab is closed |
| The browser has no room to note what the person agreed to lose | Typed text stays in that tab in the same way |
| The answer to a sign-out arrives after the person has signed in again | That page asks them to sign in once more. What they wrote is kept |

## Notifications

### Sending

A reminder's `fire at` is worked out when a task changes, exactly as now. The worker then repeats this every 10 seconds:

1. Find reminders whose time has come, checking again that the task is open and the person is still a member. Add one `push_send` row per device.
2. Take a few waiting rows with `FOR UPDATE SKIP LOCKED`, and lease them for a minute.
3. Just before each send, first try or later one, check again. The task is still open, the reminder has not been dismissed or moved, and the device still belongs to a signed-in member whom the reminder is for. A row that fails is canceled and never sent.
4. Send, then record the result.

Finishing, skipping, deleting, or reassigning a task cancels its waiting rows in the same transaction. So does dismissing or snoozing the reminder, leaving the space, or signing out on that device. The check in step 3 is there for anything that path misses. A task that changes in the instant between the check and the send can still notify once.

A failure is tried again after 1, 2, 4, then 8 minutes. A device the push service reports as gone is removed. A reminder more than 24 hours late, after an outage for example, appears in the app without a push. The list inside the app never depends on push.

A crash between sending and recording can send one reminder twice. Both carry the same tag, so the second replaces the first on screen. An accepted push is not proof that a phone showed it.

### What a notification says

By default: title "Questkeep", text "You have a reminder". No task name, space, or person. Each device has a switch, off at first, to show the task's name. It says that the name will appear on the lock screen.

The payload is encrypted between the server and the browser. Apple, Google, Mozilla, or Microsoft still see that this server sent something to this device, and when.

The message uses the declarative format that Safari can show without running code [4]. A service worker shows the same message in other browsers.

### What each device needs

| Device | Needs |
| --- | --- |
| iPhone, iPad | iOS or iPadOS 16.4 or later. Add the app to the Home Screen, open it from that icon, sign in there, then tap "Turn on notifications" [5] |
| Android | Chrome, Edge, Firefox, or Samsung Internet. Installing is optional for notifications. Chrome and Edge need Google's services on the phone |
| Computer | A current Chrome, Edge, Firefox, or Safari. The browser may need to be running |

The app detects which case applies and shows only those steps. The Home Screen app on an iPhone does not share a sign-in with Safari, so the steps say to sign in again.

On a private network such as Tailscale, notifications arrive without the VPN because they come through the push service. Opening the task needs the VPN on.

### Installing

The app has a manifest with a name, id, start address, `standalone` display, and icons at 192 and 512 pixels plus a masked one. The address must use HTTPS [6]. The service worker keeps the app's own files so it opens fast, and never stores anything from `/api`. A new version loads on the next launch, with an offer to reload if the app is open.

## The shared village

The scene, the sharing switches, and the "here too" line exist in the browser version. The server supplies real members to it.

- Each member who turned sharing on in that space appears with their character, outfit, and pet, in the coat it wears.
- Level appears only with its own switch.
- Nobody sees coins, inventory, how much someone finished, or whether they are online. Members appear because they share, and the text stops saying "Here now".
- Turning sharing off removes the character from other devices at their next check.
- Spaces that hide the game show none of this.

New art, shared buildings, and interactions wait until a household has used the alpha.

## Moving data

### Bringing browser data over

1. The person signs in and picks "Bring my tasks over". They choose a backup file made by the browser version.
2. The app opens the file with the code that wrote it, which also brings a file from an earlier version up to date and runs the checks in `backupCheck.ts`. Demo data is refused. Only the personal space is sent. Other spaces, and the people in them, never leave the device.
3. The server shows what would arrive. That preview is the whole import, done and taken back, so the two cannot disagree.
4. Everything gets new ids. Links between records, reward keys, and dates are rewritten to match, and the balance comes from the moved ledger. Coins and XP earned in spaces that stay behind arrive as one entry of the kind `brought`, so the balance is the same as before.
5. The server checks every field as if someone had typed it into a form. The whole import is one transaction. At the end the server reads it back with the checks behind `questkeep check`, and undoes everything if one fails.

Import works only into an account with no tasks, no coins, and no items, which also means a file cannot arrive twice. Deleted tasks may be there, because nobody can remove one for good. The browser copy stays until the person removes it.

Spaces with one member wait for shared spaces, in Phase 2. Until then they stay in the browser version.

The old ids are not kept, because the browser version uses fixed ids such as `me`, two people could import copies of one file, and a hand-edited file could name someone else's record.

Anyone can edit a backup file, so imported coins cannot be proven. Coins buy only outfits, which makes this a fair trade between people who know each other.

### Taking data out

`GET /api/me/export` writes the same file format for the personal space, character, and ledger. Dates go out under the browser version's own ids, so its rules keep working on them. A test opens each export in the browser version. Tasks from shared spaces are left out, because they contain other people's names and work.

Coins and XP earned in shared spaces are part of the balance. They go out as plain rewards of the amounts that tasks pay, and say nothing about which task.

The export is built from a list of fields that belong in it, so a new column stays out until someone adds it. It never holds a password hash, a session, a link's token, a push key, or any of the server's own secrets. A test plants each of those and searches the file.

### Keeping the two date engines the same

Before any Python is written, a script exports cases from the TypeScript code to `contracts/cases/`: every rule in the current tests, 2,000 random ones from fixed seeds, both clock changes, leap years, short months, and zones more than a day apart. Each case has inputs and the expected dates. Quick add stays in the browser and needs no port.

Python uses `python-dateutil`, the library `rrule` was modeled on, and its own time zone data pinned to a version. Both languages run the file in CI, and a mismatch blocks the merge.

### Clock rules

Several places changed their clocks in 2026. A browser that has not been updated still has the old rules, and so has a server that has not. The server decides, and no difference may change a saved schedule without someone seeing it.

- **What is saved is what the person chose:** dates, a wall-clock time, the zone's name, and the repeat rule. A request never carries a moment or an offset, and the server refuses one that does. New clock rules therefore cannot move a saved date or time. 9:00 stays 9:00.
- **Dates never consult a clock.** Which dates a rule names depends on the calendar alone. The shared cases prove that a preview and the server agree, and a test works them out with the clock rules taken away.
- **The server says which day is today.** `GET /api/state` and `GET /api/changes` carry today's date in the signed-in person's zone, and in each zone a visible timed task uses, because a timed schedule goes by its own zone. Previews start from those dates, not from the device's clock.
- **A save says what the preview showed.** Adding a task, or changing its schedule, sends the first date the person saw. If the preview converted a time to the viewer's zone, it sends that too. When the server works out something else for either, it saves nothing and answers `stale` with its own dates. The form keeps everything typed, shows the new dates, and asks again.
- **The server converts saved times.** Each open date comes with its moment and with the date and time in the viewer's zone. The app shows those and does not work them out. Only the preview of a task that is not saved yet converts in the browser.
- **An unknown zone is never guessed.** The server refuses a zone it does not know, and the form keeps its text. A browser that does not know a zone still shows what the server sent.

A release can bring new clock rules. `migrate` then works out again when each waiting reminder rings, from its saved date, time, and zone, and logs how many moved. A snoozed reminder keeps the moment the person picked. It touches no date, no time, no rule, and nothing already delivered or dismissed. `server_state` holds the version it last did this for.

A backup file from a browser does hold moments. An import keeps the dates and times, works out every waiting reminder again the same way, and keeps only a snooze that is still ahead.

### Changing the server's own schema

- Django migrations run in a separate job before `web` and `worker` start. Both refuse to start on a schema older than they need. Refusing one that is more than one release newer comes with the first releases.
- A change that removes or renames something takes two releases: add and fill first, remove later. The previous image can therefore run on the new schema.
- Every upgrade starts with a database dump. Until there are releases that keep the rule above, going back means the previous image with that dump. [Run a server](DEPLOY.md#go-back) has the steps.
- CI upgrades a filled database from every released version.
- A new PostgreSQL major version is a dump and a restore into a new volume, with written steps.

## Backup and recovery

| What | How | Loss at worst |
| --- | --- | --- |
| Database | `pg_dump` each night, and before every upgrade. Keep at least 14 days, and one copy off the machine | One day |
| Secrets: database password, Django key, push keys | With the host's other secrets, apart from the dumps | |
| App | The image version, recorded with each dump | None |

[Backups, secrets, and recovery](BACKUP.md) is the guide. Its scripts work today, and CI practices the recoveries on every change. There is no backup service. The host's own scheduler runs one script, which writes a dump for the host to encrypt and keep.

Dumps hold every private list, so the guide encrypts them before they reach a disk. The server keeps only the public half of the key.

The dumps and the secrets are kept apart. Database passwords can be made again at any time. Losing the Django key signs everyone out, and losing the push keys means each person turns notifications on again. Neither loses tasks.

`deploy/restore.sh` does the first five steps below. Every session and link ends. A backup that fails the check is still restored, and the script says so. Marking past reminders arrives with notifications, since until then nothing rings by itself.

1. Restore the dump into a new, empty database beside the current one.
2. Upgrade it if it is from an older version, and put back database permissions. A backup from a newer version is refused.
3. Run `after_restore`. It ends all sessions, cancels unused links, sets a new `epoch`, and marks reminders already past as shown, so old ones do not all ring.
4. Run `check_records`, which applies the rules in [What must always be true](INVARIANTS.md) to the whole database and lists any that fail.
5. Stop `web` and `worker`, let the two databases trade places, and start again. The old one is kept until someone deletes it. If an earlier step fails, nothing has changed.

Every restore ends every session, whichever signing key is in use, because an old dump can hold one that was cancelled later. A restore also brings back older passwords and memberships. `after_restore` prints the time of the dump, and an admin repeats any password reset or removal made since.

The restore is practiced before real data goes in, and then every quarter. The first practice measures how long it takes. The target is under one hour. A practice counts only when someone signs in to the restored copy and `check_records` passes.

`check_records` only reads. Once there is a worker, it also runs weekly by itself, and the admin page shows the result.

## Deployment

### On any host

- `deploy/compose.yml` runs `postgres`, `migrate`, `web`, and `worker`. It needs Docker Compose and nothing else.
- `web` listens on `127.0.0.1` by default. An address and port can be set. PostgreSQL publishes no port.
- Settings come from the environment: public address, bind address, proxies to trust, time zone, data folder. Secrets come from files, so they do not appear in `docker inspect`.
- The public address is one setting. Cookies, links, and push all follow it.
- Containers run as an ordinary user with a read-only file system, no added privileges, and memory limits.
- `/healthz` says the process is up. `/readyz` says the database answers and its schema matches. The worker reports a heartbeat, and the admin page warns when it stops.
- Images carry a version number and are pinned by it. CI builds them for AMD and ARM.

HTTPS is required, because secure cookies, installing, and push all depend on it. The app leaves it to a proxy and works with any. [Run a server](DEPLOY.md#https) shows it with Tailscale. An example with Caddy and a domain name is still to come.

### The first host

The first install is a home server that runs Docker Compose, reached over a private network. Nothing about it appears in the image or in `deploy/compose.yml`. It gets a small override file on that machine: a bind address, a data folder, and a proxy.

With Tailscale, the example runs Tailscale as its own container beside the app, which gives Questkeep its own name. Cookies are shared between ports on one name, so an app on `server:3000` and another on `server:4000` can see each other's. A name of its own avoids that. Turning on HTTPS there publishes the machine name in a public list of certificates [7], so the name should say nothing private.

The address should be settled before anyone installs the app. Installed icons, sign-ins, and push addresses belong to one address, and changing it means each person installs and signs in again. Tasks are not affected.

### The browser-only version

`npm run build` makes the app as it is today: the demo, and device-only use without an account. It is static files, with its own address and no connection to a server. Its first page says that data stays in this browser. `npm run build:server` makes the one that the server hands out. It contains no demo data and does not read the browser version's storage.

## Security

What we protect: private lists, shared lists, accounts, and proof of who did what.

| Risk | Answer |
| --- | --- |
| Someone reads or changes another space's tasks by guessing an id | Every query starts from the caller's memberships. Unknown and forbidden look the same. A test tries every endpoint as an outsider |
| A changed client claims coins or acts as someone else | The server ignores identity, price, and reward in requests, and works them out |
| Password guessing | Argon2, slow-down, the same answer for a wrong name and password |
| A stolen session | HTTP-only cookie, a list of sessions to end, all ended on a password change |
| A forged request from another site | `SameSite` cookie, CSRF token, origin check |
| Script injected through a task name | React escapes text. A content security policy allows scripts only from the app's own address |
| A leaked invitation or recovery link | Works once, expires, stored as a hash, kept out of logs, recorded as an event |
| A push address that points at an internal machine | Only HTTPS, only known push services by name, no redirects, no private addresses. The list is a setting |
| A huge or hostile import file | 12 MB limit, strict checks, one transaction, one file at a time in each worker |
| Private text in logs | Logs hold method, route pattern, status, time, and a request id. Never bodies, names, or full addresses. A test looks for a planted task name in the logs |
| A weakness in a library | Locked versions, weekly update checks, image scans in CI |
| The app's database user is abused | It cannot change tables or edit the ledger. A separate user runs migrations |

Django's own admin site is turned off, because it would show every task to anyone with an admin password.

The database is not encrypted by the app. Disk encryption belongs to the host, and the guide says so. TLS is required between the browser and the proxy.

Removing a person: an admin deactivates the account, which ends sessions, releases their tasks, and stops notifications. `questkeep erase <username>` deletes the personal space, character, and ledger, using the database user that runs migrations. In shared history their name becomes "Former member". Older dumps still hold the data until they expire.

An account that owns a shared space cannot be deactivated or erased until the space is handed over. When the owner is gone for good, `manage.py spaces hand-over <space> <username>` does it from the command line. A server admin cannot do it from the app, because that would be a way into the space.

This design suits people who know each other on a private network. Before a public address, it needs an outside security review, two-step sign-in for admins, and a fresh look at sign-in limits.

## Testing

| Layer | What it proves |
| --- | --- |
| Schedule cases | Both languages give the same dates |
| Python unit tests | Rules for rewards, schedules, permissions, and import, each ported with its TypeScript test |
| Database tests on real PostgreSQL | Each constraint refuses what it should |
| Two at once | Two connections finish, claim, buy, or edit the same thing at the same moment. Also finish against remove, and claim against leave. 200 rounds each |
| Random work | The random-steps test from the browser version runs against the API, with `check_records` after each step |
| Permission table | Every endpoint, every kind of person, including signed out and outsider. A new endpoint without a row fails the build |
| Contract | The OpenAPI file matches the server, and the TypeScript types come from it |
| One suite, two builds | The existing browser tests run against both builds, where the feature exists in both |
| Two devices | Two browsers in one test: a finish on one appears on the other |
| Lost connections | Answers dropped before and after saving, slow answers, a proxy's error page, and a server restart in the middle of a save. Then a reload, 24 hours, a restore, and another person, each before the answer is known. No task lost or doubled, and no wrong claim about what was saved |
| Push | A stand-in push service that accepts, refuses, delays, and says "gone" |
| Upgrade and restore | From every released version, then `check_records` |
| Accessibility | The current checks, on the new pages |
| Real devices | A written checklist on an iPhone and an Android phone: install, sign in, notify, snooze, sign out. Automated tests cannot show that a locked phone rings |

Speed targets, with 20 people, 10,000 finished dates, and the database on a spinning disk: `changes` within 50 ms, `state` within 300 ms, and a finish within 150 ms, each at the 95th percentile and measured at the server.

All tests use made-up data in throwaway containers.

## Phases

Each phase ends with a pull request, passing checks, an independent review, and the owner's approval. Deploying is a separate approval each time.

### Phase 0: foundations

The shared contracts, the Python schedule rules, the empty Django project, Compose for development, and CI.

- The schedule cases pass in both languages, and breaking a rule on purpose fails CI.
- The app runs on the shared TypeScript interface with no change a person can see. All current tests pass.
- A clean machine goes from clone to a running, empty server with the written steps.
- Nothing is deployed.

### Phase 1: accounts and private lists

- An admin invites a person, who joins, signs in on two devices, and signs one out from the other.
- The whole personal task loop works against the server: quick add, repeats, reminders inside the app, history, characters, shop, coins.
- A person moves their browser data over. Task, history, and coin totals match the preview.
- An export opens in the browser version with the same totals, and holds no secret of the person's or the server's.
- A recovery link works once, expires, and ends old sessions. The command line does the same with no admin available.
- One person's private tasks appear in no answer to another person, or to a server admin.
- A dump restores into an empty database by following the written steps, and `check_records` passes.
- With a browser whose clock rules differ from the server's, no saved date, time, or rule changes. A preview that disagrees with the server is shown again before anything is saved.
- New clock rules on the server move only reminders that have not rung.
- Reopening takes back exactly what was paid, once, also when two devices ask together.
- Losing the connection at any point in a save neither loses nor doubles a task. The app says that it is not connected within 10 seconds, and typed text survives a reload and an expired session.
- A save that failed and a save that got no answer look different. An unknown save is settled with its first request id, also after a reload.
- After a restore, or after 24 hours, no waiting change is sent until the person has seen it beside the current data and chosen.

### Phase 2: shared tasks and staying in step

- A person accepts an invitation to a household and sees its tasks. Someone who was removed loses access on their next request.
- A change on one device shows on another within 10 seconds, while both are open.
- Two people finish one task at the same moment. One is paid, and the other sees who finished it.
- The permission table passes for every endpoint.
- An admin reopens a date finished by someone who has left. The payment is reversed once, and the former member still gets `404` for the space and everything in it.
- When a form meets someone else's change, the warning names what changed. "Save mine instead" never removes another person's claim unless the form showed it.
- Two households on one server see nothing of each other, including names.
- A team space with the game hidden shows no trace of it.

The first install for real use comes after this phase, if approved, with backups running and one restore practiced on that machine.

### Phase 3: notifications

- With the app closed, a reminder reaches an iPhone and an Android phone within a minute of its time, in 19 of 20 tries over two days.
- By default, neither the lock screen nor the payload holds a task name, space, or person.
- A reminder goes to whoever holds the task now. Finishing it first means no notification.
- A notification waiting for another try is canceled when its task is finished or handed over, or its reminder dismissed. The former holder's device receives nothing.
- Stopping the worker for an hour and starting it again sends each missed reminder once.
- Signing out stops notifications on that device.
- Someone who has not done it before can install and turn on notifications from the written steps alone.

### Phase 4: the shared village

- A member who shares their character appears on another member's device, and leaves within 10 seconds of turning it off.
- Level shows only with its own switch. No answer from the server holds another person's coins, inventory, or counts.
- The scene runs smoothly with 8 characters on a mid-range phone and stays still under reduced motion.

### The alpha is ready when

- a household has used it for two weeks for its real chores,
- no task, coin, or character was lost or wrong in that time,
- one restore from a real backup was practiced on the host,
- the device checklist passed on each phone in use.

What people did in those two weeks decides what comes next.

## Known risks

| Risk | What we do |
| --- | --- |
| The two date engines drift apart | The shared cases block a merge. The server's answer always wins, so a mismatch shows as a wrong preview, never as wrong data |
| A VPN that is off makes the app look broken | The offline message names it as something to check |
| Phones stop delivering push without saying so | A test button per device, the date of the last success, and a list in the app that never depends on push |
| Two versions of the service layer cost time to maintain | One interface, one test suite, and shared contracts. If the browser version starts to hold the server back, it can stay at its current features |
| Django 6.2 arrives in the middle of the work | Planned as an upgrade between phases |

## Decisions made

The owner settled these on December 30, 2026.

1. **The address.** The first install gets a Tailscale name of its own. It is the least to set up, and each phone needs Tailscale. Changing the address later costs a reinstall on each phone.
2. **Admins.** Two people, so one forgotten password never needs the command line.
3. **First real use.** After Phase 2, so nobody moves their tasks before shared lists work.
4. **Browser data.** Personal spaces move. Spaces with one member are offered. Shared spaces start fresh.
5. **Privacy.** Private means private from other people in the app. The app explains what the person who runs the server can reach.
6. **Offline.** The alpha saves only while connected. It makes a lost connection obvious, never drops typed text without saying so, and tells a failed save from one whose outcome is not known. See [When a save gets no answer](#when-a-save-gets-no-answer).
7. **One household first.** The data model holds many separate households. Setup and the first screens assume one.

The owner settled these after Phase 0.

8. **Clocks.** The server decides. A difference in clock rules never changes a saved schedule unseen. See [Clock rules](#clock-rules).
9. **Rewards after someone leaves.** Reopening still takes the reward back, through one narrow function that gives the former member no access. See [Taking back a reward](#taking-back-a-reward).
10. **Secrets and backups.** Encrypted, off the machine, kept apart from each other, and practiced. See [Backups, secrets, and recovery](BACKUP.md).
11. **Infrastructure.** PostgreSQL is the only service Questkeep depends on. Another one needs a demonstrated requirement first.

## Sources

Checked December 30, 2026.

1. [Django: supported versions](https://www.djangoproject.com/download/)
2. [PostgreSQL: versioning policy](https://www.postgresql.org/support/versioning/)
3. [Django 6.1: tasks](https://docs.djangoproject.com/en/6.1/topics/tasks/)
4. [WebKit: Declarative Web Push](https://webkit.org/blog/16535/meet-declarative-web-push/)
5. [WebKit: Web Push for web apps on iOS and iPadOS](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)
6. [MDN: making web apps installable](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable)
7. [Tailscale: HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates)
