"""Tasks, coins, and reminders, asked for the way the app asks. Most of these are src/services/tasks.test.ts and its neighbors."""

import os
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest
from django.db import IntegrityError, connection, transaction

from household import accounts, clock, ledger, reminders
from household.check import problems
from household.models import LedgerEntry, Membership, Occurrence, Person, Reminder, RepeatRequest, ServerState, Space, Task, TaskList

from .kit import device, headers, person, send, space, together

pytestmark = pytest.mark.django_db
ZONE = "America/Chicago"
TODAY = "2027-01-05"


class Hands:
    """A clock a test can move. It starts at 9 AM on Tuesday, January 5, 2027, in Chicago."""

    def __init__(self) -> None:
        self.at = datetime(2027, 1, 5, 15, tzinfo=UTC)

    def set(self, when: str) -> None:
        self.at = datetime.fromisoformat(when)

    def on(self, **by: int) -> None:
        self.at += timedelta(**by)


@pytest.fixture
def hands(monkeypatch: pytest.MonkeyPatch) -> Hands:
    made = Hands()
    monkeypatch.setattr(clock, "now", lambda: made.at)
    return made


class App:
    """One person's phone."""

    def __init__(self, who: Person, home: Space) -> None:
        self.me, self.home, self.browser = who, home, device(who)

    def ask(self, method: str, path: str, body: object = None, key: str | None = None) -> tuple[int, Any]:
        return send(self.browser, method, path, body, **({} if method == "GET" else headers(key)))

    def ok(self, method: str, path: str, body: object = None, key: str | None = None) -> Any:
        status, answer = self.ask(method, path, body, key)
        assert status == 200, answer
        return answer

    def no(self, method: str, path: str, body: object = None) -> tuple[str, str]:
        before = _everything()
        status, answer = self.ask(method, path, body)
        assert status >= 400, answer
        assert _everything() == before, "a refusal changed something"
        return answer["code"], answer["message"]

    def add(self, title: str = "Walk", *, home: Space | None = None, **change: Any) -> dict[str, Any]:
        """Add it, letting the server say what the preview would have shown."""
        form = {"id": str(uuid4()), "draft": draft(title=title, **change), "shown": {"date": "?", "here": None}}
        path = f"/spaces/{(home or self.home).pk}/tasks"
        status, answer = self.ask("POST", path, form)
        assert (status, answer["code"]) == (409, "stale"), answer
        saved: dict[str, Any] = self.ok("POST", path, {**form, "shown": answer["shown"]})
        return saved

    def look(self, saved: dict[str, Any]) -> dict[str, Any]:
        found: dict[str, Any] = self.ok("GET", f"/tasks/{saved['task']['id']}")
        return found

    def open(self, saved: dict[str, Any]) -> dict[str, Any] | None:
        found = [o for o in self.look(saved)["dates"] if o["status"] == "open"]
        assert len(found) <= 1
        return found[0] if found else None

    def finish(self, occ: dict[str, Any] | None) -> Any:
        assert occ
        return self.ok("POST", f"/dates/{occ['id']}/finish", {"version": occ["version"]})

    def finish_next(self, saved: dict[str, Any]) -> Any:
        return self.finish(self.open(saved))

    def skip(self, occ: dict[str, Any] | None) -> Any:
        assert occ
        return self.ok("POST", f"/dates/{occ['id']}/skip", {"version": occ["version"]})

    def reopen(self, occ: dict[str, Any]) -> Any:
        return self.ok("POST", f"/dates/{occ['id']}/reopen")["returned"]

    def change(self, saved: dict[str, Any], scope: str = "series", **change: Any) -> tuple[str, dict[str, Any]]:
        """What a form with fresh versions would send. The preview comes from the server, as in `add`."""
        now = self.look(saved)
        occ = next((o for o in now["dates"] if o["status"] == "open"), None)
        form = {
            "draft": {**{f: now["task"][f] for f in draft()}, **change},
            "scope": scope,
            "expect": {"task": now["task"]["version"], "occurrence": occ and {"id": occ["id"], "version": occ["version"]}},
        }
        path = f"/tasks/{saved['task']['id']}"
        status, answer = self.ask("PATCH", path, form)
        if "shown" in answer:
            status, answer = self.ask("PATCH", path, {**form, "shown": answer["shown"]})
        return ("ok" if status == 200 else answer["code"]), answer

    @property
    def coins(self) -> int:
        amount = ledger.balance(self.me.pk)
        assert amount["coins"] == amount["xp"]
        return amount["coins"]


def draft(**change: Any) -> dict[str, Any]:
    empty = {
        "title": "Walk", "notes": "", "listId": None, "dueDate": None, "dueTime": None, "timezone": ZONE, "reminder": None,
        "priority": 0, "tags": [], "assigneeId": None, "effort": "medium", "subtasks": [], "recurrence": None,
    }  # fmt: skip
    return {**empty, **change}


def rule(**change: Any) -> dict[str, Any]:
    return {
        "kind": "calendar", "freq": "day", "interval": 1, "shortMonth": "last-day", "start": TODAY, "end": {"type": "never"}, **change,
    }  # fmt: skip


def after(interval: int = 1, **change: Any) -> dict[str, Any]:
    return {"kind": "after-completion", "interval": interval, "unit": "day", "start": TODAY, "end": {"type": "never"}, **change}


def _everything() -> list[object]:
    return [list(m.objects.order_by("pk").values()) for m in (Task, Occurrence, Reminder, LedgerEntry, Space, RepeatRequest)]


@pytest.fixture
def app(hands: Hands) -> App:
    ServerState.objects.get_or_create(pk=1)
    me = person("robin")
    return App(me, space((me, "owner"), kind="personal", personal_for=me))


@pytest.fixture
def home(app: App) -> tuple[App, App, App]:
    """Robin owns a household. Sam and Alex are members."""
    people = [app.me, person("sam"), person("alex")]
    shared = space((people[0], "owner"), (people[1], "member"), (people[2], "member"))
    robin, sam, alex = (App(p, shared) for p in people)
    return robin, sam, alex


@pytest.fixture(autouse=True)
def _agrees(request: pytest.FixtureRequest) -> Any:
    """Whatever a test did, everything stored still agrees."""
    uses = {"app", "home"} & set(request.fixturenames)
    if uses:
        request.getfixturevalue("app")
    yield
    if uses:
        assert problems() == []


# Every endpoint, as every kind of person. test_accounts.py checks that none is missing.

KINDS = ("signed out", "outsider", "admin outsider", "member", "assignee", "owner")
SEEN = {"version": 1}
TASK_TABLE: dict[tuple[str, str], tuple[object, tuple[int, ...]]] = {
    ("POST", "/spaces/{space_id}/tasks"): (
        lambda _: {"id": str(uuid4()), "draft": draft(), "shown": {"date": None, "here": None}}, (401, 404, 404, 200, 200, 200)),
    ("GET", "/tasks/{task_id}"): (None, (401, 404, 404, 200, 200, 200)),
    ("PATCH", "/tasks/{task_id}"): (
        lambda t: {"draft": {**draft(), "title": "Run"}, "scope": "series",
                   "expect": {"task": 1, "occurrence": {"id": t["open"]["id"], "version": 1}}}, (401, 404, 404, 403, 200, 200)),
    ("PUT", "/tasks/{task_id}/state"): ({"state": "deleted"}, (401, 404, 404, 403, 200, 200)),
    ("POST", "/tasks/{task_id}/duplicate"): (None, (401, 404, 404, 200, 200, 200)),
    ("POST", "/dates/{date_id}/finish"): (SEEN, (401, 404, 404, 403, 200, 403)),
    ("POST", "/dates/{date_id}/skip"): (SEEN, (401, 404, 404, 403, 422, 403)),
    ("POST", "/dates/{date_id}/reopen"): (None, (401, 404, 404, 200, 200, 200)),
    ("PUT", "/dates/{date_id}/due"): ({"date": None, "time": None, "version": 1}, (401, 404, 404, 403, 200, 200)),
    ("PUT", "/dates/{date_id}/claim"): (None, (401, 404, 404, 409, 200, 409)),
    ("DELETE", "/dates/{date_id}/claim"): (None, (401, 404, 404, 403, 200, 403)),
    ("PUT", "/dates/{date_id}/steps/{step_id}"): ({"done": True}, (401, 404, 404, 403, 200, 403)),
    ("POST", "/reminders/{date_id}/snooze"): ({"how": "hour"}, (401, 404, 404, 404, 200, 404)),
    ("POST", "/reminders/{date_id}/dismiss"): (None, (401, 404, 404, 404, 200, 404)),
}  # fmt: skip


@pytest.mark.parametrize("kind", KINDS)
@pytest.mark.parametrize("endpoint", TASK_TABLE, ids=lambda e: " ".join(e))
def test_who_may_do_what(endpoint: tuple[str, str], kind: str, home: tuple[App, App, App]) -> None:
    robin, sam, alex = home
    steps = [{"id": "s1", "title": "Shoes"}]
    saved = robin.add(assigneeId=str(sam.me.pk), subtasks=steps, reminder={"type": "exact", "date": TODAY, "time": "20:00"})
    method, path = endpoint
    body, expected = TASK_TABLE[endpoint]
    at = path.format(space_id=robin.home.pk, task_id=saved["task"]["id"], date_id=saved["open"]["id"], step_id="s1")
    if callable(body):
        body = body(saved)
    stranger = person("stranger")
    stranger.is_admin = kind == "admin outsider"
    stranger.save()
    asker = {"member": alex, "assignee": sam, "owner": robin}.get(kind) or App(stranger, robin.home)
    before = _everything()
    status, answer = send(device(), method, at, body, **headers()) if kind == "signed out" else asker.ask(method, at, body)
    assert status == expected[KINDS.index(kind)], answer
    if status >= 400:
        assert _everything() == before
    if status == 404:
        missing = path.format(space_id=uuid4(), task_id=uuid4(), date_id=uuid4(), step_id="s1")
        assert asker.ask(method, missing, body)[1] == answer, "it can be told apart from one that does not exist"


def test_a_change_must_say_which_request_it_is(app: App) -> None:
    occ = app.add()["open"]
    path = f"/dates/{occ['id']}/finish"
    for left_out in headers():
        sent = {k: v for k, v in headers().items() if k != left_out}
        assert send(app.browser, "POST", path, SEEN, **sent)[0] == 422
    assert app.coins == 0


# Repeating a request


def test_the_same_request_again_gives_the_same_answer(app: App) -> None:
    occ = app.add(recurrence=rule())["open"]
    first = app.ok("POST", f"/dates/{occ['id']}/finish", SEEN, key="press-1")
    assert first["changed"] and first["next"]["dueDate"] == "2027-01-06"
    assert app.ok("POST", f"/dates/{occ['id']}/finish", SEEN, key="press-1") == first
    assert app.ok("POST", f"/dates/{occ['id']}/finish", SEEN) == {"changed": False, "reward": {"coins": 0, "xp": 0}, "next": None}
    assert app.coins == 10


def test_a_request_from_before_a_restore_is_refused(app: App) -> None:
    occ = app.add()["open"]
    old = headers("press-1")
    ServerState.objects.update(epoch=uuid4())
    status, answer = send(app.browser, "POST", f"/dates/{occ['id']}/finish", SEEN, **old)
    assert (status, answer["code"], app.coins) == (409, "restored", 0)


def test_a_restore_after_the_first_copy_still_refuses_the_second(app: App) -> None:
    """The answer from before the restore may be about something the restore took away."""
    occ = app.add()["open"]
    old = headers("press-1")
    assert send(app.browser, "POST", f"/dates/{occ['id']}/finish", SEEN, **old)[0] == 200
    ServerState.objects.update(epoch=uuid4())
    assert send(app.browser, "POST", f"/dates/{occ['id']}/finish", SEEN, **old)[1]["code"] == "restored"
    assert app.coins == 10


def test_a_request_that_waited_a_day_is_refused(app: App, hands: Hands) -> None:
    occ = app.add()["open"]
    old, soon = headers(), headers()
    hands.on(hours=24)
    assert send(app.browser, "POST", f"/dates/{occ['id']}/finish", SEEN, **soon)[0] == 200
    hands.on(seconds=1)
    status, answer = send(app.browser, "POST", f"/dates/{occ['id']}/reopen", None, **old)
    assert (status, answer["code"], app.coins) == (409, "too-old", 10)


def test_a_request_from_the_future_is_refused(app: App, hands: Hands) -> None:
    occ = app.add()["open"]
    hands.on(hours=1)
    ahead = headers()
    hands.on(hours=-1)
    assert send(app.browser, "POST", f"/dates/{occ['id']}/finish", SEEN, **ahead)[1]["code"] == "invalid"


def test_adding_again_with_the_same_id_adds_one(home: tuple[App, App, App]) -> None:
    robin, sam, _ = home
    form = {"id": str(uuid4()), "draft": draft(), "shown": {"date": None, "here": None}}
    path = f"/spaces/{robin.home.pk}/tasks"
    first = robin.ok("POST", path, form)
    assert robin.ok("POST", path, form) == first
    assert sam.no("POST", path, form)[0] == "conflict"
    assert Task.objects.count() == 1


# Finishing


@pytest.mark.django_db(transaction=True)
def test_two_devices_at_once_pay_once_and_take_back_once(app: App) -> None:
    tablet = App(app.me, app.home)
    saved = app.add(recurrence=rule())
    for _ in range(ROUNDS):
        occ = app.open(saved)
        assert occ
        path, seen = f"/dates/{occ['id']}", {"version": occ["version"]}
        did = together(lambda p=path, s=seen: app.ok("POST", f"{p}/finish", s), lambda p=path, s=seen: tablet.ok("POST", f"{p}/finish", s))  # type: ignore[misc]
        assert sorted(d["changed"] for d in did) == [False, True], did
        assert app.coins == 10
        back = together(lambda p=path: app.ok("POST", f"{p}/reopen"), lambda p=path: tablet.ok("POST", f"{p}/reopen"))  # type: ignore[misc]
        assert sorted(b["returned"]["coins"] for b in back) == [0, 10], back
        assert app.coins == 0
    assert LedgerEntry.objects.count() == 2 * ROUNDS


@pytest.mark.django_db(transaction=True)
def test_finishing_while_someone_edits_never_mixes_the_two(home: tuple[App, App, App]) -> None:
    robin, sam, _ = home
    for n in range(ROUNDS):
        saved = robin.add(f"Walk {n}", effort="small")
        occ, task = saved["open"], saved["task"]
        form = {
            "draft": draft(title="Run", effort="large"), "scope": "series",
            "expect": {"task": 1, "occurrence": {"id": occ["id"], "version": 1}},
        }  # fmt: skip
        before = sam.coins
        finish, edit = f"/dates/{occ['id']}/finish", f"/tasks/{task['id']}"
        done, edited = together(lambda p=finish: sam.ask("POST", p, SEEN), lambda p=edit, f=form: robin.ask("PATCH", p, f))  # type: ignore[misc]
        finished = Occurrence.objects.get(pk=occ["id"])
        if done[0] == 200:
            assert (finished.record or {})["title"] == f"Walk {n}" and sam.coins == before + 5
            assert edited[1]["code"] == "stale"
        else:
            assert (done[1]["code"], edited[0], sam.coins) == ("stale", 200, before)


# CI does 200. Fewer here keep a run on a desk short.
ROUNDS = int(os.environ.get("QUESTKEEP_ROUNDS", "40"))


def test_pays_by_effort(app: App) -> None:
    for effort, coins in {"small": 5, "medium": 10, "large": 20}.items():
        assert app.finish(app.add(effort=effort)["open"])["reward"] == {"coins": coins, "xp": coins}
    assert app.coins == 35


def test_opens_the_next_quarterly_date(app: App, hands: Hands) -> None:
    third_tuesday = rule(freq="month", interval=3, start="2027-01-01", month={"mode": "ordinal", "ordinal": 3, "day": "TU"})
    saved = app.add(recurrence=third_tuesday)
    assert saved["open"]["dueDate"] == "2027-01-19"
    hands.set("2027-01-19T18:00:00Z")
    assert app.finish(saved["open"])["next"]["dueDate"] == "2027-04-20"


def test_missed_dates_do_not_pile_up(app: App, hands: Hands) -> None:
    saved = app.add(recurrence=rule())
    hands.set("2027-01-10T18:00:00Z")
    assert app.finish_next(saved)["next"]["dueDate"] == "2027-01-11"


def test_goes_by_the_persons_own_day_late_in_the_evening(app: App, hands: Hands) -> None:
    saved = app.add(recurrence=after(14))
    hands.set("2027-01-06T04:30:00Z")  # 10:30 PM on the 5th in Chicago
    assert app.finish_next(saved)["next"]["dueDate"] == "2027-01-19"


def test_a_finish_shows_what_the_person_saw_or_nothing_happens(app: App) -> None:
    saved = app.add(dueDate=TODAY)
    app.ok("PUT", f"/dates/{saved['open']['id']}/due", {"date": "2027-01-09", "time": None, "version": 1})
    assert app.no("POST", f"/dates/{saved['open']['id']}/finish", SEEN)[0] == "stale"


# Undoing


def test_returns_exactly_what_was_paid_and_removes_the_next_date(app: App) -> None:
    saved = app.add(recurrence=rule(), effort="small")
    app.finish(saved["open"])
    assert app.reopen(saved["open"]) == {"coins": 5, "xp": 5}
    now = app.open(saved)
    assert app.coins == 0 and now and now["id"] == saved["open"]["id"]


def test_never_nets_more_than_one_reward(app: App) -> None:
    saved = app.add(recurrence=rule())
    for _ in range(4):
        app.finish_next(saved)
        app.reopen(saved["open"])
        assert app.reopen(saved["open"]) == {"coins": 0, "xp": 0}
    app.finish_next(saved)
    assert app.coins == 10


def test_gives_back_the_first_amount_even_when_the_effort_changed(app: App) -> None:
    saved = app.add(effort="large")
    app.finish(saved["open"])
    assert app.change(saved, effort="small")[0] == "ok"
    assert app.reopen(saved["open"]) == {"coins": 20, "xp": 20}


def test_only_the_latest_date_can_come_back(app: App) -> None:
    saved = app.add(recurrence=rule())
    app.finish(saved["open"])
    app.finish_next(saved)
    assert "later date" in app.no("POST", f"/dates/{saved['open']['id']}/reopen")[1]
    assert app.coins == 20


def test_can_finish_a_date_again_after_undoing_past_it(app: App) -> None:
    saved = app.add(recurrence=rule())
    second = app.finish(saved["open"])["next"]
    app.finish(second)
    app.reopen(second)
    app.reopen(saved["open"])
    app.finish_next(saved)
    app.finish_next(saved)
    assert app.coins == 20


def test_an_owner_takes_back_a_reward_from_someone_who_left(home: tuple[App, App, App]) -> None:
    robin, sam, alex = home
    saved = robin.add(recurrence=rule())
    sam.finish(saved["open"])
    Person.objects.filter(pk=sam.me.pk).update(rev=1)
    Membership.objects.filter(person=sam.me).delete()
    path = f"/dates/{saved['open']['id']}/reopen"
    assert sam.no("POST", path)[0] == "not-found"
    assert alex.no("POST", path)[0] == "forbidden"
    assert robin.reopen(saved["open"]) == {"coins": 10, "xp": 10}
    assert (sam.coins, robin.coins, Person.objects.get(pk=sam.me.pk).rev) == (0, 0, 2)
    assert robin.reopen(saved["open"]) == {"coins": 0, "xp": 0}


@pytest.mark.parametrize("repeats", [True, False])
@pytest.mark.parametrize("way", ["assigned", "claimed"])
def test_a_date_nobody_can_do_any_more_is_free_again(repeats: bool, way: str, home: tuple[App, App, App]) -> None:
    robin, sam, alex = home
    saved = robin.add(recurrence=rule() if repeats else None, assigneeId=str(sam.me.pk) if way == "assigned" else None)
    occ = saved["open"] if way == "assigned" else sam.ok("PUT", f"/dates/{saved['open']['id']}/claim")["open"]
    sam.finish(occ)
    Person.objects.filter(pk=robin.me.pk).update(is_admin=True)
    accounts.change_person(robin.me.pk, sam.me.pk, False, None)
    robin.reopen(occ)
    assert alex.finish_next(saved)["changed"]


# Skipping and moving


def test_skips_without_paying(app: App) -> None:
    saved = app.add(recurrence=rule())
    assert app.skip(saved["open"])["next"]["dueDate"] == "2027-01-06"
    assert app.skip(saved["open"]) == {"next": None}
    assert app.no("POST", f"/dates/{saved['open']['id']}/finish", SEEN)[0] == "conflict"
    assert app.coins == 0 and app.look(saved)["dates"][0]["status"] == "skipped"
    assert app.no("POST", f"/dates/{app.add()['open']['id']}/skip", SEEN)[0] == "invalid"


def test_moves_one_date_and_leaves_the_series(app: App, hands: Hands) -> None:
    saved = app.add(recurrence=rule(freq="week", weekdays=["TU"]))
    path = f"/dates/{saved['open']['id']}/due"
    moved = app.ok("PUT", path, {"date": "2027-01-07", "time": None, "version": 1})["open"]
    assert (moved["dueDate"], moved["scheduledDate"]) == ("2027-01-07", TODAY)
    hands.set("2027-01-07T18:00:00Z")
    assert app.finish(moved)["next"]["dueDate"] == "2027-01-12"


def test_moving_checks_what_it_is_given(app: App) -> None:
    path = f"/dates/{app.add(recurrence=rule())['open']['id']}/due"
    for wrong in ({"date": "2027-02-30", "time": None}, {"date": TODAY, "time": "25:99"}, {"date": None, "time": None}):
        assert app.no("PUT", path, {**wrong, "version": 1})[0] == "invalid"


def test_taking_the_date_off_a_one_off_takes_its_reminder_too(app: App) -> None:
    saved = app.add(dueDate="2027-01-09", dueTime="10:00", reminder={"type": "at-due"})
    now = app.ok("PUT", f"/dates/{saved['open']['id']}/due", {"date": None, "time": "10:00", "version": 1})
    assert [now["task"][f] for f in ("dueDate", "dueTime", "reminder")] == [None, None, None]
    assert not Reminder.objects.exists()


# Changing a task


def test_changes_one_date_without_touching_the_next(app: App) -> None:
    saved = app.add(recurrence=rule())
    assert app.change(saved, "one", title="Walk with Sam", dueDate=TODAY)[0] == "ok"
    now = app.open(saved)
    assert now and now["override"] == {"title": "Walk with Sam"}
    assert app.finish(now)["next"]["override"] is None
    assert app.look(saved)["dates"][0]["record"]["title"] == "Walk with Sam"


def test_keeps_history_when_the_schedule_changes(app: App) -> None:
    saved = app.add(recurrence=rule())
    app.finish(saved["open"])
    before = app.look(saved)["dates"][0]
    assert app.change(saved, title="Run", recurrence=rule(freq="week", weekdays=["TU", "SA"]))[0] == "ok"
    dates = app.look(saved)["dates"]
    assert dates[0] == before
    assert [(o["dueDate"], o["status"]) for o in dates[1:]] == [("2027-01-09", "open")]  # Tuesday the 5th is already done.
    assert "new schedule" in app.no("POST", f"/dates/{saved['open']['id']}/reopen")[1]


def test_stops_and_starts_repeating(app: App) -> None:
    saved = app.add(recurrence=rule())
    app.finish(saved["open"])
    assert app.change(saved, recurrence=None, dueDate="2027-01-08")[1]["open"]["dueDate"] == "2027-01-08"
    app.finish_next(saved)
    assert app.open(saved) is None
    assert app.change(saved, recurrence=rule(start="2027-01-10"))[1]["open"]["dueDate"] == "2027-01-10"
    assert app.coins == 20


def test_a_new_schedule_never_writes_over_a_finished_date(app: App) -> None:
    saved = app.add(recurrence=rule(start="2027-01-01"))
    app.finish(saved["open"])
    second = app.finish_next(saved)
    assert second["next"]["dueDate"] == "2027-01-07"
    assert app.change(saved, recurrence=rule(interval=4, start="2027-01-02"))[1]["open"]["dueDate"] == "2027-01-10"  # The 6th is done.
    assert app.finish_next(saved)["next"]["dueDate"] == "2027-01-14"


def test_a_schedule_with_no_dates_left_opens_none(app: App) -> None:
    saved = app.add(recurrence=rule())
    app.finish(saved["open"])
    assert app.change(saved, recurrence=rule(end={"type": "until", "date": TODAY}))[1]["open"] is None


def test_a_count_starts_over_with_its_own_schedule(app: App) -> None:
    saved = app.add(recurrence=rule(start="2027-01-04"))
    app.finish_next(saved)
    app.finish_next(saved)
    app.change(saved, recurrence=after(start="2027-01-08", end={"type": "count", "count": 3}))
    done = 0
    while app.open(saved):
        app.finish_next(saved)
        done += 1
    assert done == 3


def test_an_edit_never_overwrites_a_newer_one(app: App) -> None:
    saved = app.add(recurrence=rule())
    path, wanted = f"/tasks/{saved['task']['id']}", draft(title="Run", recurrence=rule(), dueDate=TODAY)
    date_id = saved["open"]["id"]
    for expect in (
        {"task": 2, "occurrence": {"id": date_id, "version": 1}},
        {"task": 1, "occurrence": None},
        {"task": 1, "occurrence": {"id": date_id, "version": 2}},
        {"task": 1, "occurrence": {"id": str(uuid4()), "version": 1}},
    ):
        assert app.no("PATCH", path, {"draft": wanted, "scope": "series", "expect": expect})[0] == "stale"


def test_an_edit_says_which_date_its_form_was_showing(app: App) -> None:
    saved = app.add(recurrence=rule())
    form = {"draft": draft(dueDate=TODAY), "scope": "series", "expect": {"task": 1}, "shown": {"date": TODAY, "here": None}}
    assert app.no("PATCH", f"/tasks/{saved['task']['id']}", form)[0] == "invalid"


def test_whoever_took_a_date_keeps_it_through_a_new_schedule(home: tuple[App, App, App]) -> None:
    robin, sam, _ = home
    saved = robin.add(recurrence=rule())
    sam.ok("PUT", f"/dates/{saved['open']['id']}/claim")
    assert sam.change(saved, recurrence=rule(interval=2))[1]["open"]["override"] == {"assigneeId": str(sam.me.pk)}


# What the preview showed


def test_a_preview_that_disagrees_saves_nothing_and_says_what_the_server_makes_of_it(app: App) -> None:
    form = {"id": str(uuid4()), "draft": draft(recurrence=rule(freq="week", weekdays=["WE"]))}
    path = f"/spaces/{app.home.pk}/tasks"
    status, answer = app.ask("POST", path, {**form, "shown": {"date": TODAY, "here": None}})
    assert (status, answer["code"], answer["shown"]) == (409, "stale", {"date": "2027-01-06", "here": None})
    assert not Task.objects.exists()
    assert app.ok("POST", path, {**form, "shown": answer["shown"]})["open"]["dueDate"] == "2027-01-06"


def test_a_time_in_another_zone_is_checked_as_the_viewer_sees_it(app: App) -> None:
    form = {"id": str(uuid4()), "draft": draft(dueDate="2027-01-08", dueTime="21:00", timezone="Europe/London")}
    path = f"/spaces/{app.home.pk}/tasks"
    shown = {"date": "2027-01-08", "here": {"date": "2027-01-08", "time": "15:00"}}
    assert app.ask("POST", path, {**form, "shown": {**shown, "here": None}})[1]["shown"] == shown
    occ = app.ok("POST", path, {**form, "shown": shown})["open"]
    assert (occ["here"], occ["dueAt"]) == (shown["here"], clock.to_ms(datetime(2027, 1, 8, 21, tzinfo=UTC)))


def test_a_new_schedule_is_never_saved_unseen(app: App) -> None:
    saved = app.add(recurrence=rule())
    form = {
        "draft": draft(recurrence=rule(interval=3)), "scope": "series",
        "expect": {"task": 1, "occurrence": {"id": saved["open"]["id"], "version": 1}},
    }  # fmt: skip
    assert app.no("PATCH", f"/tasks/{saved['task']['id']}", form)[0] == "stale"


# Sharing


def test_claims_and_hands_back(home: tuple[App, App, App]) -> None:
    robin, sam, alex = home
    for repeats in (None, rule()):
        path = f"/dates/{robin.add(recurrence=repeats)['open']['id']}"
        sam.ok("PUT", f"{path}/claim")
        assert alex.no("PUT", f"{path}/claim")[0] == "conflict"
        assert alex.no("POST", f"{path}/finish", {"version": 2})[0] == "forbidden"
        assert robin.no("DELETE", f"{path}/claim")[0] == "forbidden"
        sam.ok("DELETE", f"{path}/claim")
        assert alex.ok("POST", f"{path}/finish", {"version": 3})["changed"]


@pytest.mark.django_db(transaction=True)
def test_two_people_claiming_at_once_leaves_one(home: tuple[App, App, App]) -> None:
    robin, sam, alex = home
    for _ in range(ROUNDS // 2):
        path = f"/dates/{robin.add()['open']['id']}/claim"
        got = together(lambda p=path: sam.ask("PUT", p), lambda p=path: alex.ask("PUT", p))  # type: ignore[misc]
        assert sorted(status for status, _ in got) == [200, 409]


def test_a_list_or_a_person_from_elsewhere_is_refused(home: tuple[App, App, App]) -> None:
    robin, _, _ = home
    stranger = person("stranger")
    theirs = TaskList.objects.create(space=space((stranger, "owner")), name="Theirs", color="forest", icon="leaf")
    path = f"/spaces/{robin.home.pk}/tasks"
    for wrong in ({"listId": str(theirs.pk)}, {"listId": "nope"}, {"assigneeId": str(stranger.pk)}, {"assigneeId": "nope"}):
        assert robin.no("POST", path, {"id": str(uuid4()), "draft": draft(**wrong), "shown": {"date": None, "here": None}})[0] == "invalid"


def test_steps_say_what_they_should_be(app: App) -> None:
    saved = app.add(subtasks=[{"id": "s1", "title": "Shoes"}])
    path = f"/dates/{saved['open']['id']}/steps"
    for done in (True, True, False, False):
        assert app.ok("PUT", f"{path}/s1", {"done": done}) == {"doneSubtasks": ["s1"] if done else []}
    assert app.no("PUT", f"{path}/nope", {"done": True})[0] == "not-found"
    app.finish(saved["open"])  # Checking a step does not make what someone is looking at out of date.
    assert app.no("PUT", f"{path}/s1", {"done": True})[0] == "conflict"


# Putting away and copying


def test_put_away_and_brought_back(app: App) -> None:
    saved = app.add(recurrence=rule())
    path = f"/tasks/{saved['task']['id']}/state"
    for state in ("archived", "deleted"):
        app.ok("PUT", path, {"state": state})
        assert app.no("POST", f"/dates/{saved['open']['id']}/finish", SEEN)[0] == "conflict"
        assert app.no("POST", f"/dates/{saved['open']['id']}/skip", SEEN)[0] == "conflict"
    app.ok("PUT", path, {"state": "active"})
    assert app.finish_next(saved)["changed"]


def test_a_copy_carries_on_from_today(app: App, hands: Hands) -> None:
    saved = app.add("Walk " + "🚲" * 147, recurrence=rule(freq="week", weekdays=["TU"]), subtasks=[{"id": "s1", "title": "Shoes"}])
    hands.set("2027-01-20T18:00:00Z")
    copy = app.ok("POST", f"/tasks/{saved['task']['id']}/duplicate")
    assert copy["open"]["dueDate"] == "2027-01-26"
    assert copy["task"]["title"] == "Walk " + "🚲" * 142 + " (copy)"
    assert copy["task"]["subtasks"][0]["id"] != "s1"


# Reminders


def _due(app: App) -> list[str]:
    return [str(r.pk) for r in reminders.due(app.me.pk)]


def test_rings_snoozes_and_is_dismissed(app: App, hands: Hands) -> None:
    occ = app.add("Call", dueDate=TODAY, dueTime="14:00", reminder={"type": "before", "minutes": 30})["open"]
    assert _due(app) == []
    hands.set("2027-01-05T19:30:00Z")
    assert _due(app) == [occ["id"]]
    app.ok("POST", f"/reminders/{occ['id']}/snooze", {"how": "ten-minutes"})
    assert _due(app) == []
    hands.on(minutes=10)
    assert _due(app) == [occ["id"]]
    app.ok("POST", f"/reminders/{occ['id']}/snooze", {"how": "tomorrow"})
    assert Reminder.objects.get().fire_at == datetime(2027, 1, 6, 15, tzinfo=UTC)
    app.ok("POST", f"/reminders/{occ['id']}/dismiss")
    hands.on(days=3)
    assert _due(app) == []


def test_follows_a_moved_date_and_goes_quiet_when_finished(app: App, hands: Hands) -> None:
    occ = app.add("Call", dueDate=TODAY, reminder={"type": "at-due"})["open"]
    assert _due(app) == [occ["id"]]
    now = app.ok("PUT", f"/dates/{occ['id']}/due", {"date": "2027-01-06", "time": None, "version": 1})["open"]
    assert _due(app) == []
    hands.set("2027-01-06T15:00:00Z")
    assert _due(app) == [occ["id"]]
    app.finish(now)
    assert not Reminder.objects.exists()


def test_goes_to_whoever_has_the_task(home: tuple[App, App, App]) -> None:
    robin, sam, _ = home
    path = f"/dates/{robin.add(dueDate=TODAY, reminder={'type': 'at-due'})['open']['id']}/claim"
    for method, who in (("PUT", sam), ("DELETE", robin)):
        sam.ok(method, path)
        assert Reminder.objects.get().person_id == who.me.pk


def test_unrelated_edits_leave_a_snooze_alone(app: App) -> None:
    saved = app.add("Call", dueDate=TODAY, reminder={"type": "at-due"})
    app.ok("POST", f"/reminders/{saved['open']['id']}/snooze", {"how": "hour"})
    snoozed = Reminder.objects.values().get()
    app.change(saved, notes="Ask about Tuesday")
    assert Reminder.objects.values().get() == snoozed


def test_an_all_day_reminder_follows_the_persons_zone_and_hour(app: App) -> None:
    app.add("Bins", dueDate="2027-01-09", reminder={"type": "at-due"})
    timed = app.add("Call", dueDate="2027-01-09", dueTime="10:00", reminder={"type": "at-due"})["open"]
    rings = lambda: Reminder.objects.exclude(pk=timed["id"]).get().due_at  # noqa: E731
    assert rings() == datetime(2027, 1, 9, 15, tzinfo=UTC)
    app.ok("PATCH", "/me", {"timezone": "Europe/London"})
    assert rings() == datetime(2027, 1, 9, 9, tzinfo=UTC)
    app.ok("PATCH", "/me", {"settings": {"allDayReminderTime": "07:30"}})
    assert rings() == datetime(2027, 1, 9, 7, 30, tzinfo=UTC)
    assert Reminder.objects.get(pk=timed["id"]).due_at == datetime(2027, 1, 9, 16, tzinfo=UTC)


def test_new_clock_rules_move_only_what_has_not_rung(app: App, hands: Hands) -> None:
    """The database pretends the old rules put everything an hour earlier."""
    at_ten = {"dueDate": "2027-01-09", "dueTime": "10:00", "reminder": {"type": "at-due"}}
    waiting, snoozed, dismissed = (app.add(title, **at_ten)["open"]["id"] for title in ("Waiting", "Snoozed", "Dismissed"))
    app.ok("POST", f"/reminders/{dismissed}/dismiss")
    hour = timedelta(hours=1)
    was, soon = Reminder.objects.get(pk=waiting).due_at, hands.at + hour
    Reminder.objects.update(due_at=was - hour, fire_at=was - hour)
    Reminder.objects.filter(pk=snoozed).update(fire_at=soon)
    before = [list(m.objects.order_by("pk").values()) for m in (Task, Occurrence)]
    ServerState.objects.update(clock_rules="2020a")
    assert reminders.follow_clock_rules() == 1
    assert reminders.follow_clock_rules() == 0
    now = {str(r.pk): (r.due_at, r.fire_at) for r in Reminder.objects.all()}
    assert now == {waiting: (was, was), snoozed: (was - hour, soon), dismissed: (was - hour, was - hour)}
    assert before == [list(m.objects.order_by("pk").values()) for m in (Task, Occurrence)]


@pytest.mark.parametrize(("day", "zone"), [("0001-01-01", "Pacific/Kiritimati"), ("9999-12-31", "Pacific/Pago_Pago")])
def test_the_first_and_last_days_there_are(day: str, zone: str, app: App) -> None:
    saved = app.add(dueDate=day, dueTime="23:59", timezone=zone, reminder={"type": "before", "minutes": 60 * 24 * 60})
    assert app.finish(saved["open"])["changed"]


# What the database itself refuses


def _wrong(change: Callable[[], object], name: str) -> None:
    with pytest.raises(IntegrityError, match=name), transaction.atomic():
        change()
        with connection.cursor() as cursor:
            cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")


def test_the_database_holds_the_rules_too(home: tuple[App, App, App]) -> None:
    robin, sam, _ = home
    saved = robin.add(recurrence=rule(), reminder={"type": "at-due"}, assigneeId=str(sam.me.pk))
    sam.finish(saved["open"])
    done, now_open = Occurrence.objects.get(status="done"), Occurrence.objects.get(status="open")
    task, paid = Task.objects.get(), LedgerEntry.objects.get()
    stranger = person("stranger")
    elsewhere = space((stranger, "owner"))
    lists = TaskList.objects.create(space=elsewhere, name="Theirs", color="forest", icon="leaf")

    def again(**change: Any) -> Callable[[], object]:
        row = {f.attname: getattr(now_open, f.attname) for f in Occurrence._meta.concrete_fields}
        return lambda: Occurrence.objects.create(**{**row, "id": uuid4(), **change})

    def entry(**change: Any) -> Callable[[], object]:
        row = {"person": sam.me, "kind": "task-reversal", "coins": -10, "xp": -10, "key": "x", "occurrence_id": done.pk, "reverses": paid}
        return lambda: LedgerEntry.objects.create(**{**row, "created_at": clock.now(), **change})

    _wrong(again(key="other", position=9), "occurrence_one_open")
    settled = {"status": "skipped", "settled_at": clock.now(), "settled_by_id": sam.me.pk, "record": {}}
    _wrong(again(**settled, position=9), "occurrence_key_once")
    _wrong(again(**settled, key="other"), "occurrence_place_once")
    _wrong(again(**{**settled, "settled_by_id": None}, key="other", position=9), "occurrence_settled_whole")
    _wrong(lambda: Occurrence.objects.filter(pk=now_open.pk).update(record={}), "occurrence_settled_whole")
    _wrong(again(**settled, key="other", position=9, space_id=elsewhere.pk), "occurrence_task_same_space")
    _wrong(lambda: Task.objects.filter(pk=task.pk).update(list=lists), "task_list_same_space")
    _wrong(lambda: Task.objects.filter(pk=task.pk).update(assignee=stranger), "task_assignee_is_member")
    _wrong(lambda: Reminder.objects.update(person=stranger), "reminder_person_is_member")
    _wrong(entry(person=robin.me), "ledger_returns_to_payee")
    _wrong(entry(kind="task-reward", coins=10, xp=10, reverses=None, key=paid.key), "ledger_key_once")
    _wrong(entry(coins=10), "ledger_kind_fits")
    entry()()
    _wrong(entry(key="y"), "reverses_id")
    LedgerEntry.objects.filter(kind="task-reversal").delete()


def test_dates_hold_uuids_the_app_can_send_back(app: App) -> None:
    assert UUID(app.add()["open"]["id"])


def test_a_year_ends_between_two_finishes(app: App, hands: Hands) -> None:
    hands.set("2028-01-01T05:59:59+00:00")
    eve = app.open(app.add("Walk", dueDate="2027-12-31", recurrence=rule(start="2027-12-31")))
    assert app.finish(eve)["next"]["dueDate"] == "2028-01-01"
    assert app.ok("GET", "/changes")["today"] == "2027-12-31"
    hands.on(seconds=2)
    assert app.ok("GET", "/changes")["today"] == "2028-01-01"
    assert app.finish(eve) == {"changed": False, "reward": {"coins": 0, "xp": 0}, "next": None}, "the same date is paid once"
    assert ledger.balance(app.me.pk)["coins"] == 10
