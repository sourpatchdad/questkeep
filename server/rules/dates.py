"""Calendar dates, wall-clock times, and zones. The same rules as src/domain/dates.ts.

A date is a string, YYYY-MM-DD, from end to end. That keeps a zone from ever
touching it, and strings of this shape sort in date order.
"""

import re
import zoneinfo
from calendar import monthrange
from datetime import UTC, date, datetime, timedelta
from functools import cache
from typing import Literal
from zoneinfo import ZoneInfo

# Only the pinned tzdata package. The machine's own copy may be older or newer.
zoneinfo.reset_tzpath(to=())

type ISODate = str
type ISOTime = str
type Unit = Literal["day", "week", "month", "year"]

EPOCH = datetime(1970, 1, 1, tzinfo=UTC)
MILLISECOND = timedelta(milliseconds=1)


def is_date(v: str) -> bool:
    if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", v):
        return False
    try:
        date.fromisoformat(v)
    except ValueError:
        return False
    return True


def is_time(v: str) -> bool:
    return re.fullmatch(r"([01][0-9]|2[0-3]):[0-5][0-9]", v) is not None


@cache
def _zones() -> frozenset[str]:
    # Browsers do not know this one. It stands for a computer whose zone was never set.
    return frozenset(zoneinfo.available_timezones() - {"Factory"})


def is_zone(v: str) -> bool:
    return v in _zones()


def local_parts(ms: int, zone: str) -> tuple[ISODate, ISOTime]:
    """The local calendar date and wall time at an instant in a zone."""
    at = (EPOCH + ms * MILLISECOND).astimezone(ZoneInfo(zone))
    return at.date().isoformat(), at.strftime("%H:%M")


def to_instant(day: ISODate, time: ISOTime, zone: str) -> int:
    """The instant a wall-clock time names in a zone.

    `fold=0` gives both answers the app gives. A time the clocks jump over lands
    the same distance after the jump. A time that happens twice is the first one.
    """
    at = datetime.fromisoformat(f"{day}T{time}").replace(tzinfo=ZoneInfo(zone), fold=0)
    return (at - EPOCH) // MILLISECOND


def add_within(day: ISODate, n: int, unit: Unit) -> ISODate | None:
    """Add calendar units, or None past the last date there is. January 31 plus one month is the last day of February."""
    d = date.fromisoformat(day)
    try:
        if unit in ("day", "week"):
            return (d + timedelta(days=n * (7 if unit == "week" else 1))).isoformat()
        months = d.year * 12 + d.month - 1 + n * (12 if unit == "year" else 1)
        year, month = divmod(months, 12)
        return date(year, month + 1, min(d.day, monthrange(year, month + 1)[1])).isoformat()
    except OverflowError, ValueError:
        return None


def days_between(a: ISODate, b: ISODate) -> int:
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


def weekday_of(day: ISODate) -> int:
    """Monday is 1, Sunday is 7."""
    return date.fromisoformat(day).isoweekday()


def day_of(day: ISODate) -> int:
    return int(day[8:10])


def month_of(day: ISODate) -> int:
    return int(day[5:7])
