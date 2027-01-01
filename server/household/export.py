"""One person's own data as a backup file that the browser version opens.

Each field that goes in is named here, so a new column stays out until someone
adds it. Tasks in shared spaces stay out, because other people wrote them too.
"""

import hashlib
from datetime import UTC
from typing import Any
from uuid import UUID

from rules.contracts import RULES
from rules.dates import is_zone
from rules.draft import length, shorten
from rules.errors import Refused

from . import belongings, clock
from .lists import list_wire, space_wire
from .models import LedgerEntry, Occurrence, Person, Reminder, Space, Task, TaskList
from .reading import one_moment
from .tasks import date_wire, task_wire
from .writing import NO_SPACE

type Wire = dict[str, Any]
Kind = LedgerEntry.Kind

# The shape of the file, which is SCHEMA_VERSION in src/data/db.ts.
SCHEMA = 2
ABOUT = ("title", "notes", "priority", "tags", "effort", "assigneeId", "subtasks")
ALONE = {"role": "owner", "shareCharacter": False, "shareProgress": False}
SETTINGS = ("theme", "game", "reduceMotion", "allDayReminderTime")
SPACE = ("id", "name", "kind", "plain", "createdAt")
LIST = ("id", "workspaceId", "name", "color", "icon", "position")
TASK = (
    *ABOUT, "listId", "dueDate", "dueTime", "timezone", "reminder", "recurrence", "id", "workspaceId", "version", "revision",
    "createdBy", "createdAt", "updatedAt", "archivedAt", "deletedAt",
)  # fmt: skip
DATE = (
    "taskId", "workspaceId", "revision", "position", "version", "scheduledDate", "dueDate", "dueTime", "status", "doneSubtasks",
    "settledAt", "settledBy", "completions",
)  # fmt: skip
RECORD = (*ABOUT, "listId", "listName", "timezone", "settledByName")


def _only(fields: tuple[str, ...], row: Wire) -> Wire:
    return {f: row[f] for f in fields}


def _name(said: str | None) -> str | None:
    """A name from before both versions counted alike can be too long for the browser version."""
    return said and shorten(said, 40)


def _zone(said: str) -> str:
    """No browser knows "Factory", which keeps the same time as UTC."""
    return said if is_zone(said) else "UTC"


def _step(said: str) -> str:
    """The browser version takes ids of 1 to 200 characters. The same odd one gets the same plain one wherever it is."""
    return said if 1 <= length(said) <= 200 else f"step-{hashlib.sha256(said.encode()).hexdigest()[:32]}"


def _steps(row: Wire) -> Wire:
    return {**row, "subtasks": [{**s, "id": _step(s["id"])} for s in row["subtasks"]]} if "subtasks" in row else row


def _task(t: Task) -> Wire:
    row = _only(TASK, task_wire(t))
    if rule := row["recurrence"]:
        rule = {f: v for f, v in rule.items() if v is not None}
        if rule.get("weekdays"):
            rule["weekdays"] = list(dict.fromkeys(rule["weekdays"]))
        if (rule.get("month") or {}).get("days"):
            rule["month"] = {**rule["month"], "days": list(dict.fromkeys(rule["month"]["days"]))}
    return {**_steps(row), "recurrence": rule, "timezone": _zone(t.timezone)}


def _record(said: Wire) -> Wire:
    row = _only(RECORD, said)
    return {**_steps(row), "timezone": _zone(row["timezone"]), "settledByName": _name(row["settledByName"])}


def backup(actor: UUID) -> Wire:
    with one_moment():
        me, home = Person.objects.get(pk=actor), Space.objects.filter(personal_for=actor).first()
        if not home:
            raise Refused("not-found", NO_SPACE)
        now, mine = clock.now(), str(actor)
        tasks = {t.pk: t for t in Task.objects.filter(space=home).order_by("created_at", "pk")}
        dates = list(Occurrence.objects.filter(space=home).order_by("task_id", "revision", "position", "pk"))
        # The browser version names a date by its task and its place in the schedule, and finds the next one that way.
        ids = {o.pk: f"{o.task_id}@{o.key}" for o in dates}
        lists = TaskList.objects.filter(space=home).order_by("position", "pk")
        rings = Reminder.objects.filter(space=home, person=me).select_related("occurrence").order_by("due_at", "pk")
        settings = {**_only(SETTINGS, {**RULES["settings"], **me.settings}), "browserNotifications": False}
        stores = {
            "meta": [{"key": "app", "mode": "own", "actorId": mine, "schema": SCHEMA}],
            "users": [{"id": mine, "name": _name(me.name), "timezone": _zone(me.timezone), "settings": settings}],
            "workspaces": [_only(SPACE, space_wire(home))],
            "memberships": [{"id": f"{home.pk}:{mine}", "workspaceId": str(home.pk), "userId": mine, **ALONE}],
            "lists": [{**_only(LIST, list_wire(x)), "archivedAt": None} for x in lists],
            "tasks": [_task(t) for t in tasks.values()],
            "occurrences": [_date(tasks[o.task_id], o, me.timezone, ids) for o in dates],
            "reminders": [_reminder(r, ids) for r in rings],
            **_belongings(actor),
            "ledger": _ledger(actor, ids),
        }  # fmt: skip
        at = now.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        return {"app": "questkeep", "schema": SCHEMA, "exportedAt": at, "stores": stores}


def _date(task: Task, o: Occurrence, zone: str, ids: dict[UUID, str]) -> Wire:
    return {
        **_only(DATE, date_wire(task, o, zone)),
        "id": ids[o.pk],
        "successorId": ids.get(o.successor_id) if o.successor_id else None,
        "doneSubtasks": [_step(s) for s in o.done_steps],
        "override": o.override and _steps({f: v for f, v in o.override.items() if f in ABOUT}),
        "record": o.record and _record(o.record),
    }


def _reminder(r: Reminder, ids: dict[UUID, str]) -> Wire:
    return {
        "id": ids[r.occurrence_id], "taskId": str(r.occurrence.task_id), "workspaceId": str(r.space_id), "userId": str(r.person_id),
        "dueAt": clock.to_ms(r.due_at), "fireAt": clock.to_ms(r.fire_at), "status": r.status,
        "deliveredAt": None if r.delivered_at is None else clock.to_ms(r.delivered_at), "attempts": 0, "holdUntil": None,
    }  # fmt: skip


def _belongings(actor: UUID) -> Wire:
    has, who, mine = belongings.belongings(actor), belongings.character(actor), str(actor)
    fields = ("name", "pronouns", "appearance", "createdAt")
    looks = [_only(("id", "name", "items"), x) for x in who["looks"]] if who else []
    return {
        "characters": [{"userId": mine, **_only(fields, who), "looks": looks}] if who else [],
        "inventory": [
            {
                "id": f"{mine}:{i['itemId']}", "userId": mine, **_only(("itemId", "acquiredAt", "nickname"), i),
                # Only pets that come in several have one, and the browser version leaves it out for the rest.
                **({"coat": i["coat"]} if i["coat"] else {}),
            }
            for i in has["inventory"]
        ],
        "equipment": [{"id": f"{mine}:{slot}", "userId": mine, "slot": slot, "itemId": item} for slot, item in has["equipped"].items()],
        "decorations": [{"id": f"{mine}:{item}", "userId": mine, "itemId": item} for item in has["placed"]],
    }  # fmt: skip


def _ledger(actor: UUID, ids: dict[UUID, str]) -> list[Wire]:
    """Every entry with its day and amount, so the balance in the file is the balance here.

    Pay for tasks that stay out is split into rewards of the amounts that tasks pay. The browser version knows no other kind.
    """
    entries = list(LedgerEntry.objects.filter(person_id=actor).order_by("created_at", "pk"))
    returned = {e.reverses_id for e in entries if e.reverses_id}
    rows: list[Wire] = []

    def add(e: LedgerEntry, kind: str, coins: int, xp: int, key: str, occurrence: str | None = None) -> None:
        rows.append({
            "id": f"entry-{len(rows) + 1}", "userId": str(actor), "kind": kind, "coins": coins, "xp": xp, "key": key,
            "occurrenceId": occurrence, "itemId": e.item_id, "requestId": e.request_id, "use": e.use,
            "createdAt": clock.to_ms(e.created_at),
        })  # fmt: skip

    elsewhere = 0
    for e in entries:
        if e.kind == Kind.PURCHASE:
            add(e, e.kind, e.coins, e.xp, f"purchase:{actor}:{e.item_id}")
        elif e.occurrence_id in ids:
            what, _, rest = e.key.partition(":")
            add(e, e.kind, e.coins, e.xp, f"{what}:{ids[e.occurrence_id]}:{rest.rpartition(':')[2]}", ids[e.occurrence_id])
        elif e.kind != Kind.REVERSAL and e.pk not in returned:
            for coins, xp in _as_rewards(e.coins, e.xp):
                elsewhere += 1
                add(e, Kind.REWARD, coins, xp, f"reward:elsewhere@{elsewhere}:1", f"elsewhere@{elsewhere}")
    return rows


def _as_rewards(coins: int, xp: int) -> list[tuple[int, int]]:
    parts = []
    for pay in sorted(((r["coins"], r["xp"]) for r in RULES["rewards"].values()), reverse=True):
        while coins >= pay[0] and xp >= pay[1]:
            parts.append(pay)
            coins, xp = coins - pay[0], xp - pay[1]
    if coins or xp:
        raise ValueError("an amount that no tasks add up to")
    return parts
