# What must always be true

Each rule names where the code keeps it. `src/services/backupCheck.ts` checks most of them again on every restore, and `src/services/random.test.ts` checks them after every step of random work. On the server, `server/household/check.py` and `server/tests/test_random.py` do the same.

## Tasks and dates

1. A task has at most one open date. An active task has none only when its schedule has run out.
2. A finished or skipped date never changes, except when that exact date is reopened. No edit, move, or new schedule writes over it.
3. Every date belongs to one revision of its task's schedule. Changing the repeat rule, start, or end begins a new revision. Changing the name, time, or time zone does not.
4. Only the latest settled date of the current revision can be reopened, and never while the task is archived or deleted.
5. History shows the name, list, effort, and person as they were when the date was settled.
6. A date is an all-day calendar date or a wall-clock time in a named zone. It is never stored as a shifted timestamp.

## Coins and XP

7. A balance is the sum of ledger entries. Nothing stores a balance.
8. Finishing pays once. Reopening returns exactly what that finish paid. The database refuses a second entry with the same key.
9. A repeated purchase request returns the first result. The same request id with different contents is refused.
10. Nobody loses an item they bought. Everything owned was bought, and what is worn or placed is owned and fits where it is. A companion has only a coat it comes in. Nothing bought changes what a task pays.
11. Bringing a backup to a server adds all of it or nothing. The balance there is the balance in the file. A backup from a server opens in the browser version with the same balance.

## Reminders

12. A date has at most one reminder, and it goes to one person who is still a member.
13. A reminder counts as shown only after the browser accepted it. Accepting is not proof that the system displayed it. The list inside the app does not depend on notifications.
14. A snooze, dismissal, or delivery survives any edit that leaves the reminder's moment and person alone. Giving a task a time that is still ahead makes its reminder ring then, even after an earlier one was dismissed.

## People and spaces

15. Every service call checks membership and the [permission table](PERMISSIONS.md) inside the same transaction as its write.
16. A form saves only over the version it opened with, unless the person chooses to replace the newer one. The warning names what changed, and a claim that someone else made stays unless a person was picked in the form.
17. Someone who leaves a space, is removed, or has their account turned off holds no open task in it. Their coins, and their name on what they finished, stay.

## Stored data

18. A failed upgrade or restore leaves the data as it was.
19. Before own data is replaced or upgraded, a copy is set aside on the device, and no copy takes the place of another. The one exception is "Erase and start over", which says it removes the copies too. An account with nothing in it gets no copy.
20. Data that cannot be opened is never treated as a first visit.
21. Any backup the app writes can be restored by the same version.

## The household server

22. A save is shown as saved only when the server said so, and as not saved only when that is certain. Anything else is shown as being checked.
23. A change is written down on the device before it is sent. It is sent again only with the same request id, only for the same person, and never to a server that was restored since. Until it is written down, the form that holds the words stays. A person makes a change again only over what they were just shown.
