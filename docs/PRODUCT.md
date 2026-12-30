# What the prototype proves, and what to build next

## What it shows

The full loop works on one device: write a task in plain words, finish it, earn coins, dress a character, and see that character beside the next task. Odd schedules such as "every third Tuesday, quarterly" work from one line of text. The same app also works as a plain task manager with the game turned off, which makes it usable at work.

## What it does not show

No one outside the build has used it. It does not yet tell us whether people come back, whether the rewards help them finish more, or whether households want to share one.

These parts are simulated or missing:

| Part | Today | Needed for real use |
| --- | --- | --- |
| Sign-in | "View as" picks a demo person | Accounts, sessions, and recovery |
| Shared spaces | All members live in one browser | A server, sync, and invitations |
| Permissions | Checked in the app | Checked on a server |
| Notifications | Only while a tab is open | Web Push or a phone app |
| Backup | A file the person downloads | Server backups with tested restores |
| Protection | None beyond the browser | Encryption in transit and at rest, rate limits, audit logs, export, and deletion |
| Operations | None | Error reporting, monitoring, and a data migration plan |

## Recommendation

Test the personal version before building a server.

1. Give the local build to five to eight people for two weeks. Include some who dislike games. Ask what they still track elsewhere, whether they changed a repeat, and whether they turned the character off.
2. If they keep using it for real tasks, build accounts and sync for personal spaces. Keep the service interface and move its rules to a server.
3. Add push notifications next. A reminder that needs an open tab will not hold anyone's trust for long.
4. Then open household spaces with invitations. Leave workplaces for later, because they bring admin, retention, and security review.

Stop and rethink if people like the character but keep their real tasks somewhere else. That would mean the task side is not good enough, and more items will not fix it.

## Left out on purpose

- Streaks, penalties, combat, chance-based rewards, and real money.
- Shared coins. Coins belong to one person, so nobody can spend another member's.
- Rankings between members. In a household or workplace they turn chores into a contest.
