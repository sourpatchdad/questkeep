"""A backup file for the browser version. e2e/server/moving.spec.ts opens these with the browser version's own code."""

import json
import os
import re
from itertools import count
from typing import Any
from uuid import UUID, uuid4

import pytest
from django.conf import settings
from django.contrib.auth.hashers import make_password
from django.db import transaction

from household import clock, export, ledger, moving
from household.models import LedgerEntry, Link, Occurrence, Person, ServerState, SignIn, Space, Task
from rules.contracts import FOLDER, RULES

from .kit import device, space
from .test_moving import BRING, CASES, LIVED, later  # noqa: F401 (a fixture)
from .test_tasks import App, Hands, app, draft, hands, home, rule  # noqa: F401 (some are fixtures)

pytestmark = pytest.mark.django_db
EXPORT = "/me/export"
WEEKLY = rule(freq="week", weekdays=["TU"], start="2027-01-05")


OPENED = FOLDER / "cases" / "exports.json"


def _renamed(text: str) -> str:
    """Ids by the order they appear in, so the file is the same every time."""
    seen: dict[str, str] = {}
    return re.sub(r"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}", lambda m: seen.setdefault(m[0], f"id-{len(seen) + 1}"), text)


def test_the_browser_version_is_tested_with_these_files(hands: Hands, monkeypatch: pytest.MonkeyPatch) -> None:  # noqa: F811
    """To accept a change you meant to make: QUESTKEEP_UPDATE=1 uv run pytest tests/test_export.py"""
    made = {}
    for name, file in CASES.items():
        hands.set("2027-01-05T15:30:00+00:00" if name == "lived" else "2027-06-30T15:00:00+00:00")
        # Ids, names, and times are the same in every run, so the file is too. Rows from one moment go out by id.
        ids = count(1)
        monkeypatch.setattr("household.moving.uuid4", lambda ids=ids: UUID(int=next(ids)))
        who = Person.objects.create(username=f"p{len(made)}", name="Robin", timezone="America/Chicago")
        mine = space((who, "owner"), kind="personal", personal_for=who)
        Space.objects.filter(pk=mine.pk).update(created_at=clock.now())
        # Ids are only unique in one database, so each case gets one to itself.
        with transaction.atomic():
            moving.bring(who.pk, moving.Moving.model_validate_json(json.dumps(file)))
            text = json.dumps(export.backup(who.pk), ensure_ascii=False, separators=(",", ":"))
            transaction.set_rollback(True)
        made[name] = json.loads(_renamed(text))
    text = json.dumps(made, ensure_ascii=False, separators=(",", ":")) + "\n"
    if os.environ.get("QUESTKEEP_UPDATE"):
        OPENED.write_text(text, encoding="utf-8", newline="\n")
    assert json.loads(text) == json.loads(OPENED.read_text(encoding="utf-8"))


def rows(file: Any, store: str) -> list[Any]:
    return file["stores"][store]  # type: ignore[no-any-return]


def test_the_balance_and_every_record_are_in_the_file(app: App) -> None:  # noqa: F811
    app.ok("POST", BRING, LIVED)
    file = app.ok("GET", EXPORT)
    assert (file["app"], file["schema"], file["exportedAt"]) == ("questkeep", 2, "2027-01-05T15:30:00.000Z")
    for field, amount in ledger.balance(app.me.pk).items():
        assert sum(e[field] for e in rows(file, "ledger")) == amount
    assert len(rows(file, "tasks")) == Task.objects.count()
    assert len(rows(file, "occurrences")) == Occurrence.objects.count()
    assert {e["kind"] for e in rows(file, "ledger")} == {"task-reward", "task-reversal", "purchase"}
    water = next(t for t in rows(file, "tasks") if t["title"] == "Water the beds")
    assert {o["id"] for o in rows(file, "occurrences") if o["taskId"] == water["id"]} >= {f"{water['id']}@2027-01-05"}


def test_secrets_and_other_people_stay_out(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, _ = home
    shared = robin.add("PLANTED shared task", effort="large")
    robin.finish_next(shared)
    sam.add("PLANTED task of Sam")
    password = make_password("PLANTED")
    Person.objects.filter(pk=robin.me.pk).update(password=password, settings={**robin.me.settings, "later": "PLANTED"})
    Link.objects.create(kind="recover", token_hash="PLANTED-link", person=robin.me, expires_at="2030-01-01T00:00:00Z")
    signed_in = SignIn.objects.filter(person=robin.me).values_list("session_id", flat=True)
    hidden = ["PLANTED", password, settings.SECRET_KEY, str(ServerState.objects.get().epoch), str(sam.me.pk), sam.me.name, *signed_in]
    robin.browser = device(Person.objects.get(pk=robin.me.pk))
    text = json.dumps(robin.ok("GET", EXPORT))
    for secret in hidden:
        assert secret not in text
    assert robin.me.username not in text or robin.me.username == robin.me.name
    file = json.loads(text)
    # What the shared task paid is part of the balance, and says nothing about the task.
    assert [(e["coins"], e["occurrenceId"]) for e in rows(file, "ledger")] == [(20, "elsewhere@1")]


def test_a_reward_from_elsewhere_that_was_returned_is_left_out(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, _, _ = home
    saved = robin.add("Sweep")
    date = robin.open(saved)
    assert date
    robin.finish(date)
    robin.reopen(date)
    assert rows(robin.ok("GET", EXPORT), "ledger") == []


@pytest.mark.parametrize("amount", [0, 5, 35, 160, 1005])
def test_any_sum_of_rewards_is_split_into_rewards(amount: int) -> None:
    parts = export._as_rewards(amount, amount)
    assert sum(p[0] for p in parts) == sum(p[1] for p in parts) == amount
    assert set(parts) <= {(r["coins"], r["xp"]) for r in RULES["rewards"].values()}


def test_an_amount_that_no_tasks_pay_is_an_error_and_not_lost() -> None:
    with pytest.raises(ValueError, match="no tasks"):
        export._as_rewards(7, 7)


def test_exporting_changes_nothing(app: App) -> None:  # noqa: F811
    app.ok("POST", BRING, LIVED)
    before = (LedgerEntry.objects.count(), Person.objects.get(pk=app.me.pk).rev)
    app.ok("GET", EXPORT)
    assert (LedgerEntry.objects.count(), Person.objects.get(pk=app.me.pk).rev) == before


def test_what_the_browser_version_cannot_read_does_not_get_in(app: App) -> None:  # noqa: F811
    for wrong in (
        {"subtasks": [{"id": "", "title": "Front"}]},
        {"subtasks": [{"id": "x" * 201, "title": "Front"}]},
        {"timezone": "Factory"},
    ):
        form = {"id": str(uuid4()), "draft": draft(**wrong), "shown": {"date": "?", "here": None}}
        assert app.ask("POST", f"/spaces/{app.home.pk}/tasks", form)[1]["code"] == "invalid", wrong
    odd = app.add("Sweep", dueDate="2027-01-05", recurrence={**WEEKLY, "weekdays": ["TU"] * 8, "month": None})
    assert app.look(odd)["task"]["recurrence"] == {**WEEKLY, "weekdays": ["TU"]}
    plain = app.add("Rake", dueDate="2027-01-05", recurrence={**WEEKLY, "weekdays": None})
    assert app.look(plain)["task"]["recurrence"] == {f: v for f, v in WEEKLY.items() if f != "weekdays"}
    # Most emoji count as two, as in the browser.
    assert app.ask("PATCH", "/me", {"name": "\N{BALLOON}" * 21})[0] == 422
    assert app.ask("PATCH", "/me", {"name": "\N{BALLOON}" * 20})[0] == 200


def test_odd_values_from_before_still_load_and_leave_in_a_plain_form(app: App) -> None:  # noqa: F811
    Person.objects.filter(pk=app.me.pk).update(name="\N{BALLOON}" * 40, timezone="Factory")
    app.finish_next(app.add("Paint"))
    app.add("Sweep", dueDate="2027-01-05", recurrence=WEEKLY)
    Task.objects.filter(title="Sweep").update(
        recurrence={**WEEKLY, "weekdays": ["TU"] * 8, "month": None}, timezone="Factory", subtasks=[{"id": "x" * 201, "title": "Front"}]
    )
    Occurrence.objects.filter(task__title="Sweep").update(done_steps=["x" * 201])
    app.ok("GET", "/state")
    stores = app.ok("GET", "/me/export")["stores"]
    assert (stores["users"][0]["name"], stores["users"][0]["timezone"]) == ("\N{BALLOON}" * 20, "UTC")
    assert [o["record"]["settledByName"] for o in stores["occurrences"] if o["record"]] == ["\N{BALLOON}" * 20]
    sweep = next(t for t in stores["tasks"] if t["title"] == "Sweep")
    assert (sweep["recurrence"], sweep["timezone"]) == ({**WEEKLY, "weekdays": ["TU"]}, "UTC")
    [step] = sweep["subtasks"]
    assert 1 <= len(step["id"]) <= 200
    assert [o["doneSubtasks"] for o in stores["occurrences"] if o["taskId"] == sweep["id"]] == [[step["id"]]]


def test_a_day_of_the_month_counts_once(app: App) -> None:  # noqa: F811
    monthly = {**{f: v for f, v in WEEKLY.items() if f != "weekdays"}, "freq": "month", "month": {"mode": "dates", "days": [5] * 33}}
    saved = app.add("Rent", dueDate="2027-01-05", recurrence=monthly)
    assert saved["task"]["recurrence"]["month"]["days"] == [5]
    Task.objects.update(recurrence=monthly)
    assert app.ok("GET", "/me/export")["stores"]["tasks"][0]["recurrence"]["month"]["days"] == [5]
