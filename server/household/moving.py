"""Bringing someone's own space over from the browser version.

The app reads the backup file, brings it up to date, and sends the person's own
space. Anyone can edit a file, so nothing in it is taken on trust: every record
gets a new id, every field is checked as if it had been typed into a form, and
at the end `check.problems` reads what was stored. Either all of it stays or none.
"""

import json
import logging
from collections import defaultdict
from datetime import datetime, timedelta
from typing import Annotated, Any, Literal
from uuid import UUID, uuid4

from django.db import connection, transaction
from pydantic import Field
from pydantic.alias_generators import to_camel

from rules.contracts import RULES
from rules.dates import is_date, is_time, is_zone
from rules.draft import LIMITS, check_draft, shorten
from rules.errors import Refused
from rules.schedule import occurrence_key
from rules.shapes import Many, SettingsChange, Shape, Step, TaskDraft, Text

from . import check, clock, ledger, reminders
from .belongings import ITEMS, MOST_LOOKS, clean, has_coat, known_appearance
from .lists import _checked as checked_list
from .models import (
    Character,
    Decoration,
    Equipment,
    InventoryItem,
    LedgerEntry,
    Occurrence,
    Person,
    Reminder,
    SavedLook,
    Space,
    Task,
    TaskList,
)
from .tasks import FOR_ONE_DATE, rule_of
from .tasks import _fill as fill
from .writing import changing

log = logging.getLogger("questkeep")
UNKNOWN = "That backup holds something this server does not know. Nothing was changed."
Kind = LedgerEntry.Kind
Status = Occurrence.Status

Id = Annotated[Text, Field(min_length=1, max_length=200)]
Count = Annotated[int, Field(ge=0, le=2**31 - 1)]
Moment = Annotated[int, Field(ge=0, le=10**15)]
# A reminder for a date typed as the year 27 rings long before 1970.
Ringing = Annotated[int, Field(ge=-(10**15), le=10**15)]
Coins = Annotated[int, Field(ge=-(10**6), le=10**6)]


class List(Shape):
    id: Id
    name: Text
    color: Text
    icon: Text
    position: Count


class OldTask(Shape):
    id: Id
    version: Count
    revision: Count
    created_at: Moment
    updated_at: Moment
    archived_at: Moment | None
    deleted_at: Moment | None
    draft: TaskDraft


class ForOneDate(Shape):
    title: Text = ""
    notes: Text = ""
    priority: int = 0
    tags: Many[Text] = Field(default_factory=list)
    effort: Text = ""
    assignee_id: Text | None = None
    subtasks: Many[Step] = Field(default_factory=list)


class Record(Shape):
    title: Text
    notes: Text
    priority: int
    tags: Many[Text]
    effort: Text
    assignee_id: Text | None
    subtasks: Many[Step]
    list_id: Text | None
    list_name: Annotated[Text, Field(max_length=40)] | None
    timezone: Text
    settled_by_name: Annotated[Text, Field(max_length=40)]
    approximate: bool


class OldDate(Shape):
    id: Id
    task_id: Id
    revision: Count
    position: Count
    version: Count
    scheduled_date: Text | None
    due_date: Text | None
    due_time: Text | None
    status: Literal["open", "done", "skipped"]
    override: ForOneDate | None
    done_subtasks: Many[Text]
    settled_at: Moment | None
    settled_by: Id | None
    completions: Count
    successor_id: Id | None
    record: Record | None


class OldReminder(Shape):
    id: Id
    due_at: Ringing
    fire_at: Ringing
    status: Literal["scheduled", "dismissed"]
    delivered_at: Moment | None


class OldLook(Shape):
    name: Text
    items: dict[Text, Text | None]


class OldCharacter(Shape):
    name: Text
    pronouns: Text
    appearance: dict[Text, Text]
    created_at: Moment
    looks: Annotated[list[OldLook], Field(max_length=MOST_LOOKS)]


class OldItem(Shape):
    item_id: Id
    acquired_at: Moment
    nickname: Text | None
    coat: Text | None


class OldEntry(Shape):
    id: Id
    kind: Literal["task-reward", "task-reversal", "purchase"]
    coins: Coins
    xp: Coins
    key: Annotated[Text, Field(max_length=500)]
    occurrence_id: Id | None
    item_id: Id | None
    request_id: Id | None
    use: bool | None
    created_at: Moment


class Moving(Shape):
    """What the app takes out of a backup file. src/remote/moving.ts makes it."""

    me: Id
    name: Text
    plain: bool
    settings: SettingsChange
    lists: Many[List]
    tasks: Many[OldTask]
    dates: Many[OldDate]
    reminders: Many[OldReminder]
    character: OldCharacter | None
    inventory: Many[OldItem]
    equipped: dict[Text, Text]
    placed: Many[Text]
    ledger: Many[OldEntry]


# The only names that may be logged when a file cannot be read. Any other came from the file.
FIELDS = {
    to_camel(f)
    for shape in (Moving, List, OldTask, TaskDraft, ForOneDate, Record, OldDate, OldReminder, OldLook, OldCharacter, OldItem, OldEntry)
    for f in shape.model_fields
}


MOST_FIELDS = 100
# The largest file the app may send has about 600,000 values in 160,000 records and lists. Tiny ones take far more memory than room.
MOST_VALUES, MOST_RECORDS = 1_000_000, 300_000


def _few(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    if len(pairs) > MOST_FIELDS:
        raise ValueError("no record has that many fields")
    return dict(pairs)


def _no_number(said: str) -> None:
    raise ValueError(f"{said} is not a number")


def read(raw: bytes) -> Moving:
    """A file with a great many values or fields is turned away first, because they and a note about each would fill the memory.

    The check gets what was read here, and not the text. From the text it would copy all of it into every note about a missing field.
    """
    if raw.count(b",") > MOST_VALUES or raw.count(b"{") + raw.count(b"[") > MOST_RECORDS:
        raise Refused("invalid", UNKNOWN)
    try:
        data = json.loads(raw, object_pairs_hook=_few, parse_constant=_no_number)
    except ValueError, RecursionError:
        raise Refused("invalid", UNKNOWN) from None
    return Moving.model_validate(data)


def _damaged() -> Refused:
    return Refused("invalid", "That backup does not agree with itself, so nothing was changed.")


def bring(actor: UUID, file: Moving) -> dict[str, Any]:
    """Everything in the file becomes the actor's, or nothing does."""
    home_id = Space.objects.values_list("pk", flat=True).get(personal_for=actor)
    # Their hour for all-day reminders comes along, and that moves reminders in each of their spaces.
    spaces = Space.objects.visible_to(actor).values_list("pk", flat=True)
    with changing(actor, spaces=spaces, people=[actor]) as work:
        me, home = work.people[actor], work.spaces[home_id]
        _nothing_here_yet(me, home)
        # Something odd from before, such as in a deleted task, is not the fault of the file.
        before = set(check.problems(space=home_id, person=actor))
        said = _Bringing(me, home, file).all()
        # A rule between two tables is otherwise looked at only when everything is saved, which a preview never reaches.
        connection.check_constraints()
        if wrong := [x for x in check.problems(space=home_id, person=actor) if x not in before]:
            log.warning("a backup was refused: %s", "; ".join(wrong[:5]))
            raise _damaged()
        return said


def preview(actor: UUID, file: Moving) -> dict[str, Any]:
    """What `bring` would do. It does all of it and takes it back, so the two cannot disagree."""
    with transaction.atomic():
        said = bring(actor, file)
        transaction.set_rollback(True)
    return said


def _nothing_here_yet(me: Person, home: Space) -> None:
    """Two sets of tasks are never mixed. A deleted task may stay, because nobody can remove one for good."""
    live = Task.objects.filter(space=home, deleted_at=None).exists()
    if live or any(ledger.balance(me.pk).values()) or InventoryItem.objects.filter(person=me).exists():
        raise Refused("conflict", "You already have tasks, coins, or items here. Tasks can only be brought into an empty account.")


class _Bringing:
    def __init__(self, me: Person, home: Space, file: Moving) -> None:
        self.me, self.home, self.file, self.now = me, home, file, clock.now()
        self.lists = self._ids(file.lists)
        self.dates = self._ids(file.dates)
        self.tasks: dict[str, Task] = {}
        self.shortened = 0
        self._ids(file.tasks)

    @staticmethod
    def _ids(rows: list[Any]) -> dict[str, UUID]:
        """A new id for each. The old ones are the same in every copy of a file, and could name someone else's record."""
        made = {r.id: uuid4() for r in rows}
        if len(made) != len(rows):
            raise _damaged()
        return made

    def _past(self, ms: int) -> datetime:
        """A device whose clock was ahead wrote moments that have not come yet."""
        return min(clock.from_ms(ms), self.now)

    def _person(self, old: str | None) -> UUID | None:
        if old not in (None, self.file.me):
            raise _damaged()
        return self.me.pk if old else None

    def _list(self, old: str | None) -> UUID | None:
        if old is None:
            return None
        if old not in self.lists:
            raise _damaged()
        return self.lists[old]

    def all(self) -> dict[str, Any]:
        self._space()
        self._tasks()
        brought = self._coins()
        self._dates()
        self._belongings()
        file, hidden = self.file, {t.id for t in self.file.tasks if t.archived_at is not None or t.deleted_at is not None}
        return {
            "openTasks": sum(d.status == "open" and d.task_id not in hidden for d in file.dates),
            "finished": sum(d.status == "done" for d in file.dates),
            "lists": len(file.lists),
            "items": len(file.inventory),
            "character": file.character.name if file.character else None,
            "wallet": ledger.balance(self.me.pk),
            "fromElsewhere": brought,
            "shortened": self.shortened,
        }

    def _space(self) -> None:
        file, home, me = self.file, self.home, self.me
        home.name, home.plain = clean(file.name, 40) or home.name, file.plain
        home.save(update_fields=["name", "plain"])
        settings = file.settings.wire()
        if not is_time(settings.get("allDayReminderTime", "09:00")):
            raise _damaged()
        me.settings = {**me.settings, **settings}
        me.save(update_fields=["settings"])
        # Before the new ones are here, so this touches only what was.
        reminders.refresh(me.pk)
        TaskList.objects.bulk_create(
            TaskList(id=self.lists[x.id], space=home, position=x.position, **checked_list(x.name, x.color, x.icon)) for x in file.lists
        )

    def _draft(self, d: TaskDraft) -> TaskDraft:
        try:
            return check_draft(d)
        except Refused as no:
            # The first version had no limits on some of these. The name helps to find it.
            raise Refused("invalid", f"The task “{clean(d.title, 60)}” cannot be brought over. {no.message}") from None

    def _tasks(self) -> None:
        for t in self.file.tasks:
            task = Task(
                id=uuid4(), space=self.home, version=t.version, revision=t.revision, created_by=self.me,
                created_at=self._past(t.created_at), updated_at=self._past(t.updated_at),
                archived_at=None if t.archived_at is None else self._past(t.archived_at),
                deleted_at=None if t.deleted_at is None else self._past(t.deleted_at),
            )  # fmt: skip
            draft = self._draft(t.draft)
            fill(task, draft, (self._list(draft.list_id), self._person(draft.assignee_id)))
            self.tasks[t.id] = task
        Task.objects.bulk_create(self.tasks.values(), batch_size=500)

    def _coins(self) -> dict[str, int]:
        """Each entry keeps its amount and day. What no date here accounts for becomes one entry, so the balance is the same as before.

        That is pay from spaces that stay behind, and pay for dates that the first version wrote over.
        """
        dates, elsewhere = {d.id: d for d in self.file.dates}, {"coins": 0, "xp": 0}
        rewards, returns = self._pay()
        self.paid: dict[str, LedgerEntry] = {}
        self.times: dict[str, int] = defaultdict(int)
        rows, later = [], []
        for (old, time), e in rewards.items():
            back, date = returns.get((old, time)), dates.get(old)
            stands = back is None
            if date is None or (stands and not (date.status == "done" and time == date.completions)):
                if stands:
                    elsewhere = {"coins": elsewhere["coins"] + e.coins, "xp": elsewhere["xp"] + e.xp}
                continue
            row = self._entry(e, Kind.REWARD, f"reward:{self.dates[old]}:{time}", occurrence_id=self.dates[old])
            rows.append(row)
            self.times[old] = max(self.times[old], time)
            if back:
                later.append(
                    self._entry(back, Kind.REVERSAL, f"reversal:{self.dates[old]}:{time}", occurrence_id=self.dates[old], reverses=row)
                )
            else:
                self.paid[old] = row
        for e in self.file.ledger:
            if e.kind == "purchase":
                if e.item_id not in ITEMS or e.coins > 0 or e.xp != 0:
                    raise _damaged()
                # The first version did not keep which request it was.
                request = (e.request_id or f"brought-{uuid4()}")[:80]
                rows.append(self._entry(e, Kind.PURCHASE, f"purchase:{e.item_id}", item_id=e.item_id, request_id=request, use=e.use))
        if any(elsewhere.values()):
            rows.append(LedgerEntry(id=uuid4(), person=self.me, kind=Kind.BROUGHT, key="brought", created_at=self.now, **elsewhere))
        keys = [r.key for r in (*rows, *later)]
        if len(set(keys)) != len(keys):
            raise _damaged()
        LedgerEntry.objects.bulk_create(rows, batch_size=500)
        LedgerEntry.objects.bulk_create(later, batch_size=500)
        now = ledger.balance(self.me.pk)
        said = {"coins": sum(e.coins for e in self.file.ledger), "xp": sum(e.xp for e in self.file.ledger)}
        # Below zero is fine. Reopening a task after spending its coins does that.
        if now != said:
            raise _damaged()
        return elsewhere

    def _pay(self) -> tuple[dict[tuple[str, int], OldEntry], dict[tuple[str, int], OldEntry]]:
        """Payments and their returns, by date and which time it was finished."""
        found: tuple[dict[tuple[str, int], OldEntry], ...] = ({}, {})
        amounts = [(r["coins"], r["xp"]) for r in RULES["rewards"].values()]
        for e in self.file.ledger:
            if e.kind == "purchase":
                continue
            # Such as `reward:task@2027-01-05:1`. A return has the key of its payment.
            what, _, rest = e.key.partition(":")
            old, _, time = rest.rpartition(":")
            sign = 1 if e.kind == "task-reward" else -1
            known = (e.coins * sign, e.xp * sign) in amounts and what == ("reward" if sign > 0 else "reversal")
            if not known or not (time.isascii() and time.isdigit()) or len(time) > 9 or old != (e.occurrence_id or old):
                raise _damaged()
            kind = found[0 if sign > 0 else 1]
            if (old, int(time)) in kind:
                raise _damaged()
            kind[old, int(time)] = e
        rewards, returns = found
        if any(at not in rewards or (rewards[at].coins, rewards[at].xp) != (-e.coins, -e.xp) for at, e in returns.items()):
            raise _damaged()
        return rewards, returns

    def _entry(self, e: OldEntry, kind: str, key: str, **more: Any) -> LedgerEntry:
        return LedgerEntry(
            id=uuid4(), person=self.me, kind=kind, coins=e.coins, xp=e.xp, key=key, created_at=self._past(e.created_at), **more
        )

    def _dates(self) -> None:
        keys, rows = self._keys(), []
        self.here = reminders.people_in(self.home.pk)
        for d in self.file.dates:
            task = self.tasks[d.task_id]
            override = self._override(task, d.override, d.status != "open")
            steps = {s["id"] for s in (override or {}).get("subtasks", task.subtasks)}
            # A finished date that was reopened can keep a step that the task has lost since. No page shows it.
            done = [x for x in dict.fromkeys(d.done_subtasks) if d.status != "open" or x in steps]
            settled = d.status != "open"
            if settled and (d.settled_at is None or d.record is None or self._person(d.settled_by) is None):
                raise _damaged()
            follows = self.dates.get(d.successor_id or "")
            record = self._record(d.record, self.paid.get(d.id)) if settled and d.record else None
            at = self._past(d.settled_at) if settled and d.settled_at is not None else None
            rows.append(
                Occurrence(
                    id=self.dates[d.id], task=task, space=self.home, key=keys[d.id], revision=d.revision, position=d.position,
                    version=d.version, scheduled_date=d.scheduled_date, due_date=d.due_date, due_time=d.due_time, status=d.status,
                    override=override, done_steps=done, settled_at=at,
                    settled_by=self.me if settled else None, completions=max(d.completions, self.times[d.id]),
                    successor_id=follows if settled else None, record=record,
                )
            )  # fmt: skip
        Occurrence.objects.bulk_create(rows, batch_size=500)
        had = {r.id: r for r in self.file.reminders}
        rings = [self._ring(o, had.get(d.id)) for o, d in zip(rows, self.file.dates, strict=True) if d.status == "open"]
        Reminder.objects.bulk_create([r for r in rings if r], batch_size=500)

    def _keys(self) -> dict[str, str]:
        """A date of the present schedule gets the key that schedule gives it. An older one keeps its own where it can."""
        made: dict[str, str] = {}
        taken: dict[str, set[str]] = defaultdict(set)
        for d in self.file.dates:
            days = all(x is None or is_date(x) for x in (d.scheduled_date, d.due_date))
            zone = d.record is None or is_zone(d.record.timezone)
            if d.task_id not in self.tasks or not days or not (d.due_time is None or is_time(d.due_time)) or not zone:
                raise _damaged()
        for now in (True, False):
            for n, d in enumerate(self.file.dates):
                task = self.tasks[d.task_id]
                if (d.revision == task.revision) != now:
                    continue
                key = occurrence_key(rule_of(task), d.revision, d.scheduled_date, d.position) if now else d.id.rpartition("@")[2]
                if not now and (key in taken[d.task_id] or len(key) > 30):
                    key = f"old:{n}"
                if key in taken[d.task_id]:
                    raise _damaged()
                taken[d.task_id].add(key)
                made[d.id] = key[:40]
        return made

    @staticmethod
    def _shorter(about: dict[str, Any]) -> dict[str, Any]:
        """History cannot be edited, and the first version set no limits. So what is too long there is cut instead of refused."""
        most, had = LIMITS, {"title": "", "notes": "", "tags": [], "subtasks": [], **about}
        cut = {
            "title": shorten(had["title"], most["title"]),
            "notes": shorten(had["notes"], most["notes"]),
            "tags": [shorten(t, most["tag"]) for t in had["tags"]],
            "subtasks": [{**s, "title": shorten(s["title"], most["step"])} for s in had["subtasks"][: most["steps"]]],
        }
        return {**about, **{f: v for f, v in cut.items() if f in about}}

    def _override(self, task: Task, change: ForOneDate | None, settled: bool) -> dict[str, Any] | None:
        if change is None:
            return None
        said = self._shorter(change.wire()) if settled else change.wire()
        own = {app: getattr(task, ours) for app, ours in FOR_ONE_DATE.items()}
        whole = self._draft(self._plain({**own, **said})).wire()
        if "assigneeId" in said:
            who = self._person(change.assignee_id)
            whole["assigneeId"] = str(who) if who else None
        return {f: whole[f] for f in said} or None

    @staticmethod
    def _plain(about: dict[str, Any]) -> TaskDraft:
        """Only what one date has of its own, in the shape that `check_draft` knows."""
        none = {
            "listId": None,
            "dueDate": None,
            "dueTime": None,
            "timezone": "UTC",
            "reminder": None,
            "recurrence": None,
            "assigneeId": None,
        }
        return TaskDraft.model_validate({**none, **{f: v for f, v in about.items() if f != "assigneeId"}})

    def _record(self, r: Record, pay: LedgerEntry | None) -> dict[str, Any]:
        said = r.model_dump(mode="json", by_alias=True, exclude={"approximate"})
        about = {f: said[f] for f in ("title", "notes", "priority", "tags", "effort", "subtasks")}
        if r.approximate and pay:
            # These copied the task as it was at an upgrade. What was paid says what the effort was on that day.
            about["effort"] = next(e for e, a in RULES["rewards"].items() if (a["coins"], a["xp"]) == (pay.coins, pay.xp))
        short = self._shorter(about)
        self.shortened += short != about
        whole = self._draft(self._plain(short)).wire()
        listed, who = self.lists.get(r.list_id or ""), self._person(r.assignee_id)
        return {
            **{f: whole[f] for f in about}, "assigneeId": str(who) if who else None, "listId": str(listed) if listed else None,
            "listName": r.list_name, "timezone": r.timezone, "settledByName": r.settled_by_name,
        }  # fmt: skip

    def _ring(self, occ: Occurrence, had: OldReminder | None) -> Reminder | None:
        """Worked out again by this server's clock rules. What someone did about it stays done."""
        want = reminders.wanted(occ.task, occ, self.here)
        if not want:
            return None
        who, due_at = want
        late = due_at < self.now - reminders.LONG_PAST
        made = Reminder(
            occurrence=occ, space=self.home, person=who, due_at=due_at, fire_at=due_at, status="dismissed" if late else "scheduled"
        )
        if had and (clock.from_ms(had.due_at) == due_at or due_at <= self.now):
            made.status = had.status
            made.delivered_at = None if had.delivered_at is None else self._past(had.delivered_at)
            snoozed = clock.from_ms(had.fire_at)
            if had.fire_at > had.due_at and due_at < snoozed <= self.now + check.LONGEST_SNOOZE:
                made.fire_at = snoozed
        return made

    def _belongings(self) -> None:
        file, me = self.file, self.me
        for i in file.inventory:
            item = ITEMS.get(i.item_id)
            if not item or item["upcoming"] or not has_coat(item, i.coat):
                raise Refused("invalid", "That backup has an item this version does not know. Nothing was changed.")
        if len({i.item_id for i in file.inventory}) != len(file.inventory) or len(set(file.placed)) != len(file.placed):
            raise _damaged()
        owned = {i.item_id for i in file.inventory}
        if not {*file.equipped.values(), *file.placed} <= owned or len(set(file.equipped.values())) != len(file.equipped):
            raise _damaged()
        InventoryItem.objects.bulk_create(
            InventoryItem(
                person=me, item_id=i.item_id, acquired_at=self._past(i.acquired_at), coat=i.coat,
                nickname=clean(i.nickname, 24) or None if i.nickname and ITEMS[i.item_id]["slot"] == "pet" else None,
            )
            for i in file.inventory
        )  # fmt: skip
        Equipment.objects.bulk_create(Equipment(person=me, slot=slot[:10], item_id=item) for slot, item in file.equipped.items())
        Decoration.objects.bulk_create(Decoration(person=me, item_id=item) for item in file.placed)
        if not (c := file.character):
            return
        name = clean(c.name, 24)
        if not name or not known_appearance(c.appearance):
            raise _damaged()
        # One made here on the first visit has nothing yet, so it makes way.
        SavedLook.objects.filter(character_id=me.pk).delete()
        said = {"name": name, "pronouns": clean(c.pronouns, 24), "appearance": c.appearance, "created_at": self._past(c.created_at)}
        mine, _ = Character.objects.update_or_create(person=me, defaults=said)
        # A moment apart, because they are listed by when they were made.
        first = self._past(c.created_at) - timedelta(milliseconds=len(c.looks))
        for n, look in enumerate(c.looks):
            worn = {slot: item for slot, item in look.items.items() if item}
            SavedLook.objects.create(
                character=mine, name=clean(look.name, 24) or f"Look {n + 1}", items=worn, created_at=first + timedelta(milliseconds=n)
            )
