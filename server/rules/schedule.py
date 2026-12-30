"""How one date of a task leads to the next. The same rules as src/domain/schedule.ts."""

from collections.abc import Collection, Sequence
from typing import NamedTuple

from .dates import ISODate, ISOTime, add_within, local_parts, to_instant
from .recurrence import How, Rule, calendar_dates, date_after, first_date, following_date
from .shapes import AtDue, Before, CalendarRule, Exact, Until


class Settled(NamedTuple):
    scheduled: ISODate | None
    settled_at: int


def occurrence_key(rule: Rule | None, revision: int, day: ISODate | None, position: int) -> str:
    """One key per date per schedule revision, unique within its task: `once`, `2027-01-19`, `#4`, `r2:2027-01-19`."""
    which = "once" if rule is None else str(day) if isinstance(rule, CalendarRule) else f"#{position}"
    return f"r{revision}:{which}" if revision > 1 else which


def settling_day(kind: str | None, due_time: ISOTime | None, task_zone: str, zone: str, now: int) -> ISODate:
    """The calendar day that counts as "today" when a date is settled.

    A fixed schedule with a time lives in its own zone, so it uses that zone's
    day. An all-day task or one counted from completion uses the person's.
    """
    return local_parts(now, task_zone if kind == "calendar" and due_time else zone)[0]


def next_date(
    rule: Rule | None, *, scheduled: ISODate | None, on: ISODate, how: How, position: int, taken: Collection[ISODate | None] = ()
) -> ISODate | None:
    """The date after a settled one. `taken` holds dates an earlier schedule already settled."""
    if rule is None or scheduled is None:
        return None
    day = following_date(rule, scheduled=scheduled, on=on, how=how, position=position)
    while day and isinstance(rule, CalendarRule) and day in taken:
        day = date_after(rule, day)
    return day


def opening_date(rule: Rule, settled: Sequence[Settled], today: ISODate, zone: str) -> ISODate | None:
    """Where a new schedule begins, given what is already settled.

    With no history it is the rule's first date. After that, a fixed schedule
    picks up today or later on a date nobody has settled. One counted from
    completion keeps a start date still ahead, and otherwise counts from the last
    time it was finished.
    """
    if not settled:
        return first_date(rule)
    taken = {s.scheduled for s in settled}
    if isinstance(rule, CalendarRule):
        day = next(iter(calendar_dates(rule, 1, max(rule.start, today))), None)
        while day and day in taken:
            day = date_after(rule, day)
        return day
    last = local_parts(max(s.settled_at for s in settled), zone)[0]
    if rule.start > last and rule.start not in taken:
        return rule.start
    following = add_within(last, rule.interval, rule.unit)
    if following is None:
        return None
    day = max(following, today)
    return None if isinstance(rule.end, Until) and day > rule.end.date else day


def copy_date(rule: Rule, today: ISODate) -> ISODate | None:
    """Where a copy of a repeating task opens. A series already under way carries on from today."""
    if rule.start >= today:
        return first_date(rule)
    if isinstance(rule, CalendarRule):
        day = next(iter(calendar_dates(rule, 1, today)), None)
    else:
        day = None if isinstance(rule.end, Until) and rule.end.date < today else today
    return day or first_date(rule)


def reminder_time(
    reminder: AtDue | Before | Exact | None,
    due_date: ISODate | None,
    due_time: ISOTime | None,
    *,
    task_zone: str,
    zone: str,
    all_day_time: ISOTime,
) -> int | None:
    """When a reminder should appear, or None.

    A time of day belongs to the task's zone. An all-day task has none, so it
    uses the recipient's own zone and preferred hour.
    """
    if reminder is None:
        return None
    if isinstance(reminder, Exact):
        return to_instant(reminder.date, reminder.time, task_zone)
    if due_date is None:
        return None
    due = to_instant(due_date, due_time, task_zone) if due_time else to_instant(due_date, all_day_time, zone)
    return due - reminder.minutes * 60_000 if isinstance(reminder, Before) else due
