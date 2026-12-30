"""Smaller rules about tasks, dates, reminders, and repeated requests. Each of these was once broken on purpose and nothing noticed."""

import json
from datetime import UTC, datetime, timedelta
from threading import Event
from uuid import UUID, uuid4

import pytest
from django.db import connection, transaction
from django.test.utils import CaptureQueriesContext

from household import clock, reminders, tasks
from household.check import problems
from household.models import LedgerEntry, Membership, Occurrence, Person, Reminder, ServerState, Task, TaskList
from household.writing import changing

from .kit import headers, person, send, space, together, until_someone_waits
from .test_tasks import SEEN, TODAY, App, Hands, _agrees, _due, after, app, draft, hands, home, rule  # noqa: F401 (some are fixtures)

pytestmark = pytest.mark.django_db
AT_TEN = {"dueDate": "2027-01-09", "dueTime": "10:00", "reminder": {"type": "at-due"}}


# Who may change one date, and who the whole series


def test_one_date_and_the_whole_series_have_their_own_rules(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, alex = home
    saved = robin.add(recurrence=rule(), assigneeId=str(sam.me.pk))
    assert robin.change(saved, "one", dueDate=TODAY, assigneeId=str(alex.me.pk))[0] == "ok"
    path = f"/tasks/{saved['task']['id']}"
    assert alex.change(saved, "one", dueDate=TODAY, assigneeId=str(alex.me.pk), title="Alex can change the one they have")[0] == "ok"
    assert alex.change(saved, title="and not the series")[0] == "forbidden"
    assert alex.no("PUT", f"{path}/state", {"state": "deleted"})[0] == "forbidden"
    assert sam.change(saved, "one", dueDate=TODAY, title="Sam cannot change a date Alex has")[0] == "forbidden"
    assert sam.change(saved, title="and can change the series")[0] == "ok"
    assert sam.ok("PUT", f"{path}/state", {"state": "archived"})


def test_a_form_never_lands_on_a_date_it_did_not_show(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, alex = home
    saved = robin.add(recurrence=rule())
    path, first = f"/tasks/{saved['task']['id']}", {"id": saved["open"]["id"], "version": 1}
    form = {"draft": draft(title="Only the 5th", dueDate=TODAY), "scope": "one", "expect": {"task": 1, "occurrence": first}}
    alex.finish(saved["open"])
    assert robin.no("PATCH", path, form)[0] == "stale"
    second = sam.open(saved)
    assert second
    sam.ok("PUT", f"/dates/{second['id']}/claim")
    form["expect"] = {"task": 1, "occurrence": {"id": second["id"], "version": 1}}
    for scope in ("one", "series"):
        assert robin.no("PATCH", path, {**form, "scope": scope})[0] == "stale", "Sam took it since"


def test_moving_and_skipping_check_the_version_too(app: App) -> None:  # noqa: F811
    saved = app.add(recurrence=rule())
    path = f"/dates/{saved['open']['id']}"
    app.ok("PUT", f"{path}/due", {"date": "2027-01-07", "time": None, "version": 1})
    assert app.no("PUT", f"{path}/due", {"date": "2027-01-08", "time": None, "version": 1})[0] == "stale"
    assert app.no("POST", f"{path}/skip", SEEN)[0] == "stale"


# Repeating a request


def test_one_key_belongs_to_one_request(app: App) -> None:  # noqa: F811
    first, second = (app.add(title)["open"]["id"] for title in ("Walk", "Run"))
    app.ok("POST", f"/dates/{first}/finish", SEEN, key="press")
    assert app.ask("POST", f"/dates/{second}/finish", SEEN, key="press")[1]["code"] == "conflict"
    app.ok("PUT", f"/dates/{second}/claim", key="take")
    assert app.ask("DELETE", f"/dates/{second}/claim", key="take")[1]["code"] == "conflict"
    assert app.coins == 10


def test_a_repeat_is_answered_after_its_date_is_gone(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, alex = home
    saved = robin.add(recurrence=rule(), reminder={"type": "at-due"})
    following = robin.finish(saved["open"])["next"]["id"]
    asks = [("PUT", f"/dates/{following}/claim", None, "a"), ("POST", f"/reminders/{following}/dismiss", None, "b")]
    answers = [sam.ok(*ask) for ask in asks]
    robin.reopen(saved["open"])
    assert [sam.ok(*ask) for ask in asks] == answers
    assert alex.ask(*asks[0])[0] == 404, "the key is Sam's own"
    Membership.objects.filter(person=sam.me, space=robin.home).delete()
    assert [sam.ask(*ask)[0] for ask in asks] == [404, 404], "someone who left gets no old answer"


@pytest.mark.parametrize("key", ["a b", "a\0", "ä", "k" * 81, ""])
def test_a_key_is_plain_and_short(key: str, app: App) -> None:  # noqa: F811
    form = {"id": str(uuid4()), "draft": draft(), "shown": {"date": None, "here": None}}
    path = f"/spaces/{app.home.pk}/tasks"
    assert send(app.browser, "POST", path, form, **{**headers(), "Idempotency-Key": key})[0] == 422
    assert send(app.browser, "POST", path, form, **{**headers(), "Idempotency-Key": "k" * 80})[0] == 200, "only the key was wrong"


def test_a_request_from_before_a_restore_says_so_even_when_its_date_is_gone(app: App, hands: Hands) -> None:  # noqa: F811
    """A date added after the backup is gone once it is restored. "That date is gone" would send a person looking for it."""
    old = headers("press")
    ask = lambda: send(app.browser, "POST", f"/dates/{uuid4()}/finish", SEEN, **old)[1]["code"]  # noqa: E731
    assert ask() == "not-found"
    hands.on(hours=25)
    assert ask() == "too-old"
    ServerState.objects.update(epoch=uuid4())
    assert ask() == "restored"


def test_an_id_from_another_space_of_ones_own_is_not_the_same_task(app: App) -> None:  # noqa: F811
    first = app.add("Walk")
    other = App(app.me, space((app.me, "owner")))
    form = {"id": first["task"]["id"], "draft": draft(title="Run"), "shown": {"date": None, "here": None}}
    assert other.no("POST", f"/spaces/{other.home.pk}/tasks", form)[0] == "conflict"


def test_an_empty_time_is_no_time(app: App) -> None:  # noqa: F811
    saved = app.add(dueDate=TODAY, dueTime="")
    assert (saved["task"]["dueTime"], saved["open"]["dueTime"]) == (None, None)
    assert problems() == []


def test_a_step_that_left_the_task_does_not_come_back_with_a_date(app: App) -> None:  # noqa: F811
    steps = [{"id": "s1", "title": "Fill the can"}, {"id": "s2", "title": "Water"}]
    saved = app.add(recurrence=rule(), subtasks=steps)
    for step in ("s1", "s2"):
        app.ok("PUT", f"/dates/{saved['open']['id']}/steps/{step}", {"done": True})
    app.finish(saved["open"])
    assert app.change(saved, subtasks=steps[1:])[0] == "ok"
    app.reopen(saved["open"])
    now_open = app.open(saved)
    assert now_open
    assert now_open["doneSubtasks"] == ["s2"]
    assert problems() == []


def test_a_snooze_rings_again(app: App, hands: Hands) -> None:  # noqa: F811
    saved = app.add(dueDate=TODAY, reminder={"type": "at-due"})
    Reminder.objects.update(delivered_at=clock.now())
    app.ok("POST", f"/reminders/{saved['open']['id']}/snooze", {"how": "hour"})
    assert Reminder.objects.get().delivered_at is None


def test_new_clock_rules_take_spaces_in_the_order_every_write_does() -> None:
    """Two that took them in different orders could wait for each other forever."""
    ServerState.objects.get_or_create(pk=1)
    ServerState.objects.update(clock_rules="old")
    with CaptureQueriesContext(connection) as asked:
        reminders.follow_clock_rules()
    (locks,) = [q["sql"] for q in asked if 'FROM "household_space"' in q["sql"] and "FOR UPDATE" in q["sql"]]
    assert 'ORDER BY "household_space"."id" ASC' in locks


def test_an_id_used_elsewhere_is_refused_and_says_nothing_early(app: App) -> None:  # noqa: F811
    stranger = person("stranger")
    theirs = App(stranger, space((stranger, "owner"))).add()["task"]["id"]
    path, shown = f"/spaces/{app.home.pk}/tasks", {"date": None, "here": None}
    for wrong in ({"draft": draft(title="")}, {"shown": {"date": "x", "here": None}}):
        used, free = (app.ask("POST", path, {"id": i, "draft": draft(), "shown": shown, **wrong}) for i in (theirs, str(uuid4())))
        assert used == free
    assert app.no("POST", path, {"id": theirs, "draft": draft(), "shown": shown})[0] == "conflict"


@pytest.mark.django_db(transaction=True)
def test_two_people_adding_with_one_id_at_once(app: App) -> None:  # noqa: F811
    other = person("other")
    theirs = App(other, space((other, "owner")))
    for _ in range(10):
        form = {"id": str(uuid4()), "draft": draft(), "shown": {"date": None, "here": None}}
        got = together(*[lambda a=a, f=form: a.ask("POST", f"/spaces/{a.home.pk}/tasks", f)[0] for a in (app, theirs)])
        assert sorted(got) == [200, 409], got


def test_too_much_at_once_is_refused_and_not_a_crash(app: App) -> None:  # noqa: F811
    big = {"id": str(uuid4()), "draft": draft(notes="x" * 3_000_000), "shown": {"date": None, "here": None}}
    assert app.no("POST", f"/spaces/{app.home.pk}/tasks", big) == ("invalid", "That is too much to save at once.")


# Coins of someone who is erased, and two changes that meet


@pytest.mark.django_db(transaction=True)
def test_a_reward_erased_a_moment_ago_is_not_taken_back(app: App) -> None:  # noqa: F811
    occ, held = app.add()["open"], Event()
    app.finish(occ)

    def erase() -> None:
        with transaction.atomic():
            Person.objects.select_for_update(no_key=True).get(pk=app.me.pk)
            LedgerEntry.objects.all().delete()
            held.set()
            until_someone_waits()

    def undo() -> object:
        assert held.wait(10)
        # Not through the API, which would wait for this person earlier, for another reason.
        return tasks.reopen(app.me.pk, UUID(occ["id"]))

    assert together(erase, undo) == [None, {"returned": {"coins": 0, "xp": 0}}]
    assert not LedgerEntry.objects.exists()


@pytest.mark.django_db(transaction=True)
def test_a_new_zone_waits_for_a_date_being_moved(app: App) -> None:  # noqa: F811
    occ, held = app.add(dueDate="2027-01-09", reminder={"type": "at-due"})["open"], Event()

    def move() -> None:
        with transaction.atomic():
            tasks.move(app.me.pk, UUID(occ["id"]), "2027-01-20", None, 1)
            held.set()
            until_someone_waits()

    def fly() -> object:
        assert held.wait(10)
        return app.ask("PATCH", "/me", {"timezone": "Europe/London"})[0]

    assert together(move, fly) == [None, 200]
    assert Reminder.objects.get().due_at == datetime(2027, 1, 20, 9, tzinfo=UTC)


@pytest.mark.django_db(transaction=True)
def test_new_clock_rules_wait_for_a_date_being_moved(app: App) -> None:  # noqa: F811
    occ, held = app.add(**AT_TEN)["open"], Event()
    ServerState.objects.update(clock_rules="2020a")
    Reminder.objects.update(due_at=datetime(2027, 1, 9, 15, tzinfo=UTC), fire_at=datetime(2027, 1, 9, 15, tzinfo=UTC))

    def move() -> None:
        with changing(app.me.pk, spaces=[app.home.pk]):
            held.set()
            until_someone_waits()
            tasks.move(app.me.pk, UUID(occ["id"]), "2027-01-20", "10:00", 1)

    def upgrade() -> object:
        assert held.wait(10)
        return reminders.follow_clock_rules()

    assert together(move, upgrade) == [None, 0]
    assert Reminder.objects.get().due_at == datetime(2027, 1, 20, 16, tzinfo=UTC)


# Reopening


def test_nothing_comes_back_while_its_task_is_put_away(app: App) -> None:  # noqa: F811
    saved = app.add()
    app.finish(saved["open"])
    for state in ("archived", "deleted"):
        app.ok("PUT", f"/tasks/{saved['task']['id']}/state", {"state": state})
        assert app.no("POST", f"/dates/{saved['open']['id']}/reopen")[0] == "conflict"
    assert app.coins == 10


def test_a_one_off_comes_back_on_the_date_the_task_has_now(app: App) -> None:  # noqa: F811
    saved = app.add(dueDate=TODAY)
    app.finish(saved["open"])
    assert app.change(saved, dueDate="2027-01-20", dueTime="08:00")[0] == "ok"
    app.reopen(saved["open"])
    now = app.open(saved)
    assert now and (now["scheduledDate"], now["dueDate"], now["dueTime"]) == ("2027-01-20", "2027-01-20", "08:00")


def test_a_date_comes_back_at_the_time_its_new_zone_goes_by(app: App) -> None:  # noqa: F811
    saved = app.add(recurrence=rule(), dueDate=TODAY, dueTime="09:00")
    app.finish(saved["open"])
    assert app.change(saved, timezone="Europe/London", dueTime="15:00")[0] == "ok"
    app.reopen(saved["open"])
    now = app.open(saved)
    assert now and (now["dueDate"], now["dueTime"]) == (TODAY, "15:00")


def test_an_old_reminder_comes_back_without_a_second_notification(app: App, hands: Hands) -> None:  # noqa: F811
    occ = app.add(dueDate=TODAY, dueTime="10:00", reminder={"type": "at-due"})["open"]
    hands.on(hours=2)
    app.finish(occ)
    app.reopen(occ)
    assert _due(app) == [occ["id"]]
    assert Reminder.objects.get().delivered_at == hands.at


# What follows


def test_the_date_after_steps_over_one_already_done(app: App) -> None:  # noqa: F811
    saved = app.add(recurrence=rule(interval=2))
    app.finish(saved["open"])  # The 5th
    app.finish_next(saved)  # and the 7th, early.
    assert app.change(saved, recurrence=rule())[1]["open"]["dueDate"] == "2027-01-06"
    assert app.finish_next(saved)["next"]["dueDate"] == "2027-01-08"


def test_counting_from_completion_uses_the_persons_own_day(app: App, hands: Hands) -> None:  # noqa: F811
    saved = app.add(recurrence=after(14), timezone="Europe/London")
    hands.set("2027-01-06T04:30:00Z")  # Still the 5th in Chicago, and the 6th in London.
    assert app.finish_next(saved)["next"]["dueDate"] == "2027-01-19"


# Editing


def test_a_series_edit_replaces_only_the_same_field_of_one_date(app: App) -> None:  # noqa: F811
    saved = app.add(recurrence=rule(), dueDate=TODAY, dueTime="09:00")
    app.change(saved, "one", title="Just today", notes="Bring water", dueDate=TODAY, dueTime="09:00")
    assert app.change(saved, title="Run", dueTime="10:00")[0] == "ok"
    now = app.open(saved)
    assert now and (now["override"], now["dueTime"]) == ({"notes": "Bring water"}, "10:00")


def test_a_named_assignee_beats_a_claim(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, alex = home
    saved = robin.add(recurrence=rule())
    sam.ok("PUT", f"/dates/{saved['open']['id']}/claim")
    answer = robin.change(saved, recurrence=rule(interval=2), assigneeId=str(alex.me.pk))[1]
    assert (answer["open"]["override"], answer["task"]["assigneeId"]) == (None, str(alex.me.pk))


def test_a_removed_step_is_no_longer_done(app: App) -> None:  # noqa: F811
    steps = [{"id": "s1", "title": "Shoes"}, {"id": "s2", "title": "Water"}]
    saved = app.add(subtasks=steps)
    for step in steps:
        app.ok("PUT", f"/dates/{saved['open']['id']}/steps/{step['id']}", {"done": True})
    assert app.change(saved, subtasks=steps[1:])[1]["open"]["doneSubtasks"] == ["s2"]


def test_an_ordinary_edit_checks_what_was_shown(app: App) -> None:  # noqa: F811
    saved = app.add(dueDate=TODAY)
    form = {
        "draft": draft(title="Run", dueDate=TODAY), "scope": "series", "shown": {"date": "2027-01-06", "here": None},
        "expect": {"task": 1, "occurrence": {"id": saved["open"]["id"], "version": 1}},
    }  # fmt: skip
    assert app.no("PATCH", f"/tasks/{saved['task']['id']}", form)[0] == "stale"


def test_history_keeps_the_lists_name(app: App) -> None:  # noqa: F811
    here = TaskList.objects.create(space=app.home, name="Garden", color="forest", icon="leaf")
    saved = app.add(listId=str(here.pk))
    app.finish(saved["open"])
    TaskList.objects.update(name="Yard")
    record = app.look(saved)["dates"][0]["record"]
    assert (record["listName"], record["listId"], record["settledByName"]) == ("Garden", str(here.pk), "Robin")


# Reminders


def test_giving_a_date_its_moment_again_rings_again(app: App) -> None:  # noqa: F811
    occ = app.add(dueDate="2027-01-09", reminder={"type": "at-due"})["open"]
    app.ok("POST", f"/reminders/{occ['id']}/dismiss")
    app.ok("PUT", f"/dates/{occ['id']}/due", {"date": "2027-01-09", "time": "09:00", "version": 1})  # When all-day ones ring too.
    assert Reminder.objects.get().status == "scheduled"


def test_one_that_rang_does_not_go_away_with_a_new_hour(app: App, hands: Hands) -> None:  # noqa: F811
    occ = app.add(dueDate=TODAY, reminder={"type": "at-due"})["open"]
    hands.on(minutes=5)
    app.ok("PATCH", "/me", {"settings": {"allDayReminderTime": "18:00"}})
    assert _due(app) == [occ["id"]]


def test_one_long_past_stays_quiet(app: App) -> None:  # noqa: F811
    app.add(dueDate="2027-01-02", reminder={"type": "at-due"})
    assert _due(app) == []


def test_snoozing_brings_a_dismissed_one_back(app: App, hands: Hands) -> None:  # noqa: F811
    occ = app.add(dueDate=TODAY, reminder={"type": "at-due"})["open"]
    app.ok("POST", f"/reminders/{occ['id']}/dismiss")
    app.ok("POST", f"/reminders/{occ['id']}/snooze", {"how": "hour"})
    hands.on(hours=1)
    assert _due(app) == [occ["id"]]


def test_a_task_put_away_does_not_ring(app: App) -> None:  # noqa: F811
    saved = app.add(dueDate=TODAY, reminder={"type": "at-due"})
    assert len(_due(app)) == 1
    app.ok("PUT", f"/tasks/{saved['task']['id']}/state", {"state": "archived"})
    assert _due(app) == []


def test_the_owner_hears_when_whoever_added_it_has_left(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, _ = home
    saved = sam.add(dueDate="2027-01-09", reminder={"type": "at-due"})
    Reminder.objects.all().delete()
    Membership.objects.filter(person=sam.me, space=robin.home).delete()
    robin.ok("PUT", f"/tasks/{saved['task']['id']}/state", {"state": "active"})
    assert Reminder.objects.get().person_id == robin.me.pk


# The check


def test_the_check_reads_past_what_it_cannot_read(app: App) -> None:  # noqa: F811
    """It names what is wrong, never quotes it, and still looks at everything else."""
    broken, fine = app.add(recurrence=rule(), reminder={"type": "at-due"}), app.add(dueDate=TODAY)
    app.finish(broken["open"])
    task, done = Task.objects.filter(pk=broken["task"]["id"]), Occurrence.objects.filter(pk=broken["open"]["id"])
    now_open = Occurrence.objects.filter(task=broken["task"]["id"], status="open")
    secret = "heronry"
    app.finish(fine["open"])
    LedgerEntry.objects.filter(occurrence_id=fine["open"]["id"]).update(coins=20, xp=20)
    (other,) = problems()
    whole = done.get().record
    for rows, change in [
        (task, {"reminder": {"type": secret}}), (task, {"effort": secret}), (task, {"priority": 99}), (task, {"timezone": secret}),
        (task, {"recurrence": {}}), (task, {"subtasks": [secret]}), (now_open, {"override": {"assigneeId": secret}}),
        (now_open, {"due_date": secret[:10]}), (now_open, {"scheduled_date": "2027-01-07"}), (now_open, {"scheduled_date": None}),
        (now_open, {"done_steps": [secret]}), (task, {"version": 0}), (now_open, {"version": 0}), (now_open, {"due_time": ""}),
        (task, {"recurrence": rule(interval=0)}), (task, {"recurrence": rule(freq="week", weekdays=[])}),
        (task, {"recurrence": rule(end={"type": "until", "date": secret})}), (task, {"reminder": {"type": "before", "minutes": -5}}),
        (done, {"record": {**whole, "title": ""}}), (done, {"record": {**whole, "priority": 9}}), (done, {"record": {}}),
        (done, {"record": {"effort": secret}}),
    ]:  # fmt: skip
        was = {f: rows.values_list(f, flat=True).get() for f in change}
        rows.update(**change)
        found = problems()
        assert other in found and len(found) > 1, (change, found)
        assert secret not in json.dumps(found), change
        rows.update(**was)
        assert problems() == [other]
    LedgerEntry.objects.update(coins=10, xp=10)


@pytest.mark.parametrize("again", [False, True])
def test_the_check_misses_no_lost_date(again: bool, app: App) -> None:  # noqa: F811
    saved = app.add(recurrence=rule())
    app.finish(saved["open"])
    if again:
        app.change(saved, recurrence=rule(interval=3))
    else:
        Occurrence.objects.filter(status="done").update(successor_id=None)
    row = Occurrence.objects.filter(status="open").values().get()
    Reminder.objects.all().delete()
    Occurrence.objects.filter(status="open").delete()
    assert problems() == [f"task {saved['task']['id']} should have an open date"]
    Occurrence.objects.create(**row)
    Occurrence.objects.filter(status="done", revision=row["revision"]).update(successor_id=row["id"])


def test_the_check_sees_a_reminder_that_goes_to_someone_else(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, _ = home
    saved = robin.add(dueDate="2027-01-09", reminder={"type": "at-due"})
    Reminder.objects.update(person=sam.me)
    assert problems() == [f"the reminder for date {saved['open']['id']} goes to the wrong person"]
    Reminder.objects.update(person=robin.me)


def test_the_check_sees_a_date_paid_more_often_than_it_says(app: App) -> None:  # noqa: F811
    """The next finish would ask for a payment that was already made, and fail."""
    saved = app.add()
    app.finish(saved["open"])
    app.reopen(saved["open"])
    assert problems() == []
    Occurrence.objects.update(completions=0)
    assert problems() == [f"date {saved['open']['id']} was finished more often than it says"]
    Occurrence.objects.update(completions=1)


def test_a_schedule_that_ended_far_from_home_needs_no_date(app: App, hands: Hands) -> None:  # noqa: F811
    """It is the 6th in Tokyo while it is still the 5th where the task is. The app went by the person's day."""
    app.me.timezone = "Asia/Tokyo"
    app.me.save()
    last_day = {"type": "until", "date": "2027-01-06"}
    changed = app.add(recurrence=rule())
    app.finish(changed["open"])
    app.change(changed, recurrence=after(start="2027-01-06", end=last_day))
    for repeats in (rule(end=last_day), after(end=last_day)):
        app.finish(app.add(recurrence=repeats)["open"])
    assert problems() == []
    app.me.timezone = "America/Chicago"
    app.me.save()
    hands.on(days=40)
    assert problems() == []


def test_a_schedule_that_ran_out_needs_no_date(app: App, hands: Hands) -> None:  # noqa: F811
    for n, end in enumerate([{"type": "count", "count": 2}, {"type": "until", "date": "2027-01-06"}]):
        for repeats in (rule(end=end), after(end=end)):
            saved = app.add(f"Walk {n}", recurrence=repeats)
            while app.open(saved):
                app.finish_next(saved)
                hands.on(hours=20)
            hands.set("2027-01-05T15:00:00Z")
    hands.on(days=30)
    assert problems() == []
    assert clock.now() - timedelta(days=30) == datetime(2027, 1, 5, 15, tzinfo=UTC)
