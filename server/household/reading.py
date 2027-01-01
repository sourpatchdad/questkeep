"""What a screen needs, read at one moment, and only what this person may see. Nothing here changes anything."""

import re
from collections import Counter
from collections.abc import Iterable, Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from django.db import connection, transaction
from django.db.models import Q

from rules.dates import add_within, local_parts
from rules.errors import Refused
from rules.permissions import refusal

from . import belongings, clock, reminders, sharing
from .lists import list_wire, space_wire
from .models import Membership, Occurrence, Person, ServerState, SpaceInvitation, Task, TaskList
from .reminders import assignee_of
from .tasks import date_wire, here, task_wire
from .writing import NO_SPACE

type Wire = dict[str, Any]
Status = Occurrence.Status
RECENT = timedelta(days=30)
EPOCH = datetime(1970, 1, 1, tzinfo=UTC)
MOMENT = timedelta(microseconds=1)
PAGE = 50


@contextmanager
def one_moment() -> Iterator[None]:
    """Coins, tasks, and the numbers that say how new they are all come from the same instant, whoever saves meanwhile."""
    if connection.in_atomic_block:  # Only in tests, which put everything they do in one transaction.
        yield
        return
    with transaction.atomic():
        with connection.cursor() as cursor:
            cursor.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        yield


def _mine(actor: UUID) -> list[Membership]:
    """Their own space first, then the others, oldest first."""
    found = Membership.objects.filter(person_id=actor, space__deleted_at=None).select_related("space")
    return sorted(found, key=lambda m: (m.space.kind != "personal", m.space.created_at, m.space_id))


def _today(zone: str) -> str:
    return local_parts(clock.to_ms(clock.now()), zone)[0]


def changes(actor: UUID) -> Wire:
    """Small and cheap, because every open screen asks every few seconds. A number that moved means there is something new."""
    with one_moment():
        me = Person.objects.get(pk=actor)
        return {
            "epoch": str(ServerState.objects.get().epoch),
            "now": clock.to_ms(clock.now()),
            "today": _today(me.timezone),
            "me": me.rev,
            "spaces": {str(m.space_id): m.space.rev for m in _mine(actor)},
            "due": [str(r.pk) for r in reminders.due(actor)],
        }


def state(actor: UUID, wanted: UUID | None) -> Wire:
    """Everything one screen shows. A space they cannot see answers like one that does not exist: with their own."""
    with one_moment():
        me, mine = Person.objects.get(pk=actor), _mine(actor)
        if not mine:
            raise Refused("not-found", NO_SPACE)
        chosen = next((m for m in mine if m.space_id == wanted), mine[0])
        waiting = _due_today(me, mine)
        return {
            "changes": changes(actor),
            "me": me,
            "character": belongings.character(actor),
            "belongings": belongings.belongings(actor),
            "spaces": [{**space_wire(m.space), "role": m.role, "dueToday": waiting[m.space_id]} for m in mine],
            "space": _space(me, chosen),
            "reminders": [_reminder(r) for r in reminders.due(actor)],
            "invitations": sharing.received(actor),
        }


def _due_today(me: Person, mine: list[Membership]) -> Counter[UUID]:
    """How many open dates this person could finish in each space that are due by the end of their day."""
    today, roles = _today(me.timezone), {m.space_id: m.role for m in mine}
    # Two zones can be more than a day apart, so read past today and then look at each on this person's calendar.
    near = add_within(today, 2, "day") or today
    rows = Occurrence.objects.filter(
        space_id__in=roles, status=Status.OPEN, due_date__lte=near, task__archived_at=None, task__deleted_at=None
    )
    count: Counter[UUID] = Counter()
    for o in rows.select_related("task"):
        shown = here(me.timezone, o.task.timezone, o.due_date, o.due_time)
        no = refusal(
            "finish", me=me.pk, role=roles[o.space_id], assignee=assignee_of(o.task, o), created_by=o.task.created_by_id, settled_by=None
        )
        count[o.space_id] += (shown[0] if shown else o.due_date) <= today and not no
    return count


def _space(me: Person, mine: Membership) -> Wire:
    """One space: its people, its lists, and its tasks with every open date and what was settled lately."""
    space_id = mine.space_id
    yesterday = add_within(_today(me.timezone), -1, "day") or ""
    here_now = Occurrence.objects.filter(space_id=space_id)
    # A later date that was finished early stays in, or the calendar would show it as still to come.
    dates = {
        o.pk: o
        for o in here_now.filter(
            Q(status=Status.OPEN) | Q(settled_at__gte=clock.now() - RECENT) | Q(scheduled_date__gte=yesterday)
        ).select_related("task")
    }
    # The pages for archived and deleted tasks show each one by its last date, however old that is.
    put_away = here_now.filter(~Q(task__archived_at=None) | ~Q(task__deleted_at=None), ~Q(status=Status.OPEN))
    for o in put_away.order_by("task_id", "-settled_at").distinct("task_id").select_related("task"):
        dates.setdefault(o.pk, o)
    # Only for those who may cancel one.
    waiting = SpaceInvitation.objects.none() if mine.role == "member" else SpaceInvitation.objects.filter(space_id=space_id)
    waiting = waiting.filter(expires_at__gt=clock.now()).order_by("created_at", "pk")
    members = [_member(m) for m in Membership.objects.filter(space_id=space_id).select_related("person").order_by("person__name", "pk")]
    return {
        "space": space_wire(mine.space),
        "me": _member(mine),
        "zone": me.timezone,
        "members": members,
        "invited": [sharing.sent_wire(x) for x in waiting],
        "lists": [list_wire(x) for x in TaskList.objects.filter(space_id=space_id).order_by("position", "pk")],
        **_joined(dates.values(), me.timezone),
    }


def _joined(dates: Iterable[Occurrence], zone: str) -> Wire:
    """Dates, and each of the tasks they belong to once."""
    dates = list(dates)
    tasks: dict[UUID, Task] = {o.task_id: o.task for o in dates}
    return {"tasks": [task_wire(t) for t in tasks.values()], "occurrences": [date_wire(tasks[o.task_id], o, zone) for o in dates]}


def _member(m: Membership) -> Wire:
    return {
        "userId": str(m.person_id), "name": m.person.name, "role": m.role, "active": m.person.is_active,
        "shareCharacter": m.share_character, "shareProgress": m.share_progress,
    }  # fmt: skip


def _reminder(r: Any) -> Wire:
    occ, task = r.occurrence, r.occurrence.task
    return {
        "id": str(r.pk), "taskId": str(task.pk), "workspaceId": str(r.space_id), "dueAt": clock.to_ms(r.due_at),
        "fireAt": clock.to_ms(r.fire_at), "title": (occ.override or {}).get("title", task.title), "workspaceName": r.space.name,
        "dueDate": occ.due_date, "dueTime": occ.due_time,
    }  # fmt: skip


def history(actor: UUID, space_id: UUID, before: str | None = None, query: str = "", list_id: UUID | None = None) -> Wire:
    """Settled dates, newest first, one page at a time.

    `before` is what the page before said. `list_id` is the list each was in that day.
    """
    with one_moment():
        if not Membership.objects.filter(space_id=space_id, person_id=actor, space__deleted_at=None).exists():
            raise Refused("not-found", NO_SPACE)
        rows = Occurrence.objects.filter(space_id=space_id).exclude(status=Status.OPEN).order_by("-settled_at", "-pk")
        if list_id:
            rows = rows.filter(record__listId=str(list_id))
        if before:
            at, last = _place(before)
            rows = rows.filter(Q(settled_at__lt=at) | Q(settled_at=at, pk__lt=last))
        words = query.lower().split()
        if words:
            names = {str(k): v for k, v in TaskList.objects.filter(space_id=space_id).values_list("pk", "name")}
            found = []
            for pk, record in rows.values_list("pk", "record").iterator(chunk_size=500):
                if all(w in _text(record, names) for w in words):
                    found.append(pk)
                    if len(found) > PAGE:
                        break
            rows = rows.filter(pk__in=found)
        page = list(rows.select_related("task")[: PAGE + 1])
        more, page = len(page) > PAGE, page[:PAGE]
        zone = Person.objects.get(pk=actor).timezone
        return {**_joined(page, zone), "before": f"{(page[-1].settled_at - EPOCH) // MOMENT}~{page[-1].pk}" if more else None}


def _place(before: str) -> tuple[datetime, UUID]:
    """Where a page ended: a moment in whole microseconds, and the date settled then."""
    found = re.fullmatch(r"([0-9]{1,17})~([0-9a-f-]{36})", before)
    try:
        if found:
            return EPOCH + int(found[1]) * MOMENT, UUID(found[2])
    except ValueError:
        pass
    raise Refused("invalid", "That request could not be read.")


def _text(record: Wire, names: dict[str, str]) -> str:
    """What a search looks through. The same words as `applyFilter` in src/domain/views.ts."""
    tags = " ".join(f"#{t}" for t in record["tags"])
    where = names.get(record["listId"] or "") or record["listName"] or ""
    return f"{record['title']} {record['notes']} {tags} {where} {' '.join(s['title'] for s in record['subtasks'])}".lower()
