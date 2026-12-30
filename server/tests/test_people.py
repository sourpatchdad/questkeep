"""What the database itself refuses, and who can see what."""

import pytest
from django.db import IntegrityError, transaction

from household.models import Membership, Person, ServerState, Space
from household.writing import changing
from rules.errors import Refused
from rules.permissions import holder_of, refusal

from .kit import person, space

pytestmark = pytest.mark.django_db


def test_two_households_on_one_server_see_nothing_of_each_other() -> None:
    robin, sam, jo = person("robin"), person("sam"), person("jo")
    maple, oak = space((robin, "owner"), (sam, "member")), space((jo, "owner"))
    private = space((robin, "owner"), kind="personal", personal_for=robin)
    seen = {who.username: set(Space.objects.visible_to(who.pk)) for who in (robin, sam, jo)}
    assert seen == {"robin": {maple, private}, "sam": {maple}, "jo": {oak}}


def test_looking_after_the_server_opens_no_space() -> None:
    robin, admin = person("robin"), person("admin")
    Person.objects.filter(pk=admin.pk).update(is_admin=True)
    home = space((robin, "owner"))
    assert not Space.objects.visible_to(admin.pk).exists()
    with pytest.raises(Refused), changing(admin.pk, spaces=[home.pk]):
        raise AssertionError("got in")


def test_a_deleted_space_is_gone_for_everyone() -> None:
    robin = person()
    home = space((robin, "owner"))
    Space.objects.filter(pk=home.pk).update(deleted_at="2027-01-05T00:00:00Z")
    assert not Space.objects.visible_to(robin.pk).exists()


@pytest.mark.parametrize(
    ("role", "at_least", "allowed"),
    [
        ("member", "member", True),
        ("member", "admin", False),
        ("member", "owner", False),
        ("admin", "member", True),
        ("admin", "admin", True),
        ("admin", "owner", False),
        ("owner", "member", True),
        ("owner", "admin", True),
        ("owner", "owner", True),
    ],
)
def test_roles_inside_a_space(role: str, at_least: str, allowed: bool) -> None:
    who = person()
    home = space((who, role))
    with changing(who.pk, spaces=[home.pk]) as work:
        if allowed:
            assert work.member(home.pk, at_least).role == role
        else:
            with pytest.raises(Refused) as e:
                work.member(home.pk, at_least)
            assert e.value.code == "forbidden"


def test_task_permissions_come_from_the_shared_table() -> None:
    who = {"me": "robin", "created_by": "jo"}
    assert refusal("finish", role="owner", assignee="sam", **who) == "This task is assigned to someone else."
    assert refusal("finish", role="member", assignee=None, **who) is None
    assert refusal("edit", role="admin", assignee="sam", **who) is None
    assert refusal("edit", role="member", assignee=holder_of(None, "sam"), **who)
    assert refusal("reopen", role="member", assignee=None, settled_by="robin", **who) is None
    with pytest.raises(KeyError):
        refusal("erase", role="owner", assignee=None, **who)


def _refused(make) -> bool:
    try:
        with transaction.atomic():
            make()
    except IntegrityError:
        return True
    return False


def test_the_database_refuses_what_must_never_be() -> None:
    robin, sam = person("robin"), person("sam")
    home = space((robin, "owner"))
    space((robin, "owner"), kind="personal", personal_for=robin)
    refused = {
        "a second account with the same name": lambda: person("robin"),
        "the same name in capitals": lambda: person("Robin"),
        "a person with no name": lambda: Person.objects.create(username="x", name="", timezone="UTC"),
        "a second membership": lambda: Membership.objects.create(space=home, person=robin, role="member"),
        "a second owner": lambda: Membership.objects.create(space=home, person=sam, role="owner"),
        "a made-up role": lambda: Membership.objects.create(space=home, person=sam, role="king"),
        "a made-up kind of space": lambda: Space.objects.create(name="x", kind="castle"),
        "a personal space for nobody": lambda: Space.objects.create(name="x", kind="personal"),
        "a household that is someone's personal space": lambda: Space.objects.create(name="x", kind="household", personal_for=sam),
        "a second personal space": lambda: Space.objects.create(name="x", kind="personal", personal_for=robin),
        "a second server": lambda: ServerState.objects.create(pk=2),
    }
    assert [what for what, make in refused.items() if not _refused(make)] == []
    assert not _refused(lambda: Membership.objects.create(space=home, person=sam, role="admin"))
