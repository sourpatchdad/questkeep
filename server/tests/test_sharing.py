"""Spaces that people share, asked for the way the app asks."""

import json
import re
import time
from collections.abc import Callable, Iterable
from datetime import timedelta
from io import StringIO
from uuid import UUID, uuid4

import pytest
from django.core.management import CommandError, call_command
from django.db import connection, transaction
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from household import accounts, limits, reminders, sharing
from household.check import problems
from household.models import LedgerEntry, Membership, Occurrence, Person, Reminder, SecurityEvent, Space, SpaceInvitation, Task, Tries

from .kit import device, headers, person, send, space, together
from .test_tasks import TODAY, App, Hands, _agrees, app, hands, home, rule  # noqa: F401 (some are fixtures)

pytestmark = pytest.mark.django_db
RING = {"dueDate": TODAY, "dueTime": "18:00", "reminder": {"type": "at-due"}}


def joins(robin: App, name: str, shared: Space | None = None) -> App:
    """Someone new to the server, asked in and come in."""
    who = person(name)
    own, at = space((who, "owner"), kind="personal", personal_for=who), shared or robin.home
    robin.ok("POST", f"/spaces/{at.pk}/invitations", {"username": name})
    theirs = App(who, own)
    asked = theirs.ok("GET", "/state")["invitations"]
    assert theirs.ok("PUT", f"/invitations/{asked[-1]['id']}", {"accept": True}) == {"space": str(at.pk)}
    return App(who, at)


def people(app: App) -> dict[str, str]:  # noqa: F811
    return {m["name"]: m["role"] for m in app.ok("GET", f"/state?space={app.home.pk}")["space"]["members"]}


# Every endpoint, as every kind of person

KINDS = ("signed out", "outsider", "admin outsider", "member", "admin", "owner")
NOT_IN = (401, 404, 404)
SHARE_TABLE: dict[tuple[str, str], tuple[Callable[[dict[str, str]], object] | None, tuple[int, ...]]] = {
    ("POST", "/spaces"): (lambda _: {"name": "Oak Lane", "kind": "household", "plain": False}, (401, 200, 200, 200, 200, 200)),
    ("DELETE", "/spaces/{space_id}"): (None, (*NOT_IN, 403, 403, 200)),
    ("POST", "/spaces/{space_id}/invitations"): (lambda _: {"username": "jo"}, (*NOT_IN, 403, 200, 200)),
    ("DELETE", "/invitations/{invitation_id}"): (None, (*NOT_IN, 403, 200, 200)),
    # Only the person who was asked can answer, and none of these was.
    ("PUT", "/invitations/{invitation_id}"): (lambda _: {"accept": True}, (*NOT_IN, 404, 404, 404)),
    ("PUT", "/spaces/{space_id}/owner"): (lambda at: {"person": at["person_id"]}, (*NOT_IN, 403, 403, 200)),
    ("PATCH", "/spaces/{space_id}/members/{person_id}"): (lambda _: {"role": "admin"}, (*NOT_IN, 403, 403, 200)),
    ("DELETE", "/spaces/{space_id}/members/{person_id}"): (None, (*NOT_IN, 403, 200, 200)),
}


@pytest.mark.parametrize("kind", KINDS)
@pytest.mark.parametrize("endpoint", SHARE_TABLE, ids=lambda e: " ".join(e))
def test_who_may_do_what(endpoint: tuple[str, str], kind: str, home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, alex = home
    lee = person("lee")
    Membership.objects.create(space=robin.home, person=lee, role="admin")
    stranger = person("stranger")
    Person.objects.filter(pk=stranger.pk).update(is_admin=kind == "admin outsider")
    own = space((stranger, "owner"), kind="personal", personal_for=stranger)
    asker = {"member": sam, "admin": App(lee, robin.home), "owner": robin}.get(kind) or App(stranger, own)
    asked = robin.ok("POST", f"/spaces/{robin.home.pk}/invitations", {"username": "nobody-yet"})
    at = {"space_id": str(robin.home.pk), "person_id": str(alex.me.pk), "invitation_id": asked["id"]}
    (method, path), (body, expected) = endpoint, SHARE_TABLE[endpoint]
    form = body(at) if body else None
    if kind == "signed out":
        status, answer = send(device(), method, path.format(**at), form, **headers())
    else:
        status, answer = asker.ask(method, path.format(**at), form)
    assert status == expected[KINDS.index(kind)], answer
    if status == 404:
        nowhere = {**at, "space_id": str(uuid4()), "invitation_id": str(uuid4())}
        assert asker.ask(method, path.format(**nowhere), form)[1] == answer, "it can be told apart from one that does not exist"


# Coming in


def test_someone_makes_a_space_and_another_person_comes_in(app: App) -> None:  # noqa: F811
    made = app.ok("POST", "/spaces", {"name": "  Maple   Street ", "kind": "household", "plain": False})
    assert (made["name"], made["kind"], made["plain"]) == ("Maple Street", "household", False)
    shared = App(app.me, Space.objects.get(pk=made["id"]))
    shared.add("Water the plants")
    sam = joins(shared, "sam")
    assert people(sam) == {"Robin": "owner", "Sam": "member"}
    assert [t["title"] for t in sam.ok("GET", f"/state?space={made['id']}")["space"]["tasks"]] == ["Water the plants"]
    assert sam.ok("GET", "/state")["invitations"] == [], "it was used"
    assert SpaceInvitation.objects.count() == 0


def test_an_invitation_shows_by_itself_and_can_be_declined_or_cancelled(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, _ = home
    jo = person("jo")
    hers = App(jo, space((jo, "owner"), kind="personal", personal_for=jo))
    before = hers.ok("GET", "/changes")["me"]
    sent = robin.ok("POST", f"/spaces/{robin.home.pk}/invitations", {"username": " JO "})
    assert hers.ok("GET", "/changes")["me"] > before, "her device would not hear of it"
    [got] = hers.ok("GET", "/state")["invitations"]
    assert (got["space"], got["kind"], got["from"]) == ("Maple Street", "household", "Robin")
    seen = lambda a: [x["username"] for x in a.ok("GET", f"/state?space={robin.home.pk}")["space"]["invited"]]  # noqa: E731
    assert (seen(robin), seen(sam)) == (["jo"], []), "only those who may cancel it see it"
    assert hers.ok("PUT", f"/invitations/{got['id']}", {"accept": False}) == {"space": None}
    assert hers.no("PUT", f"/invitations/{got['id']}", {"accept": True})[0] == "not-found"
    assert "Jo" not in people(robin)

    again = robin.ok("POST", f"/spaces/{robin.home.pk}/invitations", {"username": "jo"})
    assert again["id"] != sent["id"]
    robin.ok("DELETE", f"/invitations/{again['id']}")
    assert hers.ok("GET", "/state")["invitations"] == []
    assert hers.no("PUT", f"/invitations/{again['id']}", {"accept": True})[0] == "not-found"


def test_the_answer_does_not_say_whether_an_account_exists(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, _, _ = home
    person("jo")
    off = person("lou")
    Person.objects.filter(pk=off.pk).update(is_active=False)
    path = f"/spaces/{robin.home.pk}/invitations"
    answers = [robin.ok("POST", path, {"username": name}) for name in ("jo", "lou", "free-name")]
    assert len({tuple(sorted(a)) for a in answers}) == len({a["expiresAt"] for a in answers}) == 1
    assert [x["username"] for x in robin.ok("GET", f"/state?space={robin.home.pk}")["space"]["invited"]] == ["jo", "lou", "free-name"]
    # Whoever takes the name later was never asked.
    late = person("free-name")
    theirs = App(late, space((late, "owner"), kind="personal", personal_for=late))
    assert theirs.ok("GET", "/state")["invitations"] == []
    assert theirs.no("PUT", f"/invitations/{answers[2]['id']}", {"accept": True})[0] == "not-found"


def test_an_invitation_ends_after_two_weeks(home: tuple[App, App, App], hands: Hands) -> None:  # noqa: F811
    robin, _, _ = home
    jo = person("jo")
    hers = App(jo, space((jo, "owner"), kind="personal", personal_for=jo))
    sent = robin.ok("POST", f"/spaces/{robin.home.pk}/invitations", {"username": "jo"})
    hands.on(days=14)
    assert hers.ok("GET", "/state")["invitations"] == []
    assert hers.no("PUT", f"/invitations/{sent['id']}", {"accept": True})[0] == "not-found"


def test_what_an_invitation_refuses(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, _, _ = home
    path = f"/spaces/{robin.home.pk}/invitations"
    assert robin.no("POST", path, {"username": "sam"}) == ("conflict", "That person is already in this space.")
    assert robin.no("POST", path, {"username": "no spaces allowed"})[0] == "invalid"
    mine = Space.objects.create(name="Mine", kind="personal", personal_for=person("pat"))
    Membership.objects.create(space=mine, person=robin.me, role="owner")
    assert robin.no("POST", f"/spaces/{mine.pk}/invitations", {"username": "jo"}) == ("invalid", sharing.ALONE)
    Space.objects.filter(pk=mine.pk).update(deleted_at="2027-01-01T00:00:00Z")
    for n in range(sharing.MOST_WAITING):
        robin.ok("POST", path, {"username": f"n{n}"})
    assert robin.no("POST", path, {"username": "one-more"})[0] == "conflict"
    robin.ok("POST", path, {"username": "n1"})


def test_what_a_new_space_refuses(app: App) -> None:  # noqa: F811
    form = {"name": "Oak", "kind": "household", "plain": False}
    assert app.no("POST", "/spaces", {**form, "name": "  "}) == ("invalid", "Give the space a name.")
    assert app.no("POST", "/spaces", {**form, "kind": "personal"})[0] == "invalid"
    for _ in range(sharing.MOST_SPACES):
        app.ok("POST", "/spaces", form)
    assert app.no("POST", "/spaces", form)[0] == "conflict"


# Going


def test_someone_who_leaves_takes_their_coins_and_nothing_else(home: tuple[App, App, App], hands: Hands) -> None:  # noqa: F811
    robin, sam, alex = home
    done = sam.add("Dishes")
    sam.finish_next(done)
    mine = sam.add("Sweep", assigneeId=str(sam.me.pk), **RING)
    held = sam.add("Bins", recurrence=rule(), **RING)
    sam.ok("PUT", f"/dates/{held['open']['id']}/claim")
    assert set(Reminder.objects.values_list("person__username", flat=True)) == {"sam"}
    before = Membership.objects.get(space=robin.home, person=sam.me).pk

    assert sam.ok("DELETE", f"/spaces/{robin.home.pk}/members/{sam.me.pk}") == {"ok": True}
    assert not Membership.objects.filter(pk=before).exists()
    assert sam.coins == 10
    assert robin.look(mine)["task"]["assigneeId"] is None
    assert robin.open(held)["override"]["assigneeId"] is None  # type: ignore[index]
    assert set(Reminder.objects.values_list("person__username", flat=True)) == {"robin"}
    record = next(d for d in robin.look(done)["dates"] if d["status"] == "done")
    assert record["record"]["settledByName"] == "Sam", "history keeps who did it"
    for method, path in (("GET", f"/tasks/{mine['task']['id']}"), ("GET", f"/spaces/{robin.home.pk}/history")):
        assert sam.ask(method, path)[0] == 404
    assert str(robin.home.pk) not in sam.ok("GET", "/changes")["spaces"]
    # What they finished can still be undone by whoever looks after the space, and the coins go back.
    robin.ok("POST", f"/dates/{done['open']['id']}/reopen")
    assert sam.coins == 0
    assert alex.coins == 0


def test_leaving_twice_answers_twice(home: tuple[App, App, App]) -> None:  # noqa: F811
    """The phone never heard the first answer. By then it is out, and "no such space" would read as a failure."""
    _, sam, _ = home
    path = f"/spaces/{sam.home.pk}/members/{sam.me.pk}"
    assert [sam.ask("DELETE", path, key="same") for _ in range(2)] == [(200, {"ok": True})] * 2
    assert sam.no("DELETE", path)[0] == "not-found"


def test_an_admin_removes_a_member_but_never_the_owner(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, alex = home
    at = f"/spaces/{robin.home.pk}"
    robin.ok("PATCH", f"{at}/members/{sam.me.pk}", {"role": "admin"})
    assert sam.no("DELETE", f"{at}/members/{robin.me.pk}")[0] == "conflict"
    assert robin.no("DELETE", f"{at}/members/{robin.me.pk}")[0] == "conflict"
    assert sam.no("PATCH", f"{at}/members/{sam.me.pk}", {"role": "member"})[0] == "forbidden"
    assert robin.no("PATCH", f"{at}/members/{robin.me.pk}", {"role": "member"})[0] == "invalid"
    assert robin.no("PATCH", f"{at}/members/{sam.me.pk}", {"role": "owner"})[0] == "invalid"
    assert robin.no("PATCH", f"{at}/members/{uuid4()}", {"role": "admin"}) == ("not-found", sharing.NOT_HERE)
    sam.ok("DELETE", f"{at}/members/{alex.me.pk}")
    assert people(robin) == {"Robin": "owner", "Sam": "admin"}
    assert alex.ask("POST", f"{at}/tasks", {})[0] in (404, 422)


def test_a_space_gets_another_owner(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, _ = home
    robin.ok("PUT", f"/spaces/{robin.home.pk}/owner", {"person": str(sam.me.pk)})
    assert people(robin) == {"Robin": "admin", "Sam": "owner", "Alex": "member"}
    assert robin.no("PUT", f"/spaces/{robin.home.pk}/owner", {"person": str(robin.me.pk)})[0] == "forbidden"
    robin.ok("DELETE", f"/spaces/{robin.home.pk}/members/{robin.me.pk}")


def test_a_deleted_space_is_gone_at_once_and_can_come_back(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, _ = home
    kept = sam.add("Dishes", assigneeId=str(sam.me.pk), **RING)
    who = person("jo")
    jo = App(who, space((who, "owner"), kind="personal", personal_for=who))
    robin.ok("POST", f"/spaces/{robin.home.pk}/invitations", {"username": "jo"})
    had = jo.ok("GET", "/changes")
    path = f"/spaces/{robin.home.pk}"
    assert [robin.ask("DELETE", path, key="same")[0] for _ in range(2)] == [200, 200]
    for who in (robin, sam):
        assert who.ask("GET", f"/tasks/{kept['task']['id']}")[0] == 404
        assert str(robin.home.pk) not in who.ok("GET", "/changes")["spaces"] if who is robin else True
    assert SpaceInvitation.objects.count() == 0
    assert jo.ok("GET", "/changes") != had, "the device of someone who was asked in hears of it"
    Person.objects.filter(pk=sam.me.pk).update(is_active=False)
    out = StringIO()
    call_command("spaces", "list", stdout=out)
    assert f"{robin.home.pk}  Maple Street, owned by robin, deleted" in out.getvalue()
    call_command("spaces", "bring-back", str(robin.home.pk), stdout=StringIO())
    assert robin.look(kept)["task"]["assigneeId"] is None, "its holder is off now"
    assert problems() == []


def test_a_space_whose_owner_is_gone_gets_one_from_the_command_line(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, _ = home
    call_command("spaces", "hand-over", str(robin.home.pk), "SAM", stdout=StringIO())
    assert people(sam)["Sam"] == "owner"
    person("jo")
    for name in ("jo", "nobody"):
        with pytest.raises(CommandError, match="not in this space"):
            call_command("spaces", "hand-over", str(robin.home.pk), name)
    mine = Space.objects.create(name="Mine", kind="personal", personal_for=person("pat"))
    Membership.objects.create(space=mine, person=mine.personal_for, role="owner")
    with pytest.raises(CommandError):
        call_command("spaces", "hand-over", str(mine.pk), "sam")


def test_turning_an_account_off_frees_their_tasks(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, _ = home
    Person.objects.filter(pk=robin.me.pk).update(is_admin=True)
    mine = sam.add("Sweep", assigneeId=str(sam.me.pk), **RING)
    by_sam = sam.add("Bins", **RING)
    assert set(Reminder.objects.values_list("person__username", flat=True)) == {"sam"}
    robin.ok("PATCH", f"/admin/people/{sam.me.pk}", {"active": False})
    assert robin.look(mine)["task"]["assigneeId"] is None
    assert set(Reminder.objects.values_list("person__username", flat=True)) == {"robin"}
    members = robin.ok("GET", f"/state?space={robin.home.pk}")["space"]["members"]
    assert {m["name"]: m["active"] for m in members} == {"Robin": True, "Sam": False, "Alex": True}
    code, _ = robin.change(mine, assigneeId=str(sam.me.pk))
    assert code == "invalid"
    assert robin.no("PUT", f"/spaces/{robin.home.pk}/owner", {"person": str(sam.me.pk)})[0] == "conflict"
    assert problems() == []
    robin.ok("PATCH", f"/admin/people/{sam.me.pk}", {"active": True})
    assert Reminder.objects.get(occurrence_id=by_sam["open"]["id"]).person_id == sam.me.pk


# Privacy


def test_two_households_learn_nothing_of_each_other(app: App) -> None:  # noqa: F811
    maple = App(
        app.me, Space.objects.get(pk=app.ok("POST", "/spaces", {"name": "PLANTED-space", "kind": "household", "plain": False})["id"])
    )
    maple.add("PLANTED-task", notes="PLANTED-notes")
    lee = person("lee")
    own = App(lee, space((lee, "owner"), kind="personal", personal_for=lee))
    oak = App(lee, Space.objects.get(pk=own.ok("POST", "/spaces", {"name": "Oak", "kind": "household", "plain": False})["id"]))
    kim = joins(oak, "kim")
    for who in (oak, kim):
        for path in (
            "/state",
            f"/state?space={who.home.pk}",
            f"/state?space={maple.home.pk}",
            "/changes",
            f"/spaces/{who.home.pk}/history",
        ):
            text = json.dumps(who.ok("GET", path))
            assert not [x for x in ("PLANTED", "Robin", str(maple.home.pk), str(app.me.pk)) if x in text], path


def test_members_see_names_and_never_usernames_coins_or_settings(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, _ = home
    Person.objects.filter(pk=sam.me.pk).update(username="planted-username", settings={"theme": "dark"})
    sam.finish_next(sam.add(effort="large"))
    seen = robin.ok("GET", f"/state?space={robin.home.pk}")
    assert "planted-username" not in json.dumps(seen)
    assert next(m for m in seen["space"]["members"] if m["name"] == "Sam").keys() == {
        "userId", "name", "role", "active", "shareCharacter", "shareProgress",
    }  # fmt: skip


def test_an_account_that_owns_a_space_stays_on_until_it_is_handed_over(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, _ = home
    Person.objects.filter(pk=sam.me.pk).update(is_admin=True)
    off = ("PATCH", f"/admin/people/{robin.me.pk}", {"active": False})
    assert sam.no(*off)[0] == "conflict"
    robin.ok("PUT", f"/spaces/{robin.home.pk}/owner", {"person": str(sam.me.pk)})
    sam.ok(*off)


def test_what_happened_is_written_down_without_names(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, alex = home
    at = f"/spaces/{robin.home.pk}"
    joins(robin, "jo")
    robin.ok("PATCH", f"{at}/members/{sam.me.pk}", {"role": "admin"})
    sam.ok("DELETE", f"{at}/members/{alex.me.pk}")
    robin.ok("PUT", f"{at}/owner", {"person": str(sam.me.pk)})
    robin.ok("DELETE", f"{at}/members/{robin.me.pk}")
    sam.ok("DELETE", at)
    kinds = list(SecurityEvent.objects.order_by("pk").values_list("kind", flat=True))
    assert kinds == ["came-into-space", "role-changed", "removed-from-space", "space-handed-over", "left-space", "space-deleted"]


# Two at once


@pytest.mark.django_db(transaction=True)
def test_nobody_is_assigned_a_task_after_they_left(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, _ = home
    for _ in range(15):
        saved = robin.add("Dishes", **RING)
        together(
            lambda saved=saved: sam.ask("PUT", f"/dates/{saved['open']['id']}/claim"),
            lambda: robin.ask("DELETE", f"/spaces/{robin.home.pk}/members/{sam.me.pk}"),
        )
        assert robin.look(saved)["task"]["assigneeId"] is None
        assert problems() == []
        Membership.objects.create(space=robin.home, person=sam.me, role="member")
        sharing.reminders.settle(robin.home.pk)


@pytest.mark.django_db(transaction=True)
def test_an_invitation_is_either_used_or_cancelled(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, _, _ = home
    jo = person("jo")
    hers = App(jo, space((jo, "owner"), kind="personal", personal_for=jo))
    for _ in range(15):
        sent = robin.ok("POST", f"/spaces/{robin.home.pk}/invitations", {"username": "jo"})
        (came, _), (cancelled, _) = together(
            lambda sent=sent: hers.ask("PUT", f"/invitations/{sent['id']}", {"accept": True}),
            lambda sent=sent: robin.ask("DELETE", f"/invitations/{sent['id']}"),
        )
        inside = Membership.objects.filter(space=robin.home, person=jo)
        assert sorted((came, cancelled)) == [200, 404]
        assert inside.exists() == (came == 200)
        inside.delete()


@pytest.mark.django_db(transaction=True)
def test_turning_off_and_finishing_never_wait_for_each_other_forever(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, _ = home
    Person.objects.filter(pk=robin.me.pk).update(is_admin=True)
    for n in range(10):
        saved = robin.add("Dishes")
        results = together(
            lambda saved=saved, who=(robin if n % 2 else sam): who.ask("POST", f"/dates/{saved['open']['id']}/finish", {"version": 1}),
            lambda: robin.ask("PATCH", f"/admin/people/{sam.me.pk}", {"active": False}),
        )
        assert [r[0] for r in results if not isinstance(r, Exception)][-1] == 200
        assert problems() == []
        paid = LedgerEntry.objects.filter(occurrence_id=saved["open"]["id"]).count()
        assert paid == Occurrence.objects.filter(pk=saved["open"]["id"], status="done").count()
        robin.ok("PATCH", f"/admin/people/{sam.me.pk}", {"active": True})
        sam.browser = device(sam.me)
    assert Task.objects.count() == 10


# What goes when someone goes


@pytest.mark.parametrize("how", ["removed", "left", "made a member", "turned off"])
def test_invitations_end_with_the_right_to_invite(how: str, home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, _ = home
    here = f"/spaces/{robin.home.pk}"
    Person.objects.filter(pk=robin.me.pk).update(is_admin=True)
    robin.ok("PATCH", f"{here}/members/{sam.me.pk}", {"role": "admin"})
    second = person("sam2")
    theirs = App(second, space((second, "owner"), kind="personal", personal_for=second))
    sam.ok("POST", f"{here}/invitations", {"username": "sam2"})
    robin.ok("POST", f"{here}/invitations", {"username": "jo"})
    [asked] = theirs.ok("GET", "/state")["invitations"]
    had = theirs.ok("GET", "/changes")
    if how == "turned off":
        accounts.change_person(robin.me.pk, sam.me.pk, False, None)
    elif how == "made a member":
        robin.ok("PATCH", f"{here}/members/{sam.me.pk}", {"role": "member"})
    else:
        (robin if how == "removed" else sam).ok("DELETE", f"{here}/members/{sam.me.pk}")
    assert theirs.ok("GET", "/changes") != had, "their device hears of it"
    assert theirs.ok("GET", "/state")["invitations"] == []
    assert theirs.ask("PUT", f"/invitations/{asked['id']}", {"accept": True})[0] == 404
    assert [x.username for x in SpaceInvitation.objects.all()] == ["jo"], "what others sent stays"


def test_an_invitation_takes_the_same_steps_for_a_name_nobody_has(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, _, _ = home
    person("lee")
    asked = []
    for name in ("warm-up", "lee", "nobody"):
        with CaptureQueriesContext(connection) as queries:
            robin.ok("POST", f"/spaces/{robin.home.pk}/invitations", {"username": name})
        # The steps without their values. A name that nobody has is stored with nobody, which is NULL.
        asked.append([re.sub(r"'[^']*'(::uuid)?|\"s\d+_x\d+\"|NULL|\d+", "?", q["sql"]) for q in queries])
    assert asked[1] == asked[2]


def test_inviting_has_a_limit_by_the_hour(home: tuple[App, App, App], hands: Hands) -> None:  # noqa: F811
    robin, _, _ = home
    path = f"/spaces/{robin.home.pk}/invitations"
    for _ in range(limits.INVITATIONS):
        robin.ok("DELETE", f"/invitations/{robin.ok('POST', path, {'username': 'jo'})['id']}")
    assert robin.no("POST", path, {"username": "jo"}) == ("conflict", "You sent many invitations. Wait an hour, then try again.")
    Tries.objects.update(until=timezone.now() - timedelta(seconds=1))
    robin.ok("POST", path, {"username": "jo"})


def test_deleted_spaces_count_for_a_month(app: App, monkeypatch: pytest.MonkeyPatch) -> None:  # noqa: F811
    monkeypatch.setattr(sharing, "MOST_SPACES", 2)
    form = {"name": "Oak Lane", "kind": "household", "plain": False}
    for _ in range(2):
        app.ok("DELETE", f"/spaces/{app.ok('POST', '/spaces', form)['id']}")
    assert app.no("POST", "/spaces", form)[0] == "conflict"
    Space.objects.exclude(deleted_at=None).update(deleted_at=timezone.now() - timedelta(days=40))
    app.ok("POST", "/spaces", form)


def test_a_restore_ends_every_invitation(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, _, _ = home
    robin.ok("POST", f"/spaces/{robin.home.pk}/invitations", {"username": "jo"})
    accounts.after_restore()
    assert not SpaceInvitation.objects.exists()


def test_what_the_check_says_about_an_account_that_is_off(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, _ = home
    sam.add("Dishes", assigneeId=str(sam.me.pk))
    Person.objects.filter(pk__in=[robin.me.pk, sam.me.pk]).update(is_active=False)
    found = problems()
    assert any("is assigned to an account that is off" in p for p in found)
    assert f"the account that owns space {robin.home.pk} is off" in found
    Person.objects.update(is_active=True)


def test_a_space_that_comes_back_without_its_owner_says_so(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, _, _ = home
    robin.ok("DELETE", f"/spaces/{robin.home.pk}")
    Person.objects.filter(pk=robin.me.pk).update(is_active=False)
    out = StringIO()
    call_command("spaces", "bring-back", str(robin.home.pk), stdout=out)
    assert "hand-over" in out.getvalue()
    call_command("spaces", "hand-over", str(robin.home.pk), "sam", stdout=StringIO())
    assert problems() == []


def test_saving_a_time_zone_while_being_removed(home: tuple[App, App, App], monkeypatch: pytest.MonkeyPatch) -> None:  # noqa: F811
    robin, sam, _ = home
    real, removed = accounts.changing, []

    def late(*args: object, **more: object) -> object:
        if not removed:
            removed.append(True)
            sharing.remove(robin.me.pk, robin.home.pk, sam.me.pk)
        return real(*args, **more)  # type: ignore[arg-type]

    monkeypatch.setattr(accounts, "changing", late)
    assert sam.ok("PATCH", "/me", {"timezone": "Europe/Paris"})["timezone"] == "Europe/Paris"


@pytest.mark.django_db(transaction=True)
def test_coming_back_and_turning_off_agree(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, _ = home
    Person.objects.filter(pk=robin.me.pk).update(is_admin=True)
    sam.add("Dishes", assigneeId=str(sam.me.pk), **RING)
    for _ in range(10):
        robin.ok("DELETE", f"/spaces/{robin.home.pk}")
        together(lambda: accounts.change_person(robin.me.pk, sam.me.pk, False, None), lambda: sharing.bring_back(robin.home.pk))
        assert problems() == []
        accounts.change_person(robin.me.pk, sam.me.pk, True, None)
        Task.objects.filter(title="Dishes").update(assignee=sam.me)
        with transaction.atomic():
            reminders.settle(robin.home.pk)


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("other", ["removed", "turned off"])
def test_two_who_invited_each_other_go_at_once(other: str, home: tuple[App, App, App], monkeypatch: pytest.MonkeyPatch) -> None:  # noqa: F811
    """Sam, an admin here, invited Jo. Jo, an admin elsewhere, invited Sam. Neither write may wait for the other forever."""
    robin, sam, _ = home
    jo, kim = person("jo"), person("kim")
    Person.objects.filter(pk=robin.me.pk).update(is_admin=True)
    Membership.objects.filter(space=robin.home, person=sam.me).update(role="admin")
    oak = space((kim, "owner"), (jo, "admin"))
    sharing.invite(sam.me.pk, robin.home.pk, "jo")
    sharing.invite(jo.pk, oak.pk, "sam")
    real = sharing.withdraw

    def slow(spaces: Iterable[UUID], person_id: UUID) -> list[UUID]:
        asked = real(spaces, person_id)
        time.sleep(0.4)
        return asked

    monkeypatch.setattr(sharing, "withdraw", slow)
    got = together(
        lambda: sharing.remove(robin.me.pk, robin.home.pk, sam.me.pk),
        lambda: sharing.remove(kim.pk, oak.pk, jo.pk) if other == "removed" else accounts.change_person(robin.me.pk, jo.pk, False, None),
    )
    assert got == [None, None]
    assert not SpaceInvitation.objects.exists()
