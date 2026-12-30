"""What time it is, asked in one place so tests can set it, and the two ways a moment is written."""

from datetime import UTC, datetime, timedelta

from django.utils import timezone

EPOCH = datetime(1970, 1, 1, tzinfo=UTC)
# A day inside what a date can be, so a zone's offset never pushes a moment past the end.
FIRST, LAST = datetime(1, 1, 3, tzinfo=UTC), datetime(9999, 12, 29, tzinfo=UTC)


def now() -> datetime:
    return timezone.now()


def to_ms(at: datetime) -> int:
    """The app counts moments in milliseconds."""
    return (at - EPOCH) // timedelta(milliseconds=1)


def from_ms(ms: int) -> datetime:
    """A year typed as 0001 is a real date, so what lies outside the calendar lands on its first or last days."""
    return EPOCH + timedelta(milliseconds=min(max(ms, to_ms(FIRST)), to_ms(LAST)))
