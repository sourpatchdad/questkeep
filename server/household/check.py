"""Whether everything stored still agrees with docs/INVARIANTS.md. It reads, and changes nothing.

The database refuses much of what could go wrong. This finds the rest: what
takes two tables, or a schedule, to see. It names ids and never what anyone wrote.
"""

from collections import defaultdict
from collections.abc import Iterator
from datetime import timedelta
from typing import Any
from uuid import UUID

from rules.contracts import RULES
from rules.dates import ISODate, is_date, is_time, local_parts
from rules.draft import SPACE, check_draft
from rules.errors import Refused
from rules.schedule import Settled, next_date, occurrence_key, opening_date
from rules.shapes import CalendarRule, TaskDraft

from . import clock, reminders
from .belongings import ITEMS, has_coat, known_appearance
from .models import (
    Character,
    Decoration,
    Equipment,
    InventoryItem,
    LedgerEntry,
    Membership,
    Occurrence,
    Reminder,
    SavedLook,
    Space,
    Task,
    TaskList,
)
from .reminders import assignee_of
from .tasks import FOR_ONE_DATE, RECORDED, draft_of, rule_of

type Only = dict[str, Any]
Kind = LedgerEntry.Kind
Status = Occurrence.Status
# Nowhere on earth is the day further along.
EARLIEST_MIDNIGHT = "Pacific/Kiritimati"
# A snooze is until tomorrow at most.
LONGEST_SNOOZE = timedelta(days=3)


def problems(space: UUID | None = None, person: UUID | None = None) -> list[str]:
    """In the whole database, or only in someone's own space and belongings. Name both of those or neither."""
    return list(_all({"space_id": space} if space else {}, {"person_id": person} if person else {}))


def _all(there: Only, whose: Only) -> Iterator[str]:
    yield from _spaces(there)
    members = set(Membership.objects.filter(**there).values_list("space_id", "person_id"))
    paid = Payments(whose)
    yield from paid.problems
    yield from _tasks(members, paid, there)
    yield from _belongings(whose)


def _spaces(there: Only) -> Iterator[str]:
    roles: dict[UUID, list[tuple[str, UUID]]] = defaultdict(list)
    for space_id, role, person_id in Membership.objects.filter(**there).values_list("space_id", "role", "person_id"):
        roles[space_id].append((role, person_id))
    off = _off(there)
    for space in Space.objects.filter(deleted_at=None, **({"pk": there["space_id"]} if there else {})):
        here = roles[space.pk]
        if [r for r, _ in here].count("owner") != 1:
            yield f"space {space.pk} needs exactly one owner"
        elif any(r == "owner" and (space.pk, p) in off for r, p in here):
            yield f"the account that owns space {space.pk} is off"
        if space.kind == "personal" and here != [("owner", space.personal_for_id)]:
            yield f"personal space {space.pk} does not belong to its person alone"
        if _blank(space.name):
            yield f"space {space.pk} has an empty name"
    for x in TaskList.objects.filter(**there):
        if _blank(x.name) or x.color not in RULES["listColors"] or x.icon not in RULES["listIcons"]:
            yield f"list {x.pk} holds something no form could have saved"


def _off(there: Only) -> set[tuple[UUID, UUID]]:
    """Who is in a shared space with an account that is off. A deleted space is put right when it comes back."""
    shared = Membership.objects.filter(person__is_active=False, space__deleted_at=None, **there).exclude(space__kind=Space.Kind.PERSONAL)
    return set(shared.values_list("space_id", "person_id"))


class Payments:
    """What each date was paid, and whether every return matches its payment."""

    def __init__(self, whose: Only) -> None:
        self.problems: list[str] = []
        self.standing: dict[UUID, list[LedgerEntry]] = defaultdict(list)
        self.times: dict[UUID, int] = defaultdict(int)
        entries = list(LedgerEntry.objects.filter(kind__in=[Kind.REWARD, Kind.REVERSAL], **whose))
        rewards = {e.pk: e for e in entries if e.kind == Kind.REWARD}
        amounts = [(r["coins"], r["xp"]) for r in RULES["rewards"].values()]
        returned = set()
        for e in entries:
            if e.kind == Kind.REWARD:
                if (e.coins, e.xp) not in amounts or not e.key.startswith(f"reward:{e.occurrence_id}:"):
                    self.problems.append(f"reward {e.pk} is not one a task pays")
                time = e.key.rpartition(":")[2]
                self.times[e.occurrence_id] = max(self.times[e.occurrence_id], int(time) if time.isdecimal() else 0)
                continue
            of = rewards.get(e.reverses_id)
            if not of or (of.coins, of.xp, of.person_id, of.occurrence_id) != (-e.coins, -e.xp, e.person_id, e.occurrence_id):
                self.problems.append(f"return {e.pk} does not match what it returns")
            returned.add(e.reverses_id)
        for e in rewards.values():
            if e.pk not in returned:
                self.standing[e.occurrence_id].append(e)


def _tasks(members: set[tuple[UUID, UUID]], paid: Payments, there: Only) -> Iterator[str]:
    ringing = {r.pk: r for r in Reminder.objects.filter(**there)}
    dates: dict[UUID, list[Occurrence]] = defaultdict(list)
    for o in Occurrence.objects.filter(**there):
        dates[o.task_id].append(o)
    here: dict[UUID, reminders.Here] = {}
    off = _off(there)
    for task in Task.objects.filter(**there):
        if task.space_id not in here:
            here[task.space_id] = reminders.people_in(task.space_id)
        its = {o.pk: o for o in dates.pop(task.pk, [])}
        about = [paid.standing.pop(o, []) for o in its], [ringing.pop(o, None) for o in its]
        try:
            yield from list(_task(task, its, *about, members, here[task.space_id]))
            for o in its.values():
                if o.status == Status.OPEN and (task.space_id, assignee_of(task, o)) in off:
                    yield f"date {o.pk} is assigned to an account that is off"
                if o.completions < paid.times[o.pk]:
                    yield f"date {o.pk} was finished more often than it says"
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
    here: reminders.Here,
) -> Iterator[str]:
    if not its:
        yield f"task {task.pk} has no dates at all"
        return
    if not _makes_sense(draft_of(task)):
        yield f"task {task.pk} holds something no form could have saved"
    if task.version < 1 or any(o.version < 1 for o in its.values()):
        yield f"task {task.pk} or one of its dates has a version that no change makes"
    if task.recurrence and task.due_date != task.recurrence["start"]:
        yield f"task {task.pk} starts on another day than its schedule"
    now_open = next((o for o in its.values() if o.status == Status.OPEN), None)
    if not now_open and _goes_on(task, list(its.values())):
        yield f"task {task.pk} should have an open date"
    for o, its_pay, rings in zip(its.values(), paid, ringing, strict=True):
        yield from _date(task, o, its, now_open, members, its_pay)
        yield from _ringing(task, o, rings, here)


def _makes_sense(wire: dict[str, Any]) -> bool:
    draft = TaskDraft.model_validate(wire)
    try:
        check_draft(draft)
    except Refused:
        return False
    return (draft.due_date is None or is_date(draft.due_date)) and (draft.due_time is None or is_time(draft.due_time))


def _one_date(task: Task, about: dict[str, Any]) -> bool:
    # The schedule and the reminder belong to the task, and may have changed since this date was settled.
    return _makes_sense({**draft_of(task), "recurrence": None, "reminder": None, **about})


def _latest_day(ms: int) -> ISODate:
    return local_parts(ms, EARLIEST_MIDNIGHT)[0]


def _goes_on(task: Task, its: list[Occurrence]) -> bool:
    """Whether the schedule has a date left to open.

    Which day it was depended on the zone of whoever settled the last date, and
    they may have moved since. A later day leaves fewer dates, so this takes the
    latest day it can have been anywhere, and in doubt says no.
    """
    rule, now = rule_of(task), [o for o in its if o.revision == task.revision]
    if not rule:
        return not now
    done = [Settled(o.scheduled_date, clock.to_ms(o.settled_at)) for o in its if o.settled_at]
    if not now:
        return opening_date(rule, done, _latest_day(clock.to_ms(clock.now())), EARLIEST_MIDNIGHT) is not None
    last = max(now, key=lambda o: o.position)
    if last.settled_at is None:
        return False
    earlier = {s.scheduled for s in done} if isinstance(rule, CalendarRule) else set()
    on = _latest_day(clock.to_ms(last.settled_at))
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
    if not _one_date(task, {"dueDate": o.due_date, "dueTime": o.due_time, **(o.override or {})}):
        yield f"date {o.pk} holds something no form could have saved"
    if o.status == Status.OPEN and not set(o.done_steps) <= {s["id"] for s in (o.override or {}).get("subtasks", task.subtasks)}:
        yield f"date {o.pk} has a finished step that is not on the task"
    if o.record is not None and not (o.record.keys() == RECORDED and _one_date(task, {f: o.record[f] for f in FOR_ONE_DATE})):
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


def _ringing(task: Task, o: Occurrence, had: Reminder | None, here: reminders.Here) -> Iterator[str]:
    want = reminders.wanted(task, o, here)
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
    if had.status == Reminder.Status.SCHEDULED and had.fire_at != had.due_at and had.fire_at > clock.now() + LONGEST_SNOOZE:
        yield f"the reminder for date {o.pk} waits longer than any snooze"


def _belongings(whose: Only) -> Iterator[str]:
    """Everything owned was bought, everything bought is still owned, and what is worn or placed fits where it is."""
    owned = set(InventoryItem.objects.filter(**whose).values_list("person_id", "item_id"))
    bought = set(LedgerEntry.objects.filter(kind=Kind.PURCHASE, **whose).values_list("person_id", "item_id"))
    for person_id, item_id in sorted(owned ^ bought, key=str):
        yield f"person {person_id} {'owns something never bought' if (person_id, item_id) in owned else 'is missing something they bought'}"
    for e in LedgerEntry.objects.filter(kind=Kind.PURCHASE, **whose):
        if e.key != f"purchase:{e.item_id}" or e.item_id not in ITEMS or not e.coins or not e.request_id:
            yield f"purchase {e.pk} is not one the shop makes"
    pets = [i for i, item in ITEMS.items() if item["slot"] == "pet"]
    for pk in InventoryItem.objects.filter(**whose).exclude(nickname=None).exclude(item_id__in=pets).values_list("pk", flat=True):
        yield f"belonging {pk} has a name and is not a pet"
    for i in InventoryItem.objects.filter(**whose):
        if _blank(i.nickname):
            yield f"belonging {i.pk} has an empty name"
        if i.item_id in ITEMS and not has_coat(ITEMS[i.item_id], i.coat):
            yield f"belonging {i.pk} has a coat it does not come in"
    worn: dict[UUID, dict[str, str]] = defaultdict(dict)
    for x in Equipment.objects.filter(**whose):
        worn[x.person_id][x.slot] = x.item_id
    for person_id, outfit in worn.items():
        if not _fits(outfit):
            yield f"person {person_id} wears something that does not go there"
    for d in Decoration.objects.filter(**whose):
        if ITEMS.get(d.item_id, {"slot": "?"})["slot"]:
            yield f"decoration {d.pk} does not belong in a garden"
    for c in Character.objects.filter(**whose):
        if _blank(c.name) or not (isinstance(c.appearance, dict) and known_appearance(c.appearance)):
            yield f"the character of person {c.pk} has a name or a look nobody could have chosen"
    for look in SavedLook.objects.filter(**{f"character__{f}": v for f, v in whose.items()}):
        items = look.items if isinstance(look.items, dict) else {"?": "?"}
        if _blank(look.name):
            yield f"look {look.pk} has an empty name"
        if not _fits(items) or not {(look.character_id, i) for i in items.values()} <= owned:
            yield f"look {look.pk} uses something that does not fit or is not owned"


def _blank(name: str | None) -> bool:
    return name is not None and not name.strip(SPACE)


def _fits(outfit: dict[str, Any]) -> bool:
    return all(
        isinstance(i, str) and i in ITEMS and ITEMS[i]["slot"] == slot and ITEMS[i]["alsoUses"] not in outfit for slot, i in outfit.items()
    )
