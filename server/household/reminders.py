"""When a date's reminder rings, and for whom. The same rules as src/services/reminders.ts."""

from collections.abc import Iterable
from datetime import datetime, timedelta
from typing import Any, Literal
from uuid import UUID

import tzdata
from django.db import transaction
from django.db.models import F, Q
from pydantic import TypeAdapter

from rules.contracts import RULES
from rules.dates import add_within, local_parts, to_instant
from rules.errors import Refused
from rules.schedule import reminder_time
from rules.shapes import Reminder as Spec

from . import clock
from .models import Membership, Occurrence, Person, Reminder, ServerState, Space, Task
from .writing import changing

type How = Literal["ten-minutes", "hour", "tomorrow"]
Status = Reminder.Status
SPEC: TypeAdapter[Any] = TypeAdapter(Spec)
LONG_PAST = timedelta(days=1)


def all_day_time(person: Person) -> str:
    chosen: str = {**RULES["settings"], **person.settings}["allDayReminderTime"]
    return chosen


def assignee_of(task: Task, occ: Occurrence) -> UUID | None:
    """Who a date is assigned to. A change to the one date comes first."""
    if occ.override and "assigneeId" in occ.override:
        chosen = occ.override["assigneeId"]
        return UUID(chosen) if chosen else None
    return task.assignee_id


type Here = dict[UUID, Membership]


def people_in(space_id: UUID) -> Here:
    """Whom a reminder can go to. An account that is off hears nothing in a shared space. Its own space waits for it."""
    found = Membership.objects.filter(Q(person__is_active=True) | Q(space__kind="personal"), space_id=space_id)
    return {m.person_id: m for m in found.select_related("person")}


def _recipient(task: Task, occ: Occurrence, here: Here) -> Person | None:
    """Its assignee, or whoever added it. If they have left the space, its owner."""
    owner = next((m.person_id for m in here.values() if m.role == "owner"), None)
    return next((here[x].person for x in (assignee_of(task, occ), task.created_by_id, owner) if x in here), None)


def _moment(task: Task, occ: Occurrence, who: Person) -> datetime | None:
    due = reminder_time(
        SPEC.validate_python(task.reminder),
        occ.due_date,
        occ.due_time,
        task_zone=task.timezone,
        zone=who.timezone,
        all_day_time=all_day_time(who),
    )
    return None if due is None else clock.from_ms(due)


def wanted(task: Task, occ: Occurrence, here: Here | None = None) -> tuple[Person, datetime] | None:
    """The reminder this date should have, if any. `here` saves a look at who is in the space, for work on many dates."""
    if occ.status != Occurrence.Status.OPEN or not task.reminder:
        return None
    who = _recipient(task, occ, people_in(task.space_id) if here is None else here)
    due_at = who and _moment(task, occ, who)
    return (who, due_at) if who and due_at else None


def sync(
    task: Task, occ: Occurrence, *, reopened: bool = False, keep_rung: bool = False, retimed: bool = False, here: Here | None = None
) -> None:
    """Bring one date's reminder in line with its task. Call it with the space locked.

    When it would still go to the same person at the same moment, the stored one
    stays, with its snooze or dismissal. With `keep_rung`, so does one that
    already rang. With `retimed`, someone just gave the date this moment, so if
    it is still ahead it rings.
    """
    want = wanted(task, occ, here)
    had = Reminder.objects.filter(pk=occ.pk).first()
    if not want:
        if had:
            had.delete()
        return
    (who, due_at), now = want, clock.now()
    same_person = had is not None and had.person_id == who.pk
    if had and same_person and had.due_at == due_at and not (retimed and due_at > now):
        return
    if had and same_person and keep_rung and _rang(had, now):
        had.due_at = due_at
        had.save(update_fields=["due_at"])
        return
    # One whose moment has long passed stays quiet instead of ringing late.
    late = due_at < now - LONG_PAST
    Reminder.objects.update_or_create(
        occurrence=occ,
        defaults={
            "space_id": task.space_id,
            "person": who,
            "due_at": due_at,
            "fire_at": due_at,
            "status": Status.DISMISSED if late else Status.SCHEDULED,
            # Undoing a finished task brings its reminder back to the list without a second notification.
            "delivered_at": now if reopened and not late and due_at <= now else None,
        },
    )


def _rang(r: Reminder, now: datetime) -> bool:
    """A snooze or a dismissal shows that it did, even when a change of settings moved its moment ahead since."""
    return r.due_at <= now or r.fire_at != r.due_at or r.status == Status.DISMISSED or r.delivered_at is not None


def refresh(person_id: UUID) -> None:
    """Their zone or their hour for all-day reminders changed. Call it with every space of theirs locked."""
    for r in Reminder.objects.filter(person_id=person_id).select_related("occurrence__task"):
        sync(r.occurrence.task, r.occurrence, keep_rung=True)


def settle(space_id: UUID, without: UUID | None = None) -> None:
    """Someone came, went, or became the owner, so a reminder may be for someone else now. Call it with the space locked.

    `without` is a person who is about to leave.
    """
    here = {k: v for k, v in people_in(space_id).items() if k != without}
    dates = Occurrence.objects.filter(space_id=space_id, status="open", task__reminder__isnull=False)
    for o in dates.filter(task__archived_at=None, task__deleted_at=None).select_related("task"):
        sync(o.task, o, keep_rung=True, here=here)
    # An archived task's reminder is worked out again when it comes back.
    Reminder.objects.filter(space_id=space_id).exclude(person_id__in=here).delete()


def _mine(actor: UUID, date_id: UUID) -> UUID:
    found = Reminder.objects.filter(pk=date_id, person_id=actor, space__deleted_at=None).values_list("space_id", flat=True).first()
    if not found:
        raise Refused("not-found", "That reminder is gone.")
    return found


def space_of(actor: UUID, date_id: UUID) -> UUID:
    return _mine(actor, date_id)


def snooze(actor: UUID, date_id: UUID, how: How) -> None:
    with changing(actor, spaces=[_mine(actor, date_id)]):
        _mine(actor, date_id)
        now, me = clock.now(), Person.objects.get(pk=actor)
        if how == "tomorrow":
            tomorrow = add_within(local_parts(clock.to_ms(now), me.timezone)[0], 1, "day")
            fire_at = clock.from_ms(to_instant(tomorrow or "", all_day_time(me), me.timezone))
        else:
            fire_at = now + timedelta(minutes=10 if how == "ten-minutes" else 60)
        Reminder.objects.filter(pk=date_id).update(status=Status.SCHEDULED, fire_at=fire_at, delivered_at=None)


def dismiss(actor: UUID, date_id: UUID) -> None:
    with changing(actor, spaces=[_mine(actor, date_id)]):
        _mine(actor, date_id)
        Reminder.objects.filter(pk=date_id).update(status=Status.DISMISSED)


def due(actor: UUID) -> Iterable[Reminder]:
    """Those whose time has come and that still wait on this person."""
    return (
        Reminder.objects.filter(person_id=actor, status=Status.SCHEDULED, fire_at__lte=clock.now(), space__deleted_at=None)
        .filter(space__membership__person_id=actor, occurrence__status="open")
        .filter(occurrence__task__archived_at=None, occurrence__task__deleted_at=None)
        .select_related("occurrence__task", "space")
        .order_by("-fire_at")
    )


def follow_clock_rules() -> int:
    """After an upgrade brings new clock rules, work out again when each waiting reminder rings. Says how many moved.

    Dates, times, and zones stay as written. A snooze keeps the moment the person
    picked, and one that already rang is left alone.
    """
    with transaction.atomic():
        state = ServerState.objects.select_for_update().get()
        if state.clock_rules == tzdata.IANA_VERSION:
            return 0
        # The version before this one may still be answering. Its changes finish first, and later ones wait.
        list(Space.objects.select_for_update().order_by("pk"))
        moved = 0
        waiting = Reminder.objects.select_for_update(of=("self",)).filter(
            status=Status.SCHEDULED, delivered_at=None, due_at=F("fire_at"), due_at__gt=clock.now()
        )
        for r in waiting.select_related("occurrence__task", "person"):
            due_at = _moment(r.occurrence.task, r.occurrence, r.person)
            if due_at and due_at != r.due_at:
                r.due_at = r.fire_at = due_at
                r.save(update_fields=["due_at", "fire_at"])
                moved += 1
        state.clock_rules = tzdata.IANA_VERSION
        state.save(update_fields=["clock_rules"])
        return moved
