"""Whether everything stored still agrees with docs/INVARIANTS.md. It reads, and changes nothing.

The database refuses much of what could go wrong. This finds the rest: what
takes two tables, or a schedule, to see. It names ids and never what anyone wrote.
"""

from collections import defaultdict
from collections.abc import Iterator
from typing import Any
from uuid import UUID

from rules.contracts import RULES
from rules.dates import add_within, is_date, is_time, is_zone, local_parts
from rules.schedule import Settled, next_date, occurrence_key, opening_date
from rules.shapes import CalendarRule, TaskDraft

from . import clock, reminders
from .models import LedgerEntry, Membership, Occurrence, Reminder, Space, Task
from .reminders import assignee_of
from .tasks import FOR_ONE_DATE, RECORDED, draft_of, rule_of

Kind = LedgerEntry.Kind
Status = Occurrence.Status


def problems() -> list[str]:
    return list(_all())


def _all() -> Iterator[str]:
    yield from _spaces()
    members = set(Membership.objects.values_list("space_id", "person_id"))
    paid = Payments()
    yield from paid.problems
    yield from _tasks(members, paid)


def _spaces() -> Iterator[str]:
    roles: dict[UUID, list[tuple[str, UUID]]] = defaultdict(list)
    for space_id, role, person_id in Membership.objects.values_list("space_id", "role", "person_id"):
        roles[space_id].append((role, person_id))
    for space in Space.objects.filter(deleted_at=None):
        here = roles[space.pk]
        if [r for r, _ in here].count("owner") != 1:
            yield f"space {space.pk} needs exactly one owner"
        if space.kind == "personal" and here != [("owner", space.personal_for_id)]:
            yield f"personal space {space.pk} does not belong to its person alone"


class Payments:
    """What each date was paid, and whether every return matches its payment."""

    def __init__(self) -> None:
        self.problems: list[str] = []
        self.standing: dict[UUID, list[LedgerEntry]] = defaultdict(list)
        entries = list(LedgerEntry.objects.filter(kind__in=[Kind.REWARD, Kind.REVERSAL]))
        rewards = {e.pk: e for e in entries if e.kind == Kind.REWARD}
        amounts = [(r["coins"], r["xp"]) for r in RULES["rewards"].values()]
        returned = set()
        for e in entries:
            if e.kind == Kind.REWARD:
                if (e.coins, e.xp) not in amounts or not e.key.startswith(f"reward:{e.occurrence_id}:"):
                    self.problems.append(f"reward {e.pk} is not one a task pays")
                continue
            of = rewards.get(e.reverses_id)
            if not of or (of.coins, of.xp, of.person_id, of.occurrence_id) != (-e.coins, -e.xp, e.person_id, e.occurrence_id):
                self.problems.append(f"return {e.pk} does not match what it returns")
            returned.add(e.reverses_id)
        for e in rewards.values():
            if e.pk not in returned:
                self.standing[e.occurrence_id].append(e)


def _tasks(members: set[tuple[UUID, UUID]], paid: Payments) -> Iterator[str]:
    ringing = {r.pk: r for r in Reminder.objects.all()}
    dates: dict[UUID, list[Occurrence]] = defaultdict(list)
    for o in Occurrence.objects.all():
        dates[o.task_id].append(o)
    for task in Task.objects.all():
        its = {o.pk: o for o in dates.pop(task.pk, [])}
        about = [paid.standing.pop(o, []) for o in its], [ringing.pop(o, None) for o in its]
        try:
            yield from list(_task(task, its, *about, members))
        except Exception:  # Whatever is wrong with it, say which task, and go on to the next. The reason could quote what someone wrote.
            yield f"task {task.pk} or one of its dates holds something that cannot be read"
    for left in paid.standing:
        yield f"a payment stands for date {left}, which is gone"
    for lost in ringing:
        yield f"reminder {lost} belongs to nothing"


def _task(
    task: Task,
    its: dict[UUID, Occurrence],
    paid: list[list[LedgerEntry]],
    ringing: list[Reminder | None],
    members: set[tuple[UUID, UUID]],
) -> Iterator[str]:
    if not its:
        yield f"task {task.pk} has no dates at all"
        return
    if not _makes_sense(draft_of(task)):
        yield f"task {task.pk} holds something no form could have saved"
    if task.recurrence and task.due_date != task.recurrence["start"]:
        yield f"task {task.pk} starts on another day than its schedule"
    now_open = next((o for o in its.values() if o.status == Status.OPEN), None)
    if not now_open and _goes_on(task, list(its.values())):
        yield f"task {task.pk} should have an open date"
    for o, its_pay, rings in zip(its.values(), paid, ringing, strict=True):
        yield from _date(task, o, its, now_open, members, its_pay)
        yield from _ringing(task, o, rings)


def _makes_sense(wire: dict[str, Any]) -> bool:
    draft = TaskDraft.model_validate(wire)
    return (
        bool(draft.title)
        and draft.effort in RULES["rewards"]
        and 0 <= draft.priority <= 3
        and is_zone(draft.timezone)
        and (draft.due_date is None or is_date(draft.due_date))
        and (draft.due_time is None or is_time(draft.due_time))
    )


def _goes_on(task: Task, its: list[Occurrence]) -> bool:
    """Whether the schedule has a date left to open. When in doubt about someone's midnight, it says no."""
    rule, now = rule_of(task), [o for o in its if o.revision == task.revision]
    if not rule:
        return not now
    done = [Settled(o.scheduled_date, clock.to_ms(o.settled_at)) for o in its if o.settled_at]
    if not now:
        return opening_date(rule, done, local_parts(clock.to_ms(clock.now()), task.timezone)[0], task.timezone) is not None
    last = max(now, key=lambda o: o.position)
    if last.settled_at is None:
        return False
    day = add_within(local_parts(clock.to_ms(last.settled_at), task.timezone)[0], 1, "day")
    earlier = {s.scheduled for s in done} if isinstance(rule, CalendarRule) else set()
    on = day or last.scheduled_date or ""
    return next_date(rule, scheduled=last.scheduled_date, on=on, how="done", position=last.position, taken=earlier) is not None


def _date(
    task: Task,
    o: Occurrence,
    its: dict[UUID, Occurrence],
    now_open: Occurrence | None,
    members: set[tuple[UUID, UUID]],
    paid: list[LedgerEntry],
) -> Iterator[str]:
    if o.revision > task.revision:
        yield f"date {o.pk} comes from a schedule that does not exist yet"
    if o.revision == task.revision and o.key != occurrence_key(rule_of(task), o.revision, o.scheduled_date, o.position):
        yield f"date {o.pk} is not one its schedule makes"
    if not _makes_sense({**draft_of(task), "dueDate": o.due_date, "dueTime": o.due_time, **(o.override or {})}):
        yield f"date {o.pk} holds something no form could have saved"
    if o.status == Status.OPEN and not set(o.done_steps) <= {s["id"] for s in (o.override or {}).get("subtasks", task.subtasks)}:
        yield f"date {o.pk} has a finished step that is not on the task"
    if o.record is not None and not (
        o.record.keys() == RECORDED and _makes_sense({**draft_of(task), **{f: o.record[f] for f in FOR_ONE_DATE}})
    ):
        yield f"date {o.pk} has a record that is not whole"
    due = [(o.settled_by_id, f"reward:{o.pk}:{o.completions}")] if o.status == Status.DONE else []
    if [(e.person_id, e.key) for e in paid] != due:
        yield f"the payment for date {o.pk} does not match its history"
    elif paid and o.record and (paid[0].coins, paid[0].xp) != tuple(RULES["rewards"][o.record["effort"]].values()):
        yield f"date {o.pk} was paid another amount than its effort"
    if o.status == Status.OPEN:
        if o.revision != task.revision:
            yield f"open date {o.pk} is from an old schedule"
        who = assignee_of(task, o)
        if who and (task.space_id, who) not in members:
            yield f"date {o.pk} is assigned to someone outside its space"
    elif o.revision == task.revision:
        follows = its.get(o.successor_id) if o.successor_id else None
        if o.successor_id and not follows:
            yield f"what followed date {o.pk} is missing"
        if follows and follows.position != o.position + 1:
            yield f"what followed date {o.pk} is out of place"
        if not o.successor_id and now_open:
            yield f"date {o.pk} was the last one, and another is open"


def _ringing(task: Task, o: Occurrence, had: Reminder | None) -> Iterator[str]:
    want = reminders.wanted(task, o)
    if not want or not had:
        # An archived task's reminder is worked out again when it comes back.
        if had:
            yield f"date {o.pk} has a reminder it should not have"
        elif want and not (task.archived_at or task.deleted_at):
            yield f"date {o.pk} is missing its reminder"
        return
    who, due_at = want
    if had.person_id != who.pk:
        yield f"the reminder for date {o.pk} goes to the wrong person"
    # One that was snoozed, dismissed, or already rang keeps the clock rules it had.
    untouched = had.status == Reminder.Status.SCHEDULED and had.delivered_at is None and had.fire_at == had.due_at
    if had.due_at != due_at and untouched and had.due_at > clock.now():
        yield f"the reminder for date {o.pk} rings at the wrong moment"
