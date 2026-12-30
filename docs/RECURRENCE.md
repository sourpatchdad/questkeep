# Recurrence and reminder rules

Dates are plain calendar dates. The `rrule` library expands them under RFC 5545, and Questkeep decides everything else below. The editor always previews the next five dates.

## Two kinds of repeat

**On a schedule** keeps fixed dates. Finishing late does not move the rest.

**After I finish it** counts from the day you finish. A 14-day repeat finished on the 12th is next due on the 26th.

## Finish, skip, and move

- "Today" is the schedule's own day for a task with a time, and your day for an all-day task or one that counts from completion.
- **Finish** settles this date and opens the first scheduled date after both this date and today. A Monday task finished on Tuesday goes to its next date after Tuesday.
- **Skip** passes over one date and pays nothing. If an older date is skipped, today's date still stands.
- **Move** changes one due date. The schedule stays as it was.
- Missed dates never stack up. The overdue task says how many more dates have passed, up to "400+".

## Edits

- "Only this date" changes one occurrence.
- "Every date" changes the series. It clears a one-date change only for the fields you edited. Claims stay. Turning off repeats is the exception: the form then shows who holds the open date, and saves whoever it names.
- Changing the name, notes, time, or time zone keeps the same schedule. The open date takes the new time.
- Changing the repeat rule, start, or end begins a new schedule. A fixed schedule opens today or later, on a date you have not already settled. One that counts from completion opens on its start date when that is after the last date you settled, even if the start has passed. Otherwise it counts from the day you last settled one. Duplicating a series that is already under way opens the copy today or later.
- If the new schedule has no dates left, the task closes and Questkeep says so.
- Finished and skipped dates stay in history as they were, with the name and list they had.
- A date from an earlier schedule cannot be reopened. Neither can a date whose following one is already settled.

## Dates that do not exist

- A task on the 31st uses the last day of a shorter month. You can choose to skip those months.
- A February 29 task uses February 28 in other years, or skips them, by the same choice.
- "Last weekday" and "last Friday" are found fresh each month.

## Time zones and clock changes

- An all-day task has no time zone. It is due on that date wherever you are.
- A timed task keeps its wall-clock time in the zone where you set it. If your zone differs, Questkeep shows the time converted to yours.
- When clocks jump forward over a time, the task moves forward by the gap. When a time happens twice, the first one counts.

## Ends

No date falls after December 31, 9999. A series that would pass it ends there.

A series can end on a date, which is included, or after a number of times. On a schedule, the count runs over scheduled dates from the start, including missed ones. After completion, it runs over the dates you settle. Each schedule counts for itself, so dates from an earlier one do not use up the new count.

## Reminders

A reminder fires when the task is due, a set time before, or at an exact date and time. All-day tasks count from the time in Settings. It goes to the assignee, or else to the person who added the task, or to the space's owner if that person has left. You can snooze for 10 minutes, an hour, or until tomorrow, or dismiss it.

An edit that does not move the reminder keeps its snooze, dismissal, or delivery. Giving a task a new date, time, or reminder that is still ahead makes it ring then. Claiming, releasing, or leaving a space moves it to the right person. An exact date and time stays put when the due date moves.

One tab at a time tries to show a browser notification. If that fails, Questkeep waits 1, 2, 4, then 8 minutes between tries and stops after five. The reminder stays in the list inside the app the whole time.

Questkeep checks every 15 seconds while a tab is open. Browsers can slow that down in a background tab. Real push notifications would need:

1. A server that stores reminders and runs a schedule.
2. Accounts, so the server knows which devices belong to whom.
3. A service worker and Web Push keys. On iPhone, people must also add the app to their home screen.

`DeliveryChannel` in `src/services/reminders.ts` is where a push sender would plug in.
