"""Two people pressing at once, and one phone sending twice, end in one clear result."""

import threading
from uuid import UUID

import pytest
from django.db import connection, transaction

from household.models import Membership, Person, RepeatRequest, Space
from household.writing import changing, once
from rules.errors import Refused

from .kit import missing, person, space, together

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

    return once(who.pk, key, {"name": name}, work)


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
        once(a.pk, "k", {"name": "Garden club"}, fail)
    assert (Space.objects.count(), RepeatRequest.objects.count()) == (0, 0)
    assert _new_space(a, "k")


def test_an_empty_answer_is_still_an_answer() -> None:
    a, calls = person(), []
    for _ in range(3):
        assert once(a.pk, "k", {}, lambda: calls.append(1)) is None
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

        once(a.pk, key, {}, work)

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
