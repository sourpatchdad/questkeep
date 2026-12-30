"""The server gives the answers the app gives, case by case, from contracts/cases."""

import json
from collections.abc import Callable
from typing import Any

import pytest
from pydantic import TypeAdapter, ValidationError

from rules import dates, draft, recurrence, schedule
from rules.contracts import FOLDER
from rules.errors import Refused
from rules.shapes import CalendarRule, Reminder, Rule, TaskDraft

type Case = dict[str, Any]


def _load(name: str) -> dict[str, list[Case]]:
    return json.loads((FOLDER / "cases" / f"{name}.json").read_text(encoding="utf-8"))


SCHEDULE, CLOCK, DRAFTS = _load("schedule"), _load("clock"), _load("drafts")
_rule = TypeAdapter[Any](Rule).validate_python
_reminder = TypeAdapter[Any](Reminder | None).validate_python


def _dates(c: Case) -> bool:
    rule = _rule(c["rule"])
    return recurrence.to_rrules(rule) == c["rrules"] and recurrence.calendar_dates(rule, c["limit"], c["from"], c["through"]) == c["dates"]


def _life(c: Case) -> bool:
    """A task lived through, then given a new schedule."""
    rule = _rule(c["rule"])
    day, position, settled = recurrence.first_date(rule), 1, []
    if c["first"] != {"id": f"t@{schedule.occurrence_key(rule, 1, day, 1)}", "date": day}:
        return False
    for step in c["steps"]:
        settled.append(schedule.Settled(day, step["settledAt"]))
        day = schedule.next_date(rule, scheduled=day, on=step["on"], how=step["how"], position=position)
        position += 1
        got = day and {"id": f"t@{schedule.occurrence_key(rule, 1, day, position)}", "date": day, "position": position}
        if got != step["next"]:
            return False
    change = c["change"]
    new, today = _rule(change["rule"]), change["today"]
    opens = schedule.opening_date(new, settled, today, c["zone"])
    after = None
    if opens:
        nine_before = dates.add_within(opens, -9, "day")
        taken = {s.scheduled for s in settled}
        found = schedule.next_date(new, scheduled=opens, on=nine_before, how="done", position=1, taken=taken)
        after = found and {"id": f"t@{schedule.occurrence_key(new, 2, found, 2)}", "date": found}
    return (opens, after, schedule.copy_date(new, today)) == (change["opens"], change["after"], change["copyOpens"])


def _instant(c: Case) -> bool:
    ms = dates.to_instant(c["date"], c["time"], c["zone"])
    return ms == c["ms"] and dates.local_parts(ms, c["zone"]) == (c["back"]["date"], c["back"]["time"])


def _reminder_at(c: Case) -> bool:
    due_time = c["dueTime"] if c["dueDate"] else None
    at = schedule.reminder_time(
        _reminder(c["reminder"]), c["dueDate"], due_time, task_zone=c["taskZone"], zone=c["zone"], all_day_time=c["allDayTime"]
    )
    return at == c["at"]


def _draft(c: Case) -> bool:
    try:
        saved = draft.check_draft(TaskDraft.model_validate(c["draft"]))
    except Refused as e:
        return (e.code, e.message, None) == ("invalid", c["problem"], c["saved"])
    return c["problem"] is None and saved.wire() == c["saved"]


def _settling(c: Case) -> bool:
    return schedule.settling_day(c["repeats"], c["dueTime"], c["taskZone"], c["zone"], c["now"]) == c["day"]


def _last_day(c: Case) -> bool:
    rule = _rule(c["rule"])
    answers = recurrence.problem_with(rule), recurrence.first_date(rule), recurrence.date_after(rule, "9999-12-31")
    return answers == (c["problem"], c["first"], c["after"])


GROUPS: dict[str, tuple[list[Case], Callable[[Case], bool]]] = {
    "dates": (SCHEDULE["dates"], _dates),
    "lives": (SCHEDULE["lives"], _life),
    "adding units": (SCHEDULE["adds"], lambda c: dates.add_within(c["date"], c["n"], c["unit"]) == c["to"]),
    "same rule": (SCHEDULE["same"], lambda c: recurrence.same_rule(_rule(c["a"]), _rule(c["b"])) == c["same"]),
    "refused rules": (SCHEDULE["refused"], lambda c: recurrence.problem_with(_rule(c["rule"])) == c["problem"]),
    "the last day": (SCHEDULE["lastDay"], _last_day),
    "instants": (CLOCK["instants"], _instant),
    "reminders": (CLOCK["reminders"], _reminder_at),
    "settling day": (CLOCK["settling"], _settling),
    "drafts": (DRAFTS["drafts"], _draft),
}


def _wrong(group: str) -> list[Case]:
    cases, agrees = GROUPS[group]
    return [c for c in cases if not agrees(c)]


@pytest.mark.parametrize("group", GROUPS)
def test_the_server_agrees_with_the_app(group: str) -> None:
    wrong = _wrong(group)
    assert not wrong, f"{len(wrong)} of {len(GROUPS[group][0])} differ. The first: {json.dumps(wrong[0])}"


def test_every_kind_of_case_is_run() -> None:
    assert len(GROUPS) == len(SCHEDULE) + len(CLOCK) + len(DRAFTS)
    assert all(cases for cases, _ in GROUPS.values())


@pytest.mark.parametrize("group", ["dates", "same rule", "refused rules", "the last day", "drafts"])
def test_clock_rules_cannot_change_what_is_saved(monkeypatch: pytest.MonkeyPatch, group: str) -> None:
    """A browser and a server with different clock rules still agree on a schedule, because working one out never reads them."""

    def no_clock_rules(name: str) -> None:
        raise AssertionError(f"looked up the clock rules of {name}")

    monkeypatch.setattr(dates, "ZoneInfo", no_clock_rules)
    assert not _wrong(group)


def test_a_request_cannot_carry_a_moment() -> None:
    """Only dates, wall-clock times, and a zone's name. A moment would hold the sender's clock rules inside it."""
    draft = {**DRAFTS["drafts"][0]["draft"], "recurrence": None, "reminder": None}
    for field, value in {"dueDate": 1_800_000_000_000, "dueTime": 540, "dueAt": "2027-01-05T15:00:00Z", "offset": -360}.items():
        with pytest.raises(ValidationError):
            TaskDraft.model_validate({**draft, field: value})
    with pytest.raises(ValidationError):
        TaskDraft.model_validate({**draft, "reminder": {"type": "exact", "date": "2027-01-05", "time": "09:00", "at": 1}})


@pytest.mark.parametrize("case", SCHEDULE["dates"][:300])
def test_a_rule_survives_being_read_and_written(case: Case) -> None:
    assert _rule(case["rule"]).wire() == case["rule"]


# The cases are only worth something if a wrong rule fails them. Each of these is a mistake a port could make.


def _week_starts_sunday(rule: CalendarRule) -> list[str]:
    return [line.replace("WKST=MO", "WKST=SU") for line in RIGHT_RRULES(rule)]


def _never_clamps(rule: CalendarRule) -> list[str]:
    return RIGHT_RRULES(rule.model_copy(update={"short_month": "skip"}))


def _anchors_early(rule: CalendarRule, start_from: str) -> str:
    return start_from


def _skipping_catches_up(rule: Any, **how: Any) -> str | None:
    return RIGHT_FOLLOWING(rule, **{**how, "how": "done"})


def _keeps_counting(rule: Any, **how: Any) -> str | None:
    return RIGHT_FOLLOWING(rule, **{**how, "position": 0})


def _second_of_two(day: str, time: str, zone: str) -> int:
    at = dates.datetime.fromisoformat(f"{day}T{time}").replace(tzinfo=dates.ZoneInfo(zone), fold=1)
    return (at - dates.EPOCH) // dates.MILLISECOND


RIGHT_RRULES, RIGHT_FOLLOWING = recurrence.to_rrules, recurrence.following_date


@pytest.mark.parametrize(
    ("module", "name", "mistake", "group"),
    [
        (recurrence, "to_rrules", _week_starts_sunday, "dates"),
        (recurrence, "to_rrules", _never_clamps, "dates"),
        (recurrence, "_anchor_near", _anchors_early, "dates"),
        (schedule, "following_date", _skipping_catches_up, "lives"),
        (schedule, "following_date", _keeps_counting, "lives"),
        (schedule, "date_after", lambda rule, day: None, "lives"),
        (dates, "to_instant", _second_of_two, "instants"),
        (schedule, "to_instant", _second_of_two, "reminders"),
        (draft, "_length", len, "drafts"),
        (draft, "SPACE", " \t\n", "drafts"),
    ],
)
def test_a_mistake_is_caught(monkeypatch: pytest.MonkeyPatch, module: Any, name: str, mistake: Any, group: str) -> None:
    monkeypatch.setattr(module, name, mistake)
    assert _wrong(group)
