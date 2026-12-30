"""Many people's worth of odd behavior, with everything stored checked after each step. The same idea as src/services/random.test.ts."""

import random
from collections.abc import Callable
from datetime import timedelta
from typing import Any

import pytest

from household.check import problems
from household.models import LedgerEntry, Occurrence, Reminder, Space, Task
from rules.contracts import RULES

from .kit import person
from .test_tasks import App, Hands, after, app, draft, hands, rule  # noqa: F401 (two of these are fixtures)

pytestmark = pytest.mark.django_db
STEPS = 45


@pytest.mark.parametrize("seed", range(1, 31))
def test_stays_consistent_through_random_use(seed: int, app: App, hands: Hands) -> None:  # noqa: F811
    dice = random.Random(seed)
    pick = dice.choice

    def day(n: int) -> str:
        return (hands.at + timedelta(days=n)).date().isoformat()

    def anything() -> dict[str, Any]:
        end = pick(
            [
                {"type": "never"},
                {"type": "never"},
                {"type": "count", "count": pick([1, 3, 6])},
                {"type": "until", "date": day(pick([10, 20, 60]))},
            ]
        )
        start = day(pick([-9, -3, -1, 0, 1, 4]))
        repeats = pick([
            None, after(pick([1, 3, 14]), start=start, end=end), rule(interval=pick([1, 2, 4]), start=start, end=end),
            rule(freq="week", interval=pick([1, 2]), weekdays=pick([["WE"], ["MO", "FR"], ["TU"]]), start=start),
        ])  # fmt: skip
        return draft(
            title=pick(["Walk", "Run", "Swim"]), effort=pick(["small", "medium", "large"]), recurrence=repeats,
            dueDate=start if repeats else pick([None, day(0)]), dueTime=pick([None, "09:00"]) if repeats else None,
            reminder=pick([None, {"type": "at-due"}]) if repeats else None,
            subtasks=[{"id": s, "title": s} for s in pick([[], ["s1"], ["s1", "s2"]])],
        )  # fmt: skip

    saved = app.add(**anything())
    path = f"/tasks/{saved['task']['id']}"
    before: dict[str, Any] = {}
    did: list[str] = []
    for _ in range(STEPS):
        dates = app.look(saved)["dates"]
        now_open = next((o for o in dates if o["status"] == "open"), None)
        settled = sorted((o for o in dates if o["status"] != "open"), key=lambda o: (o["settledAt"], o["revision"], o["position"]))
        undone: list[str] = []

        def finish(o: dict[str, Any] | None = now_open) -> object:
            return o and app.ask("POST", f"/dates/{o['id']}/finish", {"version": o["version"]})

        def undo(o: dict[str, Any], gone: list[str] = undone) -> None:
            if app.ask("POST", f"/dates/{o['id']}/reopen")[0] == 200:
                gone.append(o["id"])

        def back_two_forward_two(settled: list[dict[str, Any]] = settled, undo: Callable[..., None] = undo) -> None:
            for o in [*reversed(settled)][:2]:
                undo(o)
            for _ in range(2):
                if o := app.open(saved):
                    app.ask("POST", f"/dates/{o['id']}/finish", {"version": o["version"]})

        def move(o: dict[str, Any] | None = now_open) -> object:
            return o and app.ask("PUT", f"/dates/{o['id']}/due", {"date": day(pick([0, 3])), "time": None, "version": o["version"]})

        def step(o: dict[str, Any] | None = now_open) -> object:
            return o and app.ask("PUT", f"/dates/{o['id']}/steps/{pick(['s1', 's2'])}", {"done": pick([True, True, False])})

        def travel() -> None:
            app.ok("PATCH", "/me", {"timezone": pick(["America/Chicago", "Asia/Tokyo", "Pacific/Kiritimati", "Pacific/Pago_Pago"])})

        name, act = pick([
            ("wait", lambda: hands.on(hours=pick([1, 26, 75]))),
            ("finish", finish), ("finish", finish), ("finish twice", lambda f=finish: (f(), f())),
            ("skip", lambda o=now_open: o and app.ask("POST", f"/dates/{o['id']}/skip", {"version": o["version"]})),
            ("finish again", lambda s=settled, f=finish: s and f(pick(s))),
            ("undo latest", lambda s=settled, u=undo: s and u(s[-1])),
            ("undo any", lambda s=settled, u=undo: s and u(pick(s))),
            ("back two, forward two", back_two_forward_two),
            ("new schedule", lambda: app.change(saved, **anything())),
            ("rename", lambda: app.change(saved, title=pick(["Hike", "Row"]), effort=pick(["small", "large"]))),
            ("one date", lambda: app.change(saved, "one", title="Just once", dueDate=day(2))),
            ("move", move),
            ("snooze", lambda o=now_open: o and app.ask("POST", f"/reminders/{o['id']}/snooze", {"how": "hour"})),
            ("step", step), ("step", step),
            ("travel", travel),
            ("copy", lambda: app.ask("POST", f"{path}/duplicate")),
            ("archive", lambda: app.ask("PUT", f"{path}/state", {"state": "archived"})),
            ("restore", lambda: app.ask("PUT", f"{path}/state", {"state": "active"})),
            ("restore", lambda: app.ask("PUT", f"{path}/state", {"state": "active"})),
        ])  # fmt: skip
        did.append(name)
        act()

        where = f"seed {seed}, after {', '.join(did)}"
        assert problems() == [], where
        now = app.look(saved)["dates"]
        kept = {o["id"]: o for o in now if o["status"] != "open"}
        for date_id, was in before.items():
            assert date_id in undone or kept.get(date_id) == was, where
        before = kept
        owed = sum(RULES["rewards"][o["record"]["effort"]]["coins"] for o in kept.values() if o["status"] == "done")
        assert app.coins == owed, where
        task = app.look(saved)["task"]
        repeats = task["recurrence"]
        if repeats and repeats["kind"] == "after-completion" and repeats["end"]["type"] == "count":
            assert sum(o["revision"] == task["revision"] for o in now) <= repeats["end"]["count"], where


def test_the_check_notices_damage(app: App) -> None:  # noqa: F811
    """Each of these gets past the database. Without this, a check that found nothing would look the same as one that looked at nothing."""
    saved = app.add(recurrence=rule(), reminder={"type": "at-due"})
    app.finish(saved["open"])
    task, dates = Task.objects.filter(pk=saved["task"]["id"]), Occurrence.objects.filter(task=saved["task"]["id"])
    done, now_open = dates.filter(status="done"), dates.filter(status="open")
    paid = LedgerEntry.objects.filter(occurrence_id=saved["open"]["id"])
    undone = app.add()["open"]
    app.finish(undone)
    app.reopen(undone)
    returned, stranger = LedgerEntry.objects.filter(kind="task-reversal"), person("stranger")
    hour = timedelta(hours=1)
    damage: list[tuple[Any, dict[str, Any], str]] = [
        (paid, {"coins": 20}, "not one a task pays"),
        (paid, {"key": "reward:x"}, "not one a task pays"),
        (paid, {"coins": 20, "xp": 20}, "another amount"),
        (returned, {"coins": -20, "xp": -20}, "does not match what it returns"),
        (now_open, {"position": 3}, "out of place"),
        (now_open, {"revision": 0}, "from an old schedule"),
        (Reminder.objects.all(), {"fire_at": Reminder.objects.get().fire_at + timedelta(days=9000)}, "longer than any snooze"),
        (Space.objects.filter(pk=app.home.pk), {"personal_for": stranger}, "its person alone"),
        (done, {"completions": 2}, "does not match its history"),
        (done, {"successor_id": None}, "was the last one"),
        (done, {"successor_id": saved["task"]["id"]}, "is missing"),
        (now_open, {"revision": 2, "key": "x"}, "does not exist yet"),
        (now_open, {"override": {"assigneeId": saved["task"]["id"]}}, "outside its space"),
        (task, {"due_date": "2027-01-04"}, "another day"),
        (task, {"reminder": None}, "should not have"),
        (Reminder.objects.all(), dict.fromkeys(["due_at", "fire_at"], Reminder.objects.get().due_at + hour), "wrong moment"),
        (app.home.membership_set.all(), {"role": "member"}, "exactly one owner"),
    ]
    for rows, change, expected in damage:
        was = {f: rows.values_list(f, flat=True).get() for f in change}
        assert rows.update(**change) == 1
        assert any(expected in p for p in problems()), (change, problems())
        rows.update(**was)
        assert problems() == []
    Reminder.objects.all().delete()
    assert "missing its reminder" in problems()[0]
    app.ok("PUT", f"/tasks/{saved['task']['id']}/state", {"state": "active"})
