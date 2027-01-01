"""What a request may contain. The same shapes as src/domain/types.ts and recurrence.ts.

A field nobody knows is refused, so an app and a server that disagree find out
at once. These check shape only. Whether a value makes sense is checked by
`draft.py` and `recurrence.py`, which give a reason a person can act on.
"""

from typing import Annotated, Any, Literal, TypeVar

from pydantic import AfterValidator, BaseModel, ConfigDict, FailFast, Field, field_validator
from pydantic.alias_generators import to_camel


def _savable(v: str) -> str:
    """PostgreSQL cannot hold a zero byte, and half of an emoji is not text."""
    if "\0" in v or any("\ud800" <= c <= "\udfff" for c in v):
        raise ValueError("This text has a character that cannot be saved.")
    return v


Text = Annotated[str, AfterValidator(_savable)]
# More than any form allows. Reading stops at the first bad entry, because noting every one could fill the memory.
# Written the older way, because pydantic gives the newer one a name of its own in the description of the API.
T = TypeVar("T")
Many = Annotated[list[T], Field(max_length=100_000), FailFast()]

Weekday = Literal["MO", "TU", "WE", "TH", "FR", "SA", "SU"]
WEEKDAYS: tuple[Weekday, ...] = ("MO", "TU", "WE", "TH", "FR", "SA", "SU")


class Shape(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True, alias_generator=to_camel, populate_by_name=True)

    def wire(self) -> dict[str, Any]:
        """As the app writes it: its own names, and nothing that was not given."""
        return self.model_dump(mode="json", by_alias=True, exclude_unset=True)


class Never(Shape):
    type: Literal["never"]


class Until(Shape):
    type: Literal["until"]
    date: Text


class Count(Shape):
    type: Literal["count"]
    count: int


End = Annotated[Never | Until | Count, Field(discriminator="type")]


class MonthDates(Shape):
    mode: Literal["dates"]
    # More than there are, so only nonsense is refused here.
    days: list[int] = Field(max_length=40)


class MonthOrdinal(Shape):
    mode: Literal["ordinal"]
    ordinal: Literal[1, 2, 3, 4, -1]
    day: Weekday | Literal["weekday", "weekend"]


class CalendarRule(Shape):
    """Fixed to the calendar. Finishing late never moves later dates."""

    kind: Literal["calendar"]
    freq: Literal["day", "week", "month", "year"]
    interval: int
    weekdays: list[Weekday] | None = Field(default=None, max_length=7)
    month: Annotated[MonthDates | MonthOrdinal, Field(discriminator="mode")] | None = None
    short_month: Literal["last-day", "skip"]
    start: Text
    end: End

    @field_validator("weekdays", "month", mode="before")
    @classmethod
    def _left_out(cls, v: object) -> object:
        """The browser version knows these as given or left out. A backup with null would be refused there."""
        if v is None:
            raise ValueError("leave it out instead")
        return v


class CompletionRule(Shape):
    """Counted from the day the previous one was finished."""

    kind: Literal["after-completion"]
    interval: int
    unit: Literal["day", "week", "month", "year"]
    start: Text
    end: End


Rule = Annotated[CalendarRule | CompletionRule, Field(discriminator="kind")]


class AtDue(Shape):
    type: Literal["at-due"]


class Before(Shape):
    type: Literal["before"]
    minutes: int


class Exact(Shape):
    type: Literal["exact"]
    date: Text
    time: Text


Reminder = Annotated[AtDue | Before | Exact, Field(discriminator="type")]


class Step(Shape):
    # The browser version reads ids up to 200 long, and counts most emoji as two.
    id: Annotated[Text, Field(min_length=1, max_length=100)]
    title: Text


class SettingsChange(Shape):
    """Only what is sent changes. Leaving something out is not the same as sending null, which is refused."""

    theme: Literal["system", "light", "dark"] = "system"
    game: bool = True
    reduce_motion: bool = False
    all_day_reminder_time: Text = ""
    browser_notifications: bool = False


class TaskDraft(Shape):
    """What a person fills in. A one-off task and a repeating one share this shape."""

    title: Text
    notes: Text
    list_id: Text | None
    due_date: Text | None
    due_time: Text | None
    timezone: Text
    reminder: Reminder | None
    priority: int
    tags: Many[Text]
    assignee_id: Text | None
    effort: Text
    subtasks: Many[Step]
    recurrence: Rule | None
