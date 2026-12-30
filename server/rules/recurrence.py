"""Which dates a repeating task falls on. The same rules as src/domain/recurrence.ts.

contracts/cases/schedule.json holds what the app answers for a few thousand
rules. The tests here give the same answers or fail.
"""

from collections.abc import Iterator
from datetime import datetime
from typing import Literal

from dateutil.rrule import rrulestr

from .dates import ISODate, add_within, day_of, days_between, is_date, month_of, weekday_of
from .shapes import WEEKDAYS, CalendarRule, CompletionRule, Count, MonthDates, MonthOrdinal, Until

type Rule = CalendarRule | CompletionRule
type How = Literal["done", "skipped"]

FREQ = {"day": "DAILY", "week": "WEEKLY", "month": "MONTHLY", "year": "YEARLY"}
DAY_SETS = {"weekday": "MO,TU,WE,TH,FR", "weekend": "SA,SU"}


def to_rrules(rule: CalendarRule) -> list[str]:
    """The rule as RFC 5545 RRULE values. Usually one.

    A rule naming several month days including the 29th to 31st needs one line
    per clamped day, because "the 31st or the last day" is written with BYSETPOS.
    """
    parts = [f"FREQ={FREQ[rule.freq]}", f"INTERVAL={rule.interval}"]
    if rule.freq == "day":
        return [";".join(parts)]
    if rule.freq == "week":
        days = rule.weekdays or [WEEKDAYS[weekday_of(rule.start) - 1]]
        return [";".join([*parts, "WKST=MO", f"BYDAY={','.join(d for d in WEEKDAYS if d in days)}"])]
    if rule.freq == "year":
        parts.append(f"BYMONTH={month_of(rule.start)}")
    pattern = rule.month or MonthDates(mode="dates", days=[day_of(rule.start)])
    if isinstance(pattern, MonthOrdinal):
        if pattern.day in DAY_SETS:
            return [";".join([*parts, f"BYDAY={DAY_SETS[pattern.day]}", f"BYSETPOS={pattern.ordinal}"])]
        return [";".join([*parts, f"BYDAY={pattern.ordinal:+d}{pattern.day}"])]
    clamped = [d for d in pattern.days if rule.short_month == "last-day" and d > 28]
    plain = sorted(d for d in pattern.days if d not in clamped)
    out = [";".join([*parts, f"BYMONTHDAY={','.join(map(str, plain))}"])] if plain else []
    return out + [";".join([*parts, f"BYMONTHDAY={','.join(map(str, range(28, d + 1)))}", "BYSETPOS=-1"]) for d in clamped]


def _anchor_near(rule: CalendarRule, start_from: ISODate) -> ISODate:
    """A later date to begin expanding from that lands on the same dates.

    It moves by whole intervals, so a daily task from ten years ago costs no more
    than one from last week. Rules with an end count start at the beginning,
    because the count does.
    """
    if isinstance(rule.end, Count) or start_from <= rule.start:
        return rule.start
    months = (int(start_from[:4]) - int(rule.start[:4])) * 12 + month_of(start_from) - month_of(rule.start)
    periods = {
        "day": days_between(rule.start, start_from),
        "week": days_between(rule.start, start_from) // 7 - 1,
        "month": months - 1,
        "year": months // 12 - 1,
    }[rule.freq]
    steps = periods // rule.interval
    at = add_within(rule.start, steps * rule.interval, rule.freq) if steps >= 1 else None
    if at is None:
        return rule.start
    # Begin on the first of the period, since the pattern may name an earlier day than the start date.
    return f"{at[:7]}-01" if rule.freq == "month" else f"{at[:4]}-01-01" if rule.freq == "year" else at


def _expand(line: str, anchor: datetime) -> Iterator[datetime]:
    """One line's dates in order. The library raises where the calendar ends, and here the series just ends."""
    dates = iter(rrulestr(line, dtstart=anchor))
    while True:
        try:
            yield next(dates)
        except StopIteration, ValueError, OverflowError:
            return


def calendar_dates(rule: CalendarRule, limit: int, start_from: ISODate | None = None, through: ISODate | None = None) -> list[ISODate]:
    """Dates the rule names, on or after `start_from`. Expansion has no zone, so no clock change can touch it."""
    start_from = start_from or rule.start
    count = rule.end.count if isinstance(rule.end, Count) else None
    ends = [d for d in (through, rule.end.date if isinstance(rule.end, Until) else None) if d]
    last = min(ends, default=None)
    found: set[ISODate] = set()
    anchor = datetime.fromisoformat(_anchor_near(rule, start_from))
    for line in to_rrules(rule):
        kept = 0
        for seen, at in enumerate(_expand(line, anchor), start=1):
            day = at.date().isoformat()
            if (last and day > last) or (count is not None and seen > count):
                break
            found.add(day)
            kept += day >= start_from
            if kept >= limit:
                break
    return [d for d in sorted(found)[:count] if d >= start_from][:limit]


def first_date(rule: Rule) -> ISODate | None:
    return rule.start if isinstance(rule, CompletionRule) else next(iter(calendar_dates(rule, 1)), None)


def date_after(rule: CalendarRule, day: ISODate) -> ISODate | None:
    start_from = add_within(day, 1, "day")
    return next(iter(calendar_dates(rule, 1, start_from)), None) if start_from else None


def same_rule(a: Rule | None, b: Rule | None) -> bool:
    """True when two rules name the same dates and end the same way, however they were written."""

    def key(r: Rule | None) -> object:
        if r is None:
            return None
        return r.kind, r.interval, r.start, r.end, (r.freq, to_rrules(r)) if isinstance(r, CalendarRule) else r.unit

    return key(a) == key(b)


def following_date(rule: Rule, *, scheduled: ISODate, on: ISODate, how: How, position: int) -> ISODate | None:
    """The date that follows a settled one, or None when the series is over.

    Calendar rules: finishing one catches you up through that day, so the next is
    the first scheduled date after both the occurrence and the day it was
    finished. Skipping only passes over the one date, so a date that falls today
    still stands. Dates missed in between never pile up as separate tasks.
    """
    if isinstance(rule, CompletionRule):
        if isinstance(rule.end, Count) and position >= rule.end.count:
            return None
        following = add_within(on, rule.interval, rule.unit)
        return None if following and isinstance(rule.end, Until) and following > rule.end.date else following
    floor = on if how == "done" else add_within(on, -1, "day") or on
    return date_after(rule, max(scheduled, floor))


def problem_with(rule: Rule) -> str | None:
    """Why a rule cannot be used, in words a person can act on, or None."""
    if not is_date(rule.start):
        return "Choose a start date."
    if not 1 <= rule.interval <= 999:
        return "Repeat every 1 to 999."
    if isinstance(rule.end, Count) and not 1 <= rule.end.count <= 999:
        return "End after 1 to 999 times."
    if isinstance(rule.end, Until) and (not is_date(rule.end.date) or rule.end.date < rule.start):
        return "The end date must be on or after the start date."
    if isinstance(rule, CalendarRule):
        if rule.freq == "week" and rule.weekdays == []:
            return "Choose at least one weekday."
        if isinstance(rule.month, MonthDates) and (not rule.month.days or any(d != -1 and not 1 <= d <= 31 for d in rule.month.days)):
            return "Choose at least one day of the month."
        if not first_date(rule):
            return "This schedule has no dates. Check the end date."
    return None
