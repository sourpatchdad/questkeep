# Recurrence and reminder rules

Dates are plain calendar dates. The `rrule` library expands them under RFC 5545, and Questkeep decides everything else below. The editor always previews the next five dates.

## Two kinds of repeat

**On a schedule** keeps fixed dates. Finishing late does not move the rest.

**After I finish it** counts from the day you finish. A 14-day repeat finished on the 12th is next due on the 26th.

## Finish, skip, and move

- **Finish** settles this date and opens the first scheduled date after both this date and today. A Monday task finished on Tuesday goes to its next date after Tuesday.
- **Skip** passes over one date and pays nothing. If an older date is skipped, today's date still stands.
- **Move** changes one due date. The schedule stays as it was.
- Missed dates never stack up. The overdue task says how many more dates have passed.

## Edits

- "Only this date" changes one occurrence.
- "Every date" changes the series. A new schedule replaces the open occurrence.
- Finished and skipped dates stay in history through either kind of edit.
- A date from before a schedule change cannot be reopened. Neither can a date whose following one is already settled.

## Dates that do not exist

- A task on the 31st uses the last day of a shorter month. You can choose to skip those months.
- A February 29 task uses February 28 in other years, or skips them, by the same choice.
- "Last weekday" and "last Friday" are found fresh each month.

## Time zones and clock changes

- An all-day task has no time zone. It is due on that date wherever you are.
- A timed task keeps its wall-clock time in the zone where you set it. If your zone differs, Questkeep shows the time converted to yours.
- When clocks jump forward over a time, the task moves forward by the gap. When a time happens twice, the first one counts.

## Ends

A series can end on a date, which is included, or after a number of times. On a schedule, the count runs over scheduled dates from the start, including missed ones. After completion, it runs over the dates you settle.

## Reminders

A reminder fires when the task is due, a set time before, or at an exact date and time. All-day tasks count from the time in Settings. You can snooze for 10 minutes, an hour, or until tomorrow, or dismiss it.

Questkeep checks every 15 seconds while a tab is open. Browsers can slow that down in a background tab. Real push notifications would need:

1. A server that stores reminders and runs a schedule.
2. Accounts, so the server knows which devices belong to whom.
3. A service worker and Web Push keys. On iPhone, people must also add the app to their home screen.

`DeliveryChannel` in `src/services/reminders.ts` is where a push sender would plug in.
