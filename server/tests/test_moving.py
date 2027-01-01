"""Bringing a backup of the browser version over. The files are made by src/remote/moving.test.ts, by the app that wrote them."""

import copy
import json
from contextlib import nullcontext
from typing import Any

import pytest

from household import ledger, moving
from household.check import problems
from household.models import Character, InventoryItem, LedgerEntry, Occurrence, Reminder, SavedLook, Space, Task, TaskList
from rules.contracts import FOLDER

from .kit import device, headers, send, together
from .test_tasks import App, Hands, app, hands, home  # noqa: F401 (some are fixtures)

pytestmark = pytest.mark.django_db
CASES: dict[str, Any] = json.loads((FOLDER / "cases" / "moving.json").read_text(encoding="utf-8"))
LIVED = CASES["lived"]
BRING, PREVIEW = "/me/import", "/me/import/preview"


def lived(**change: Any) -> Any:
    return {**copy.deepcopy(LIVED), **change}


@pytest.fixture(autouse=True)
def later(hands: Hands) -> None:  # noqa: F811
    """After everything that the files say happened."""
    hands.set("2027-01-05T15:30:00+00:00")


@pytest.mark.parametrize("name", CASES)
def test_everything_arrives_and_agrees_with_itself(name: str, app: App, hands: Hands) -> None:  # noqa: F811
    if name != "lived":
        hands.set("2027-06-30T15:00:00+00:00")
    file = CASES[name]
    said = app.ok("POST", BRING, file)
    assert problems() == []
    assert said["wallet"] == {f: sum(e[f] for e in file["ledger"]) for f in ("coins", "xp")} == ledger.balance(app.me.pk)
    made = {t.title: t for t in Task.objects.all()}
    assert Task.objects.count() == len(file["tasks"])
    assert set(made) == {t["draft"]["title"] for t in file["tasks"]}
    for status in ("open", "done", "skipped"):
        assert Occurrence.objects.filter(status=status).count() == sum(d["status"] == status for d in file["dates"])
    state = app.ok("GET", "/state")
    assert len(state["belongings"]["inventory"]) == len(file["inventory"]) == said["items"]
    old = {x for rows in ("tasks", "dates", "lists") for x in (r["id"] for r in file[rows])}
    assert not old & {str(x) for x in (*Task.objects.values_list("pk", flat=True), *Occurrence.objects.values_list("pk", flat=True))}


def test_a_life_looks_the_same_here(app: App) -> None:  # noqa: F811
    said = app.ok("POST", BRING, LIVED)
    assert said["character"] == "Wren"
    assert said["fromElsewhere"] == {"coins": 160, "xp": 160}, "eight large tasks in a space that stays behind"
    state = app.ok("GET", "/state")
    assert state["me"]["settings"]["theme"] == "dark"
    assert state["me"]["settings"]["allDayReminderTime"] == "07:45"
    assert state["belongings"]["equipped"] == {"head": "knit-cap"}
    assert state["belongings"]["placed"] == ["decor-bench"]
    assert state["character"]["looks"][0]["items"] == {"head": "knit-cap"}
    water = Task.objects.get(title="Water the beds")
    now = water.dates.get(status="open")
    assert (water.list.name if water.list else None) == "Garden"
    assert now.override == {"title": "Water everything", "subtasks": [{"id": "one", "title": "Front"}], "assigneeId": str(app.me.pk)}
    assert (now.due_date, now.due_time, now.done_steps) == ("2027-01-05", "18:30", ["one"]), "moved with the change to one date"
    assert {t["title"] for t in state["reminders"]} == set(), "one was dismissed, and one snoozed until tomorrow"
    assert Reminder.objects.get(occurrence__task__title="Renew the library card").fire_at.isoformat() == "2027-01-06T15:00:00+00:00"


def test_what_was_finished_can_be_reopened_and_goes_on(app: App) -> None:  # noqa: F811
    app.ok("POST", BRING, LIVED)
    coins = lambda: ledger.balance(app.me.pk)["coins"]  # noqa: E731
    before = coins()
    fence = Occurrence.objects.get(task__title="Paint the fence")
    assert app.reopen({"id": str(fence.pk)}) == {"coins": 20, "xp": 20}
    assert coins() == before - 20
    again = app.ok("GET", f"/tasks/{fence.task_id}")["dates"][0]
    app.finish(again)
    assert coins() == before
    filters = Task.objects.get(title="Change filters")
    last = filters.dates.filter(revision=filters.revision).order_by("-position")[0]
    app.reopen({"id": str(last.pk)})
    app.finish(app.ok("GET", f"/tasks/{filters.pk}")["dates"][-1])
    assert problems() == []


def test_a_preview_says_the_same_and_leaves_nothing(app: App) -> None:  # noqa: F811
    app.ok("PUT", "/me/character", {"name": "Here first", "pronouns": "", "appearance": LIVED["character"]["appearance"]})
    before = app.ok("GET", "/state")
    said = app.ok("POST", PREVIEW, LIVED)
    after = app.ok("GET", "/state")
    assert {**after, "changes": None} == {**before, "changes": None}
    assert after["changes"]["me"] == before["changes"]["me"]
    assert (Task.objects.count(), LedgerEntry.objects.count(), TaskList.objects.count()) == (0, 0, 0)
    assert app.ok("POST", BRING, LIVED) == said
    assert Character.objects.get().name == "Wren"


def test_only_into_an_empty_account_and_only_once(app: App) -> None:  # noqa: F811
    saved = app.add("Mine already")
    assert app.no("POST", BRING, LIVED)[0] == app.no("POST", PREVIEW, LIVED)[0] == "conflict"
    app.ok("PUT", f"/tasks/{saved['task']['id']}/state", {"state": "deleted"})
    app.ok("POST", BRING, LIVED, key="press")
    count = Task.objects.count()
    app.ok("POST", BRING, LIVED, key="press")
    assert app.no("POST", BRING, LIVED)[0] == "conflict"
    assert Task.objects.count() == count


@pytest.mark.django_db(transaction=True)
def test_two_presses_at_once_bring_it_once(app: App, monkeypatch: pytest.MonkeyPatch) -> None:  # noqa: F811
    # Two workers do not share this.
    monkeypatch.setattr("questkeep.keep._one_file", nullcontext())
    other = device(app.me, "Tablet")
    answers = together(lambda: app.ask("POST", BRING, LIVED)[0], lambda: send(other, "POST", BRING, LIVED, **headers())[0])
    assert sorted(answers) == [200, 409]
    assert Task.objects.count() == len(LIVED["tasks"])


def test_two_people_can_bring_copies_of_one_file(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, _ = home
    for who in (robin, sam):
        own = Space.objects.filter(personal_for=who.me).first() or Space.objects.create(
            name="Personal", kind="personal", personal_for=who.me
        )
        own.membership_set.get_or_create(person=who.me, defaults={"role": "owner"})
        who.ok("POST", BRING, LIVED)
    assert Task.objects.count() == 2 * len(LIVED["tasks"])
    assert problems() == []
    assert ledger.balance(robin.me.pk) == ledger.balance(sam.me.pk)


DAMAGE: dict[str, Any] = {
    "more coins than a task pays": lambda f: f["ledger"][0].update(coins=500),
    "a payment twice": lambda f: f["ledger"].append({**f["ledger"][0], "id": "again"}),
    "coins from nowhere": lambda f: f["ledger"].append({**f["ledger"][0], "id": "x", "key": "gift:me:1", "occurrenceId": None}),
    "an item nobody bought": lambda f: f["inventory"].append({"itemId": "straw-hat", "acquiredAt": 0, "nickname": None, "coat": None}),
    "a purchase that cost nothing": lambda f: next(e for e in f["ledger"] if e["kind"] == "purchase").update(coins=0),
    "a hat on the feet": lambda f: f.update(equipped={"feet": "knit-cap"}),
    "a slot that does not exist": lambda f: f.update(equipped={"tail-of-a-long-name": "knit-cap"}),
    "an item that is not for sale yet": lambda f: f["inventory"][0].update(itemId="pet-doodle", coat="cream"),
    "someone else's task": lambda f: f["tasks"][0]["draft"].update(assigneeId="stranger"),
    "a date of no task": lambda f: f["dates"][0].update(taskId="nothing"),
    "a list that is missing": lambda f: f.update(lists=[]),
    "two open dates": lambda f: f["dates"].append({**next(d for d in f["dates"] if d["status"] == "open"), "id": "second", "position": 99}),
    "a finished date without a record": lambda f: next(d for d in f["dates"] if d["status"] == "done").update(record=None),
    "a date that was never paid": lambda f: f["ledger"].pop(next(i for i, e in enumerate(f["ledger"]) if e["kind"] == "task-reward")),
    "two records with one id": lambda f: f["tasks"].append(f["tasks"][0]),
    "a task without dates": lambda f: f["tasks"].append({**f["tasks"][0], "id": "bare"}),
    "a zone nobody knows": lambda f: f["tasks"][0]["draft"].update(timezone="Mars/Olympus"),
    "a day that does not exist": lambda f: next(d for d in f["dates"] if d["status"] == "open" and d["dueDate"]).update(
        dueDate="2027-02-31"
    ),
    "a time that does not exist": lambda f: next(d for d in f["dates"] if d["dueTime"]).update(dueTime="25:00"),
    "a zone nobody knows, in history": lambda f: next(d for d in f["dates"] if d["record"])["record"].update(timezone="Mars"),
    "a schedule day that is not one": lambda f: f["dates"][0].update(scheduledDate="tomorrow, or the day after that"),
    "a field nobody knows": lambda f: f["tasks"][0].update(admin=True),
    "a number as a name": lambda f: f["tasks"][0]["draft"].update(title=7),
    "a zero byte": lambda f: f["tasks"][0]["draft"].update(title="a\0b"),
    "a version past the end": lambda f: f["tasks"][0].update(version=2**40),
    "a look nobody could choose": lambda f: f["character"]["appearance"].update(hair="<b>"),
}


@pytest.mark.parametrize("what", DAMAGE)
def test_a_file_that_is_wrong_anywhere_changes_nothing(what: str, app: App, caplog: pytest.LogCaptureFixture) -> None:  # noqa: F811
    file = lived()
    DAMAGE[what](file)
    for path in (PREVIEW, BRING):
        code, message = app.no("POST", path, file)
        assert code == "invalid"
        assert "nothing was changed" in message.lower() or "cannot be brought over" in message
    assert (InventoryItem.objects.count(), SavedLook.objects.count(), TaskList.objects.count()) == (0, 0, 0)
    assert not any(word in caplog.text for word in ("Water", "Mars", "admin", "stranger", "Wren"))


def test_a_clock_that_was_ahead_does_not_leave_moments_to_come(app: App, hands: Hands) -> None:  # noqa: F811
    hands.set("2027-01-05T15:05:00+00:00")
    app.ok("POST", BRING, LIVED)
    assert not Occurrence.objects.filter(settled_at__gt=hands.at).exists()


def test_a_step_that_is_gone_is_left_behind(app: App) -> None:  # noqa: F811
    file = lived()
    for d in file["dates"]:
        d["doneSubtasks"] = [*d["doneSubtasks"], "gone"] if d["status"] == "open" else d["doneSubtasks"]
    app.ok("POST", BRING, file)
    assert not any("gone" in o.done_steps for o in Occurrence.objects.filter(status="open"))


def test_something_else_entirely_is_refused(app: App) -> None:  # noqa: F811
    for body in (None, [], "text", {"app": "questkeep"}):
        assert app.no("POST", PREVIEW, body)[0] == "invalid"


def test_a_file_that_is_too_large_is_refused_before_it_is_read(app: App, monkeypatch: pytest.MonkeyPatch) -> None:  # noqa: F811
    monkeypatch.setattr("questkeep.keep.LARGEST_FILE", 1000)
    assert app.no("POST", PREVIEW, LIVED) == ("invalid", "That backup is too large to bring over.")


def test_signed_out_nobody_gets_in() -> None:
    for path in (PREVIEW, BRING):
        assert send(device(), "POST", path, LIVED, **headers())[0] == 401


def test_the_names_in_the_log_are_ours() -> None:
    assert {"tasks", "draft", "occurrenceId"} <= moving.FIELDS
