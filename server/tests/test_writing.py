"""Two people pressing at once, and one phone sending twice, end in one clear result."""

import threading
from uuid import UUID

import pytest
from django.db import connection, transaction

from household.models import Membership, Person, RepeatRequest, Space
from household.writing import changing, once, stop
from rules.errors import Refused

from .kit import asked, missing, person, space, together, until_someone_waits

pytestmark = pytest.mark.django_db(transaction=True)

ROUNDS = 20


def _rename(space_id: UUID, who: Person, add: str) -> None:
    """A write that loses a letter if two ever overlap: it reads, then saves what it read plus one."""
    with changing(who.pk, spaces=[space_id]) as work:
        found = work.spaces[space_id]
        found.name += add
        found.save(update_fields=["name"])


def test_writes_to_one_space_queue() -> None:
    a, b = person(), person()
    home = space((a, "owner"), (b, "member"))
    for _ in range(ROUNDS):
        assert together(lambda: _rename(home.pk, a, "x"), lambda: _rename(home.pk, b, "y")) == [None, None]
    home.refresh_from_db()
    assert (home.name.count("x"), home.name.count("y"), home.rev) == (ROUNDS, ROUNDS, 1 + 2 * ROUNDS)


def test_coins_paid_from_two_spaces_at_once_both_count() -> None:
    a = person()
    homes = [space((a, "owner")), space((a, "owner"))]

    def pay(home: Space) -> None:
        with changing(a.pk, spaces=[home.pk], people=[a.pk]) as work:
            me = work.people[a.pk]
            with connection.cursor() as cursor:
                cursor.execute("SELECT pg_sleep(0.005)")
            me.settings = {"paid": me.settings.get("paid", 0) + 1}
            me.save(update_fields=["settings"])

    for _ in range(ROUNDS):
        assert together(lambda: pay(homes[0]), lambda: pay(homes[1])) == [None, None]
    a.refresh_from_db()
    assert (a.settings, a.rev) == ({"paid": 2 * ROUNDS}, 1 + 2 * ROUNDS)


FIRST, LAST = UUID(int=1), UUID(int=2**128 - 1)


@pytest.mark.parametrize("kind", [Space, Person])
def test_locks_are_taken_lowest_first(kind: type[Space] | type[Person]) -> None:
    """While something else holds the first of two, a write waits for it and has not touched the last."""
    # The last goes in first, so rows read in stored order come out the wrong way around.
    people = [Person.objects.create(pk=pk, username=str(pk), name="x", timezone="UTC") for pk in (LAST, FIRST)]
    a = people[0]
    homes = [Space.objects.create(pk=pk, name="x", kind="group") for pk in (LAST, FIRST)]
    for home in homes:
        Membership.objects.bulk_create([Membership(space=home, person=p, role="member") for p in people])
    asked = {"spaces": [LAST, FIRST]} if kind is Space else {"spaces": [LAST], "people": [LAST, FIRST]}

    def write() -> None:
        with changing(a.pk, **asked):
            pass

    done: list[object] = []
    waiter = threading.Thread(target=lambda: done.extend(together(write)), daemon=True)
    with transaction.atomic():
        kind.objects.select_for_update().get(pk=FIRST)
        waiter.start()
        until_someone_waits()
        kind.objects.select_for_update(nowait=True).get(pk=LAST)
    waiter.join(10)
    assert done == [None]


def test_two_writes_that_mention_each_others_person_both_finish() -> None:
    a, b = person(), person()
    homes = {a: space((a, "owner")), b: space((b, "owner"))}
    both_locked = threading.Barrier(2)

    def invite(me: Person, other: Person) -> None:
        with changing(me.pk, spaces=[homes[me].pk], people=[me.pk]):
            both_locked.wait(5)
            Membership.objects.create(space=homes[me], person=other, role="member")

    assert together(lambda: invite(a, b), lambda: invite(b, a)) == [None, None]


def test_only_people_in_the_space_can_be_changed() -> None:
    a, housemate, stranger, gone = person(), person(), person(), person()
    Person.objects.filter(pk=gone.pk).update(is_active=False)
    home = space((a, "owner"), (housemate, "member"), (gone, "member"))
    space((stranger, "owner"))
    with changing(a.pk, spaces=[home.pk], people=[a.pk, housemate.pk]) as work:
        assert set(work.people) == {a.pk, housemate.pk}
    answers = set()
    for who in (stranger.pk, gone.pk, missing()):
        with pytest.raises(Refused) as e, changing(a.pk, spaces=[home.pk], people=[who]):
            raise AssertionError("got in")
        answers.add((e.value.code, e.value.message))
    assert len(answers) == 1
    stranger.refresh_from_db()
    assert stranger.rev == 1


def test_an_account_turned_off_can_do_nothing() -> None:
    a = person()
    home = space((a, "owner"))
    _new_space(a, "k")
    Person.objects.filter(pk=a.pk).update(is_active=False)
    for attempt in (lambda: _rename(home.pk, a, "!"), lambda: _new_space(a, "k"), lambda: _new_space(a, "other")):
        with pytest.raises(Refused) as e:
            attempt()
        assert e.value.code == "signed-out"


def test_someone_who_left_gets_no_old_answer() -> None:
    owner, leaver = person(), person()
    home = space((owner, "owner"), (leaver, "member"))

    def ask() -> str:
        return once(leaver.pk, asked("k"), {}, lambda: "what the space said", space=lambda: home.pk)

    assert ask() == ask()
    Membership.objects.filter(person=leaver).delete()
    with pytest.raises(Refused) as e:
        ask()
    assert e.value.code == "not-found"


@pytest.mark.parametrize("key", ["", "k" * 81])
def test_a_key_of_the_wrong_length_is_refused(key: str) -> None:
    with pytest.raises(Refused) as e:
        _new_space(person(), key)
    assert e.value.code == "invalid"


def test_naming_spaces_in_any_order_cannot_deadlock() -> None:
    a = person()
    one, two = space((a, "owner")), space((a, "owner"))

    def both(*ids: UUID) -> None:
        with changing(a.pk, spaces=ids, people=[a.pk]):
            pass

    for _ in range(ROUNDS):
        assert together(lambda: both(one.pk, two.pk), lambda: both(two.pk, one.pk)) == [None, None]


def test_someone_removed_while_waiting_is_already_out() -> None:
    owner, leaver = person(), person()
    home = space((owner, "owner"), (leaver, "member"))
    holding = threading.Event()

    def remove() -> None:
        with changing(owner.pk, spaces=[home.pk]) as work:
            work.member(home.pk, "admin")
            holding.set()
            with connection.cursor() as cursor:
                cursor.execute("SELECT pg_sleep(0.3)")
            Membership.objects.filter(space=home, person=leaver).delete()

    def act() -> None:
        holding.wait(5)
        _rename(home.pk, leaver, "!")

    _, late = together(remove, act)
    assert isinstance(late, Refused)
    assert late.code == "not-found"
    home.refresh_from_db()
    assert home.name == "Maple Street"


def test_a_failed_write_leaves_nothing() -> None:
    a = person()
    home = space((a, "owner"))
    with pytest.raises(RuntimeError), changing(a.pk, spaces=[home.pk], people=[a.pk]) as work:
        Space.objects.filter(pk=home.pk).update(name="Half done")
        raise RuntimeError(work.actor)
    home.refresh_from_db()
    a.refresh_from_db()
    assert (home.name, home.rev, a.rev) == ("Maple Street", 1, 1)


def test_touching_a_space_that_was_not_locked_is_a_bug_and_fails() -> None:
    a = person()
    home, other = space((a, "owner")), space((a, "owner"))
    with pytest.raises(KeyError), changing(a.pk, spaces=[home.pk]) as work:
        work.member(other.pk)


def _new_space(who: Person, key: str, name: str = "Garden club") -> str:
    def work() -> str:
        made = Space.objects.create(name=name, kind="group")
        Membership.objects.create(space=made, person=who, role="owner")
        return str(made.pk)

    return once(who.pk, asked(key), {"name": name}, work)


def test_the_same_request_sent_twice_at_once_acts_once() -> None:
    a = person()
    for i in range(ROUNDS):
        first, second = together(lambda k=f"k{i}": _new_space(a, k), lambda k=f"k{i}": _new_space(a, k))
        assert first == second
        assert isinstance(first, str)
    assert Space.objects.count() == ROUNDS


def test_a_key_covers_one_person_and_one_request() -> None:
    a, b = person(), person()
    assert _new_space(a, "k") != _new_space(b, "k")
    with pytest.raises(Refused) as e:
        _new_space(a, "k", name="Something else")
    assert e.value.code == "conflict"
    assert Space.objects.count() == 2


def test_a_request_that_failed_can_be_sent_again() -> None:
    a = person()

    def fail() -> None:
        Space.objects.create(name="Half done", kind="group")
        raise Refused("invalid", "Not like that.")

    with pytest.raises(Refused):
        once(a.pk, asked("k"), {"name": "Garden club"}, fail)
    assert (Space.objects.count(), RepeatRequest.objects.count()) == (0, 0)
    assert _new_space(a, "k")


def test_an_empty_answer_is_still_an_answer() -> None:
    a, calls = person(), []
    for _ in range(3):
        assert once(a.pk, asked("k"), {}, lambda: calls.append(1)) is None
    assert calls == [1]


def test_two_different_requests_from_one_person_cannot_deadlock() -> None:
    a = person()
    home = space((a, "owner"))
    both_saved = threading.Barrier(2)

    def pay(key: str) -> None:
        def work() -> None:
            both_saved.wait(5)
            with changing(a.pk, spaces=[home.pk], people=[a.pk]):
                pass

        once(a.pk, asked(key), {}, work)

    for i in range(ROUNDS):
        assert together(lambda k=f"a{i}": pay(k), lambda k=f"b{i}": pay(k)) == [None, None]
    a.refresh_from_db()
    assert a.rev == 1 + 2 * ROUNDS


def test_a_space_you_are_not_in_looks_like_one_that_does_not_exist() -> None:
    a, stranger = person(), person()
    home, gone = space((a, "owner")), space((a, "owner"))
    Space.objects.filter(pk=gone.pk).update(deleted_at="2027-01-05T00:00:00Z")
    answers = set()
    for who, where in [(stranger, home.pk), (a, missing()), (a, gone.pk)]:
        with pytest.raises(Refused) as e, changing(who.pk, spaces=[where]):
            raise AssertionError("got in")
        answers.add((e.value.code, e.value.message))
    assert len(answers) == 1
    # One forbidden space spoils the whole write.
    mine = space((stranger, "owner"))
    with pytest.raises(Refused), transaction.atomic(), changing(stranger.pk, spaces=[mine.pk, home.pk]):
        raise AssertionError("got in")


def test_a_stopped_request_is_never_saved() -> None:
    a = person()
    home = space((a, "owner"))
    press, runs = asked("press"), []
    work = lambda: runs.append(1) or "done"  # noqa: E731
    assert stop(a.pk, press) == (False, None)
    for _ in range(2):
        with pytest.raises(Refused, match="was stopped") as caught:
            once(a.pk, press, {"a": 1}, work, space=lambda: home.pk)
        assert caught.value.code == "conflict"
    assert (runs, stop(a.pk, press)) == ([], (False, None))


def test_stopping_a_saved_request_gives_its_answer() -> None:
    a = person()
    home = space((a, "owner"))
    press = asked("press")
    assert once(a.pk, press, {"a": 1}, lambda: {"n": 1}, space=lambda: home.pk) == {"n": 1}
    assert stop(a.pk, press) == stop(a.pk, press) == (True, {"n": 1})
    assert stop(person("other").pk, press) == (False, None), "ids belong to a person"
    assert once(a.pk, press, {"a": 1}, missing, space=lambda: home.pk) == {"n": 1}
    Membership.objects.filter(person=a).delete()
    with pytest.raises(Refused) as caught:
        stop(a.pk, press)
    assert caught.value.code == "not-found"


@pytest.mark.parametrize("ends", ["saved", "failed"])
def test_stopping_waits_for_a_copy_that_is_being_saved(ends: str) -> None:
    a = person()
    home = space((a, "owner"))
    press, inside, go_on = asked("press"), threading.Event(), threading.Event()

    def work() -> str:
        inside.set()
        assert go_on.wait(10)
        if ends == "failed":
            raise Refused("conflict", "No.")
        return "done"

    def let_go() -> None:
        assert inside.wait(10)
        until_someone_waits()
        go_on.set()

    def stopping() -> object:
        assert inside.wait(10)
        return stop(a.pk, press)

    saving = lambda: once(a.pk, press, {"a": 1}, work, space=lambda: home.pk)  # noqa: E731
    first, stopped, _ = together(saving, stopping, let_go)
    assert stopped == ((True, "done") if ends == "saved" else (False, None))
    if ends == "saved":
        assert first == "done"
    else:
        with pytest.raises(Refused, match="was stopped"):
            once(a.pk, press, {"a": 1}, lambda: "late", space=lambda: home.pk)
