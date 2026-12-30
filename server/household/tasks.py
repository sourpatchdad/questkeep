"""Adding, finishing, moving, and changing tasks. The same rules and words as src/services/tasks.ts."""

from dataclasses import dataclass
from typing import Any, Literal
from uuid import UUID, uuid4

from django.db import IntegrityError, transaction
from pydantic import TypeAdapter

from rules.dates import is_date, is_time, local_parts, to_instant
from rules.draft import check_draft
from rules.errors import Refused
from rules.permissions import Action, Role, holder_of, refusal
from rules.recurrence import How, first_date, same_rule
from rules.schedule import Settled, copy_date, next_date, occurrence_key, opening_date, settling_day
from rules.shapes import CalendarRule, Exact, Rule, Step, TaskDraft

from . import clock, ledger, reminders
from .models import Membership, Occurrence, Person, Reminder, Task, TaskList
from .reminders import SPEC, assignee_of
from .writing import Work, changing

type Wire = dict[str, Any]
type State = Literal["active", "archived", "deleted"]
Status = Occurrence.Status
RULE: TypeAdapter[Any] = TypeAdapter(Rule)

# What one date may change without touching the task it belongs to, by the app's names.
FOR_ONE_DATE = {f: f for f in ("title", "notes", "priority", "tags", "effort", "subtasks")} | {"assigneeId": "assignee_id"}
# What a settled date keeps of the task as it was.
RECORDED = {*FOR_ONE_DATE, "listId", "listName", "timezone", "settledByName"}
COPIED = (
    "list_id", "notes", "due_date", "due_time", "timezone", "reminder", "priority", "tags", "assignee_id", "effort", "recurrence",
)  # fmt: skip
NO_TASK = "That task no longer exists."
NO_DATE = "That date is no longer on the schedule."


@dataclass(frozen=True)
class Expected:
    """The versions a form was showing when the person pressed save."""

    task: int
    date: tuple[UUID, int] | None


@dataclass(frozen=True)
class Shown:
    """What the preview said: the date that would open, and where it falls for the viewer when that differs."""

    date: str | None
    here: tuple[str, str] | None = None


# Reading


def space_of_task(actor: UUID, task_id: UUID) -> UUID:
    found = (
        Task.objects.filter(pk=task_id, space__deleted_at=None, space__membership__person_id=actor)
        .values_list("space_id", flat=True)
        .first()
    )
    if not found:
        raise Refused("not-found", NO_TASK)
    return found


def space_of_date(actor: UUID, date_id: UUID) -> UUID:
    mine = Occurrence.objects.filter(pk=date_id, space__deleted_at=None, space__membership__person_id=actor)
    if not (found := mine.values_list("space_id", flat=True).first()):
        raise Refused("not-found", NO_DATE)
    return found


def rule_of(task: Task) -> Any:
    return RULE.validate_python(task.recurrence) if task.recurrence else None


def _id(value: UUID | None) -> str | None:
    return str(value) if value else None


def _moment(at: Any) -> int | None:
    return clock.to_ms(at) if at else None


def _here(zone: str, task_zone: str, day: str | None, time: str | None) -> tuple[str, str] | None:
    """The same moment on the viewer's own calendar and clock, or None when nothing needs converting."""
    if not day or not time or zone == task_zone:
        return None
    try:
        return local_parts(to_instant(day, time, task_zone), zone)
    except OverflowError:  # The first or last day there is.
        return None


def draft_of(task: Task) -> Wire:
    return {
        "title": task.title, "notes": task.notes, "listId": _id(task.list_id), "dueDate": task.due_date,
        "dueTime": task.due_time, "timezone": task.timezone, "reminder": task.reminder, "priority": task.priority, "tags": task.tags,
        "assigneeId": _id(task.assignee_id), "effort": task.effort, "subtasks": task.subtasks, "recurrence": task.recurrence,
    }  # fmt: skip


def task_wire(task: Task) -> Wire:
    return {
        **draft_of(task), "id": str(task.pk), "workspaceId": str(task.space_id), "version": task.version, "revision": task.revision,
        "createdBy": str(task.created_by_id), "createdAt": _moment(task.created_at), "updatedAt": _moment(task.updated_at),
        "archivedAt": _moment(task.archived_at), "deletedAt": _moment(task.deleted_at),
    }  # fmt: skip


def date_wire(task: Task, occ: Occurrence, zone: str) -> Wire:
    """One date as the app holds it. An open one also says when it is due and what that is for this viewer, so no device works it out."""
    is_open = occ.status == Status.OPEN
    here = _here(zone, task.timezone, occ.due_date, occ.due_time) if is_open else None
    due_at = to_instant(occ.due_date, occ.due_time, task.timezone) if is_open and occ.due_date and occ.due_time else None
    return {
        "id": str(occ.pk), "taskId": str(occ.task_id), "workspaceId": str(occ.space_id), "revision": occ.revision, "position": occ.position,
        "version": occ.version, "scheduledDate": occ.scheduled_date, "dueDate": occ.due_date, "dueTime": occ.due_time, "status": occ.status,
        "override": occ.override, "doneSubtasks": occ.done_steps, "settledAt": _moment(occ.settled_at), "settledBy": _id(occ.settled_by_id),
        "completions": occ.completions, "successorId": _id(occ.successor_id), "record": occ.record,
        "dueAt": due_at, "here": {"date": here[0], "time": here[1]} if here else None,
    }  # fmt: skip


def one(actor: UUID, task_id: UUID) -> Wire:
    """A task with every date it has, which the editor needs to preview a new schedule."""
    space_of_task(actor, task_id)
    task, zone = Task.objects.get(pk=task_id), Person.objects.get(pk=actor).timezone
    return {"task": task_wire(task), "dates": [date_wire(task, o, zone) for o in task.dates.order_by("revision", "position")]}


# What every change starts with


def _stale() -> Refused:
    return Refused("stale", "This task changed since you opened it.")


def _allow(action: Action, work: Work, role: str, task: Task, occ: Occurrence | None, whole: bool = False) -> None:
    held = assignee_of(task, occ) if occ else task.assignee_id
    who = holder_of(task.assignee_id, held) if whole else held
    known: Role = "owner" if role == "owner" else "admin" if role == "admin" else "member"
    no = refusal(
        action, me=work.actor, role=known, assignee=who, created_by=task.created_by_id, settled_by=occ.settled_by_id if occ else None
    )
    if no:
        raise Refused("conflict" if action == "claim" else "forbidden", no)


def _task(work: Work, task_id: UUID) -> tuple[Task, str]:
    """Read again now that the space is locked."""
    task = Task.objects.filter(pk=task_id, space_id__in=work.spaces).first()
    if not task:
        raise Refused("not-found", NO_TASK)
    return task, work.member(task.space_id).role


def _date(work: Work, date_id: UUID) -> tuple[Occurrence, Task, str]:
    occ = Occurrence.objects.filter(pk=date_id, space_id__in=work.spaces).first()
    if not occ:
        raise Refused("not-found", NO_DATE)
    return occ, *_task(work, occ.task_id)


def _open(work: Work, date_id: UUID, action: Action, version: int | None = None) -> tuple[Occurrence, Task]:
    """Everything that changes an unfinished date comes through here."""
    occ, task, role = _date(work, date_id)
    if occ.status != Status.OPEN:
        raise Refused("conflict", "That date is already finished.")
    if task.deleted_at or task.archived_at:
        raise Refused("conflict", "Restore this task first.")
    if version is not None and version != occ.version:
        raise _stale()
    _allow(action, work, role, task, occ)
    return occ, task


def _me(actor: UUID) -> Person:
    return Person.objects.get(pk=actor)


def _reference(value: str | None, message: str) -> UUID | None:
    if not value:
        return None
    try:
        return UUID(value)
    except ValueError:
        raise Refused("invalid", message) from None


def _references(space_id: UUID, draft: TaskDraft) -> tuple[UUID | None, UUID | None]:
    """A list and an assignee have to belong to the same space as the task."""
    no_list, no_person = "That list is not in this space.", "That person is not in this space."
    list_id, assignee_id = _reference(draft.list_id, no_list), _reference(draft.assignee_id, no_person)
    if list_id and not TaskList.objects.filter(pk=list_id, space_id=space_id).exists():
        raise Refused("invalid", no_list)
    if assignee_id and not Membership.objects.filter(space_id=space_id, person_id=assignee_id).exists():
        raise Refused("invalid", no_person)
    return list_id, assignee_id


def _fill(task: Task, draft: TaskDraft, references: tuple[UUID | None, UUID | None]) -> None:
    wire = draft.model_dump(mode="json", by_alias=True, exclude_none=False)
    task.title, task.notes, task.timezone = draft.title, draft.notes, draft.timezone
    task.due_date, task.due_time = draft.due_date, draft.due_time
    task.priority, task.effort, task.tags, task.subtasks = draft.priority, draft.effort, draft.tags, wire["subtasks"]
    task.reminder = draft.reminder.wire() if draft.reminder else None
    task.recurrence = draft.recurrence.wire() if draft.recurrence else None
    task.list_id, task.assignee_id = references


def _agree(shown: Shown, zone: str, task: Task, occ: Occurrence | None) -> None:
    """The preview has to match what is about to be saved. When it does not, nothing is, and the answer says what the server makes of it."""
    day = occ.due_date if occ else None
    here = _here(zone, task.timezone, day, occ.due_time if occ else None)
    if (shown.date, shown.here) != (day, here):
        raise Refused(
            "stale",
            "The dates came out differently than your screen showed. Check them, then save again.",
            shown={"date": day, "here": {"date": here[0], "time": here[1]} if here else None},
        )


# Opening, saving, and settling


def _make(task: Task, day: str | None, position: int) -> Occurrence:
    return Occurrence(
        task=task, space_id=task.space_id, key=occurrence_key(rule_of(task), task.revision, day, position), revision=task.revision,
        position=position, scheduled_date=day, due_date=day, due_time=task.due_time if day else None,
    )  # fmt: skip


def _first(task: Task) -> Occurrence:
    rule = rule_of(task)
    return _make(task, first_date(rule) if rule else task.due_date, 1)


def _open_date(task: Task, occ: Occurrence) -> None:
    occ.save(force_insert=True)
    reminders.sync(task, occ)


def _timing(task: Task, occ: Occurrence) -> object:
    """Everything a person can set that decides when a date's reminder rings. An all-day one follows the person's zone, not the task's."""
    exact = bool(task.reminder) and task.reminder["type"] == "exact"
    return [occ.due_date, occ.due_time, task.timezone if occ.due_time or exact else None, task.reminder]


def _steps(task: Task, occ: Occurrence) -> set[str]:
    return {s["id"] for s in (occ.override or {}).get("subtasks", task.subtasks)}


def _save_date(task: Task, occ: Occurrence, was: object) -> None:
    """`was` is the `_timing` from before the change."""
    kept = _steps(task, occ)
    occ.done_steps = [x for x in occ.done_steps if x in kept]
    occ.version += 1
    occ.save()
    reminders.sync(task, occ, retimed=was != _timing(task, occ))


def _save_task(task: Task) -> None:
    task.version += 1
    task.updated_at = clock.now()
    task.save()


def _drop(occ: Occurrence) -> None:
    """Only ever an open date. Its reminder goes with it."""
    if occ.status != Status.OPEN:
        raise RuntimeError("a settled date is never removed")
    occ.delete()


def _today(task: Task, person: Person) -> str:
    """The day that counts as today when this task is settled."""
    return settling_day(
        task.recurrence and task.recurrence["kind"], task.due_time, task.timezone, person.timezone, clock.to_ms(clock.now())
    )


def _settle(person: Person, task: Task, occ: Occurrence, how: How) -> Occurrence | None:
    """Close a date, keep a copy of the task as it was, and open the date that follows."""
    rule = rule_of(task)
    earlier = task.dates.values_list("scheduled_date", flat=True) if task.revision > 1 and isinstance(rule, CalendarRule) else ()
    day = next_date(rule, scheduled=occ.scheduled_date, on=_today(task, person), how=how, position=occ.position, taken=set(earlier))
    following = _make(task, day, occ.position + 1) if day else None
    current = {app: getattr(task, ours) for app, ours in FOR_ONE_DATE.items()} | (occ.override or {})
    occ.record = {
        **current, "assigneeId": _id(assignee_of(task, occ)), "listId": _id(task.list_id),
        "listName": task.list.name if task.list else None, "timezone": task.timezone, "settledByName": person.name,
    }  # fmt: skip
    occ.status, occ.settled_at, occ.settled_by = how, clock.now(), person
    occ.successor_id = following.pk if following else None
    occ.version += 1
    occ.save()
    Reminder.objects.filter(pk=occ.pk).delete()
    if following:
        _open_date(task, following)
    return following


# What people do


def create(actor: UUID, space_id: UUID, task_id: UUID, wanted: TaskDraft, shown: Shown) -> Wire:
    """Add a task. The app picks the id, so a repeated save finds the first one."""
    with changing(actor, spaces=[space_id]) as work:
        work.member(space_id)
        me = _me(actor)
        if earlier := Task.objects.filter(pk=task_id, space_id=space_id, created_by=me).first():
            return _saved(earlier, me.timezone)
        draft, now = check_draft(wanted), clock.now()
        task = Task(id=task_id, space_id=space_id, created_by=me, created_at=now, updated_at=now)
        _fill(task, draft, _references(space_id, draft))
        first = _first(task)
        _agree(shown, me.timezone, task, first)
        try:
            with transaction.atomic():
                task.save(force_insert=True)
        except IntegrityError:
            # Last of all, so nobody can ask about an id without adding a task to find out.
            raise Refused("conflict", "That task was already added somewhere else.") from None
        _open_date(task, first)
        return _saved(task, me.timezone, first)


def _saved(task: Task, zone: str, occ: Occurrence | None = None) -> Wire:
    occ = occ or task.dates.filter(status=Status.OPEN).first()
    return {"task": task_wire(task), "open": date_wire(task, occ, zone) if occ else None}


def update(actor: UUID, task_id: UUID, wanted: TaskDraft, scope: Literal["one", "series"], expect: Expected, shown: Shown | None) -> Wire:
    """Save edits. `one` changes only the open date. `series` changes the task and what is still open. Settled dates never change."""
    with changing(actor, spaces=[space_of_task(actor, task_id)]) as work:
        task, role = _task(work, task_id)
        me = _me(actor)
        now_open = task.dates.filter(status=Status.OPEN).first()
        if (expect.task, expect.date) != (task.version, now_open and (now_open.pk, now_open.version)):
            raise _stale()
        just_one = scope == "one" and task.recurrence is not None
        _allow("edit", work, role, task, now_open, whole=not just_one)
        after = _change_one(task, now_open, wanted) if just_one else _change_all(me, task, now_open, wanted, shown)
        if shown:
            _agree(shown, me.timezone, task, after)
        return {"task": task_wire(task), "open": date_wire(task, after, me.timezone) if after else None}


def _change_one(task: Task, occ: Occurrence | None, wanted: TaskDraft) -> Occurrence:
    if not occ:
        raise Refused("conflict", "That date is already finished.")
    was = _timing(task, occ)
    draft = check_draft(wanted.model_copy(update={"recurrence": None, "reminder": None}))
    if not draft.due_date:
        raise Refused("invalid", "A repeating task needs a date.")
    _, assignee_id = _references(task.space_id, draft)
    said, has = draft.model_dump(mode="json", by_alias=True), draft_of(task)
    said["assigneeId"] = _id(assignee_id)
    occ.override = {f: said[f] for f in FOR_ONE_DATE if said[f] != has[f]} or None
    occ.due_date, occ.due_time = draft.due_date, draft.due_time
    _save_date(task, occ, was)
    return occ


def _change_all(me: Person, task: Task, occ: Occurrence | None, wanted: TaskDraft, shown: Shown | None) -> Occurrence | None:
    draft = check_draft(wanted)
    references = _references(task.space_id, draft)
    before, old_rule, was = draft_of(task), rule_of(task), occ and _timing(task, occ)
    _fill(task, draft, references)
    after = draft_of(task)

    if same_rule(old_rule, draft.recurrence):
        _save_task(task)
        if not occ:
            return None
        # A field edited for every date replaces a change to this one. Its other changes stay.
        occ.override = {f: v for f, v in (occ.override or {}).items() if before[f] == after[f]} or None
        if not task.recurrence:
            occ.scheduled_date, occ.due_date, occ.due_time = task.due_date, task.due_date, task.due_time
        elif (before["dueTime"], before["timezone"]) != (after["dueTime"], after["timezone"]):
            occ.due_time = task.due_time
        _save_date(task, occ, was)
        return occ

    # The schedule itself changed: a new revision, a new open date, and everything settled as it was.
    task.revision += 1
    # Whoever had taken the open date keeps it, unless this edit names someone. A one-off keeps that on the task.
    # A form that turns repeats off shows who holds the date, so what it says is what is saved.
    held = (occ.override or {}) if occ and task.recurrence and before["assigneeId"] == after["assigneeId"] else {}
    _save_task(task)
    if occ:
        _drop(occ)
    if task.recurrence:
        settled = [
            Settled(day, clock.to_ms(at))
            for day, at in task.dates.exclude(status=Status.OPEN).values_list("scheduled_date", "settled_at")
            if at
        ]
        day = opening_date(rule_of(task), settled, _today(task, me), me.timezone)
    else:
        day = task.due_date
    first = _make(task, day, 1) if day or not task.recurrence else None
    if first and "assigneeId" in held:
        first.override = {"assigneeId": held["assigneeId"]}
    # Checked here and not only by the caller, because a new schedule must never be saved unseen.
    _agree(shown or Shown("not shown"), me.timezone, task, first)
    if first:
        _open_date(task, first)
    return first


def set_state(actor: UUID, task_id: UUID, state: State) -> Wire:
    """Archive, delete, or bring back. Deleting hides a task. Its history stays, and so does a snooze."""
    with changing(actor, spaces=[space_of_task(actor, task_id)]) as work:
        task, role = _task(work, task_id)
        occ = task.dates.filter(status=Status.OPEN).first()
        _allow("edit", work, role, task, occ, whole=True)
        now = clock.now()
        task.archived_at, task.deleted_at = now if state == "archived" else None, now if state == "deleted" else None
        _save_task(task)
        if occ and state == "active":
            reminders.sync(task, occ)
        return _saved(task, _me(actor).timezone)


def _shorten(text: str, units: int) -> str:
    """Counted as the browser counts, and never through the middle of an emoji."""
    return text.encode("utf-16-le")[: units * 2].decode("utf-16-le", "ignore")


def duplicate(actor: UUID, task_id: UUID) -> Wire:
    with changing(actor, spaces=[space_of_task(actor, task_id)]) as work:
        task, _ = _task(work, task_id)
        me, now = _me(actor), clock.now()
        copy = Task(
            space_id=task.space_id, title=f"{_shorten(task.title, 290)} (copy)", created_by=me, created_at=now, updated_at=now,
            subtasks=[Step(id=str(uuid4()), title=s["title"]).wire() for s in task.subtasks],
            **{f: getattr(task, f) for f in COPIED},
        )  # fmt: skip
        rule = rule_of(copy)
        first = _make(copy, copy_date(rule, _today(copy, me)) if rule else copy.due_date, 1)
        copy.save(force_insert=True)
        _open_date(copy, first)
        return _saved(copy, me.timezone, first)


def finish(actor: UUID, date_id: UUID, version: int) -> Wire:
    """Finish a date and pay for it once. Asking again changes nothing further."""
    with changing(actor, spaces=[space_of_date(actor, date_id)], people=[actor]) as work:
        status = _date(work, date_id)[0].status
        if status == Status.DONE:
            return {"changed": False, "reward": dict(ledger.NOTHING), "next": None}
        if status == Status.SKIPPED:
            raise Refused("conflict", "That date was skipped. Reopen it first.")
        occ, task = _open(work, date_id, "finish", version)
        me = work.people[actor]
        occ.completions += 1
        following = _settle(me, task, occ, "done")
        reward = ledger.pay(work, occ, (occ.record or {})["effort"])
        return {"changed": True, "reward": reward, "next": date_wire(task, following, me.timezone) if following else None}


def skip(actor: UUID, date_id: UUID, version: int) -> Wire:
    """Pass over one date of a repeating task. Nothing is paid, and the series carries on."""
    with changing(actor, spaces=[space_of_date(actor, date_id)]) as work:
        if _date(work, date_id)[0].status == Status.SKIPPED:
            return {"next": None}
        occ, task = _open(work, date_id, "finish", version)
        if not task.recurrence:
            raise Refused("invalid", "Only repeating tasks can be skipped.")
        me = _me(actor)
        following = _settle(me, task, occ, "skipped")
        return {"next": date_wire(task, following, me.timezone) if following else None}


def reopen(actor: UUID, date_id: UUID) -> Wire:
    """Undo a finish or a skip. A finish gives back exactly what it paid.

    Only the latest settled date of the current schedule can come back. Things
    bought since are kept, and a balance may go below zero.
    """
    with changing(actor, spaces=[space_of_date(actor, date_id)]) as work:
        occ, task, role = _date(work, date_id)
        if occ.status == Status.OPEN:
            return {"returned": dict(ledger.NOTHING)}
        _allow("reopen", work, role, task, occ)
        if task.deleted_at or task.archived_at:
            raise Refused("conflict", "Restore this task first.")
        if occ.revision == 0:
            raise Refused("conflict", "This was finished before Questkeep kept track of schedule changes, so it stays finished.")
        if occ.revision != task.revision:
            raise Refused("conflict", "This task has a new schedule, so older dates stay finished.")
        now_open = task.dates.filter(status=Status.OPEN).first()
        if (now_open and now_open.pk) != occ.successor_id:
            raise Refused("conflict", "A later date is already finished. Reopen that one first.")
        if now_open:
            _drop(now_open)
        returned = ledger.take_back(work, occ) if occ.status == Status.DONE else dict(ledger.NOTHING)
        # A one-off takes its date from the task, which may have been edited since. So does a time whose zone changed.
        if not task.recurrence:
            occ.scheduled_date, occ.due_date, occ.due_time = task.due_date, task.due_date, task.due_time
        elif occ.record and occ.record["timezone"] != task.timezone:
            occ.due_time = task.due_time
        _free_if_gone(task, occ)
        occ.status, occ.settled_at, occ.settled_by, occ.successor_id, occ.record = Status.OPEN, None, None, None, None
        # A step may have left the task since.
        occ.done_steps = [x for x in occ.done_steps if x in _steps(task, occ)]
        occ.version += 1
        occ.save()
        reminders.sync(task, occ, reopened=True)
        return {"returned": returned}


def _free_if_gone(task: Task, occ: Occurrence) -> None:
    """Whoever held it may have left the space since, or their account may be off. Then it is nobody's."""
    who, override = assignee_of(task, occ), dict(occ.override or {})
    gone = who is not None and not Membership.objects.filter(space_id=task.space_id, person_id=who, person__is_active=True).exists()
    if "assigneeId" not in override and not gone:
        return
    override.pop("assigneeId", None)
    if task.recurrence:
        if gone:
            occ.override = {**override, "assigneeId": None}
        return
    # A one-off keeps its assignee on the task.
    occ.override = override or None
    if task.assignee_id != (None if gone else who):
        task.assignee_id = None if gone else who
        _save_task(task)


def move(actor: UUID, date_id: UUID, day: str | None, time: str | None, version: int) -> Wire:
    """Move one date. The series keeps its own."""
    with changing(actor, spaces=[space_of_date(actor, date_id)]) as work:
        occ, task = _open(work, date_id, "edit", version)
        if day is not None and not is_date(day):
            raise Refused("invalid", "Enter a valid date.")
        if time is not None and not is_time(time):
            raise Refused("invalid", "Enter a valid time.")
        if day is None and task.recurrence:
            raise Refused("invalid", "A repeating task needs a date.")
        was = _timing(task, occ)
        occ.due_date, occ.due_time = day, time if day else None
        if not task.recurrence:
            occ.scheduled_date = task.due_date = day
            task.due_time = occ.due_time
            if not day and task.reminder and not isinstance(SPEC.validate_python(task.reminder), Exact):
                task.reminder = None
            _save_task(task)
        _save_date(task, occ, was)
        return _saved(task, _me(actor).timezone, occ)


def claim(actor: UUID, date_id: UUID, take: bool) -> Wire:
    """Take a shared task that is nobody's, or hand one back. For a repeating task this is about one date."""
    with changing(actor, spaces=[space_of_date(actor, date_id)]) as work:
        occ, task = _open(work, date_id, "claim" if take else "release")
        was = _timing(task, occ)
        if task.recurrence:
            occ.override = {**(occ.override or {}), "assigneeId": str(actor) if take else None}
        else:
            task.assignee_id = actor if take else None
            _save_task(task)
        _save_date(task, occ, was)
        return _saved(task, _me(actor).timezone, occ)


def set_step(actor: UUID, date_id: UUID, step: str, done: bool) -> Wire:
    """Says what the step should be, not "the other way round", so sending it twice changes nothing."""
    with changing(actor, spaces=[space_of_date(actor, date_id)]) as work:
        occ, task = _open(work, date_id, "finish")
        if step not in _steps(task, occ):
            raise Refused("not-found", "That step is no longer on this task.")
        if done != (step in occ.done_steps):
            occ.done_steps = [x for x in occ.done_steps if x != step] + ([step] if done else [])
            # Steps are not part of any form, so checking one does not make an open editor out of date.
            occ.save(update_fields=["done_steps"])
        return {"doneSubtasks": occ.done_steps}
