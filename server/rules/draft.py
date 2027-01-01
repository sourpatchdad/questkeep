"""Clean up and check what a person typed. The same rules and words as `checkDraft` in src/services/tasks.ts."""

import re
from typing import Any, NoReturn

from .contracts import RULES
from .dates import is_date, is_time, is_zone
from .errors import Refused
from .recurrence import problem_with
from .shapes import Before, CalendarRule, Exact, Step, TaskDraft

LIMITS: dict[str, int] = RULES["limits"]

# What JavaScript calls white space. Python's own list differs by a few characters.
SPACE = "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
_RUN = re.compile(f"[{SPACE}]+")


def length(text: str) -> int:
    """Counted as the browser counts, where most emoji are two."""
    return len(text.encode("utf-16-le")) // 2


def shorten(text: str, units: int) -> str:
    """Counted as the browser counts, and never through the middle of an emoji."""
    return text.encode("utf-16-le")[: units * 2].decode("utf-16-le", "ignore")


def one_line(text: str) -> str:
    """No space at either end, and never more than one between words."""
    return _RUN.sub(" ", text.strip(SPACE))


def _tag(text: str) -> str:
    return _RUN.sub("-", text.strip(SPACE).lower().removeprefix("#"))


def _bad(message: str) -> NoReturn:
    raise Refused("invalid", message)


def _plain_rule(rule: Any) -> Any:
    """Each day once, and nothing that is empty. The browser version leaves those out, and refuses a backup with null."""
    if not isinstance(rule, CalendarRule):
        return rule
    said = {f: getattr(rule, f) for f in rule.model_fields_set if getattr(rule, f) is not None}
    if rule.weekdays:
        said["weekdays"] = list(dict.fromkeys(rule.weekdays))
    if rule.month and rule.month.mode == "dates":
        said["month"] = rule.month.model_copy(update={"days": list(dict.fromkeys(rule.month.days))})
    return CalendarRule.model_construct(**said)


def check_draft(d: TaskDraft) -> TaskDraft:
    title = one_line(d.title)
    if not title:
        _bad("Give the task a name.")
    if length(title) > LIMITS["title"]:
        _bad("Keep the task name to 300 characters.")
    if length(d.notes) > LIMITS["notes"]:
        _bad("Keep notes to 10,000 characters.")
    steps = [Step(id=s.id, title=s.title.strip(SPACE)) for s in d.subtasks if s.title.strip(SPACE)]
    if len(steps) > LIMITS["steps"]:
        _bad("Keep a task to 200 steps.")
    if any(length(s.title) > LIMITS["step"] for s in steps):
        _bad("Keep each step to 500 characters.")
    if any(not 1 <= length(s.id) <= 200 for s in steps):
        _bad("Give each step an id of 1 to 200 characters.")
    tags = list(dict.fromkeys(filter(None, map(_tag, d.tags))))
    if len(tags) > LIMITS["tags"]:
        _bad("Keep a task to 12 tags.")
    if any(length(t) > LIMITS["tag"] for t in tags):
        _bad("Keep each tag to 60 characters.")
    if not is_zone(d.timezone):
        _bad("Choose a valid time zone.")
    if d.due_date and not is_date(d.due_date):
        _bad("Enter a valid date.")
    if d.due_time and not is_time(d.due_time):
        _bad("Enter a valid time.")
    if d.priority not in (0, 1, 2, 3) or d.effort not in RULES["rewards"]:
        _bad("Choose a listed priority and effort.")
    if d.recurrence and (problem := problem_with(d.recurrence)):
        _bad(problem)
    if d.recurrence and d.recurrence.start < "0100":
        # A date box takes "27" as the year 27, and dates that early do not repeat correctly.
        _bad("Enter the year in full, such as 2027.")
    dated = d.recurrence.start if d.recurrence else d.due_date or None
    if isinstance(d.reminder, Exact):
        if d.recurrence:
            _bad("A repeating task needs a reminder relative to its due date.")
        if not is_date(d.reminder.date) or not is_time(d.reminder.time):
            _bad("Enter a valid reminder date and time.")
    elif d.reminder and not dated:
        _bad("Add a due date before setting this reminder.")
    if isinstance(d.reminder, Before) and not 1 <= d.reminder.minutes <= 60 * 24 * 60:
        _bad("Set the reminder between 1 minute and 60 days before.")
    return d.model_copy(
        update={
            "title": title,
            "notes": d.notes.strip(SPACE),
            "due_date": dated,
            "due_time": (d.due_time or None) if dated else None,
            "tags": tags,
            "subtasks": steps,
            "recurrence": _plain_rule(d.recurrence),
        }
    )
