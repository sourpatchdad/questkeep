"""Joining, signing in, recovering, and looking after a server, asked for the way the app asks."""

import json
import logging
import re
import time
from collections.abc import Callable
from datetime import timedelta
from threading import Event
from typing import Any
from uuid import uuid4

import pytest
from django.contrib.auth.hashers import make_password
from django.contrib.sessions.models import Session
from django.core.management import CommandError, call_command
from django.db import IntegrityError, OperationalError, transaction
from django.test import Client, RequestFactory
from django.utils import timezone

from household import accounts, limits
from household.models import Link, Membership, Person, RepeatRequest, SecurityEvent, ServerState, SignIn, Space, Tries
from questkeep.api import api
from rules.contracts import RULES
from rules.errors import Refused

from .kit import device, headers, person, send, space, together, until_someone_waits
from .test_keep import KEEP_TABLE
from .test_sharing import SHARE_TABLE
from .test_tasks import TASK_TABLE

PASSWORD = "seven quiet herons"
OTHER = "eight loud geese"


@pytest.fixture(autouse=True)
def _server(request: pytest.FixtureRequest) -> None:
    if request.node.get_closest_marker("django_db"):
        request.getfixturevalue("transactional_db" if request.node.get_closest_marker("django_db").kwargs.get("transaction") else "db")
        ServerState.objects.get_or_create(pk=1)


def someone(username: str = "robin", admin: bool = False, password: str = PASSWORD) -> Person:
    made = person(username)
    made.password, made.is_admin = make_password(password), admin
    made.save()
    return made


def sign_in(username: str = "robin", password: str = PASSWORD, browser: Client | None = None, **headers: str) -> tuple[int, Any, Client]:
    browser = browser or device()
    return *send(browser, "POST", "/session", {"username": username, "password": password, "device": "Laptop"}, **headers), browser


def who_is(browser: Client) -> str | None:
    me = send(browser, "GET", "/session")[1]["me"]
    return me and me["username"]


def token_of(link: str) -> str:
    return link.partition("#")[2]


def join_form(link: str, **change: Any) -> dict[str, Any]:
    form = {
        "token": token_of(link),
        "username": "sam",
        "name": "Sam",
        "password": PASSWORD,
        "timezone": "America/Chicago",
        "device": "Phone",
    }
    return {**form, **change}


def recover_form(link: str, password: str = OTHER) -> dict[str, Any]:
    return {"token": token_of(link), "password": password, "device": "Phone"}


def events(kind: str) -> int:
    return SecurityEvent.objects.filter(kind=kind).count()


# Every endpoint, as every kind of person. An endpoint without a row fails.

KINDS = ("signed out", "turned off", "member", "admin")
ID = "{person_id}"
TABLE: dict[tuple[str, str], tuple[object, tuple[int, int, int, int]]] = {
    ("GET", "/version"): (None, (200, 200, 200, 200)),
    ("GET", "/session"): (None, (200, 200, 200, 200)),
    ("POST", "/session"): ({"username": "nobody", "password": "x", "device": ""}, (422, 422, 422, 422)),
    ("DELETE", "/session"): (None, (200, 200, 200, 200)),
    ("POST", "/join"): (join_form("#made-up"), (404, 404, 404, 404)),
    ("POST", "/recover"): (recover_form("#made-up"), (404, 404, 404, 404)),
    ("PATCH", "/me"): ({"name": "New"}, (401, 401, 200, 200)),
    ("PUT", "/me/password"): ({"current": "wrong", "new": OTHER}, (401, 401, 422, 422)),
    ("GET", "/me/sessions"): (None, (401, 401, 200, 200)),
    ("DELETE", "/me/sessions/{sign_in_id}"): (None, (401, 401, 404, 404)),
    ("GET", "/admin/people"): (None, (401, 401, 403, 200)),
    ("POST", "/admin/invitations"): (None, (401, 401, 403, 200)),
    ("POST", "/admin/people/{person_id}/recovery"): (None, (401, 401, 403, 200)),
    ("PATCH", "/admin/people/{person_id}"): ({"admin": True}, (401, 401, 403, 200)),
}


def test_every_endpoint_has_a_row() -> None:
    paths = api.get_openapi_schema(path_prefix="/")["paths"]
    assert {
        (method.upper(), path) for path, methods in paths.items() for method in methods
    } == TABLE.keys() | TASK_TABLE.keys() | KEEP_TABLE.keys() | SHARE_TABLE.keys()


@pytest.mark.django_db
@pytest.mark.parametrize("kind", KINDS)
@pytest.mark.parametrize("endpoint", TABLE, ids=lambda e: " ".join(e))
def test_who_may_ask_for_what(endpoint: tuple[str, str], kind: str) -> None:
    method, path = endpoint
    body, expected = TABLE[endpoint]
    other, asker = someone("other"), someone("asker", admin=kind == "admin")
    # Another person's device. Asking for it by its real id must look like asking for one that does not exist.
    device(other)
    theirs = SignIn.objects.get(person=other)
    browser = device() if kind == "signed out" else device(asker)
    if kind == "turned off":
        Person.objects.filter(pk=asker.pk).update(is_active=False)
    status, answer = send(browser, method, path.format(person_id=other.pk, sign_in_id=theirs.pk), body, **headers())
    assert status == expected[KINDS.index(kind)], answer
    assert SignIn.objects.filter(pk=theirs.pk).exists()
    if status in (401, 403):
        assert answer["code"] == {401: "signed-out", 403: "forbidden"}[status]
        assert not Link.objects.exists()
        assert not Person.objects.get(pk=other.pk).is_admin


@pytest.mark.django_db
@pytest.mark.parametrize(
    "endpoint", [e for e in (*TABLE, *TASK_TABLE, *KEEP_TABLE, *SHARE_TABLE) if e[0] != "GET"], ids=lambda e: " ".join(e)
)
def test_a_write_from_another_site_is_refused(endpoint: tuple[str, str]) -> None:
    method, path = endpoint
    path = re.sub(r"\{\w+\}", str(uuid4()), path)
    body = TABLE[endpoint][0] if endpoint in TABLE else None
    browser = device(someone(admin=True), csrf=True)
    assert send(browser, method, path, body) == (
        403, {"code": "forbidden", "message": "This page is out of date. Reload it and try again. Nothing was saved."},
    )  # fmt: skip
    token = send(browser, "GET", "/session")[1]["csrf"]
    elsewhere = {"X-CSRFToken": token, "Origin": "https://elsewhere.example"}
    assert send(browser, method, path, body, **elsewhere)[1]["code"] == "forbidden"
    assert who_is(browser) == "robin"
    status, answer = send(browser, method, path, body, **{"X-CSRFToken": token, "Origin": "http://localhost:8080"})
    assert (status, "out of date" in str(answer)) != (403, True)


# Signing in


@pytest.mark.django_db
def test_two_devices_sign_in_and_one_ends_the_other() -> None:
    someone()
    _, answer, laptop = sign_in(" Robin ")
    assert answer["me"]["username"] == "robin"
    _, _, phone = sign_in()
    listed = send(laptop, "GET", "/me/sessions")[1]["devices"]
    assert [d["here"] for d in listed].count(True) == 1
    other = next(d["id"] for d in listed if not d["here"])
    assert send(laptop, "DELETE", f"/me/sessions/{other}")[0] == 200
    assert (who_is(laptop), who_is(phone)) == ("robin", None)
    assert send(phone, "GET", "/me/sessions")[0] == 401
    assert send(laptop, "DELETE", f"/me/sessions/{other}")[1]["code"] == "not-found"
    here = next(d["id"] for d in listed if d["here"])
    assert send(laptop, "DELETE", f"/me/sessions/{here}")[0] == 200
    assert who_is(laptop) is None
    assert not Session.objects.exists()


@pytest.mark.django_db
def test_signing_out_ends_only_this_device() -> None:
    someone()
    laptop, phone = sign_in()[2], sign_in()[2]
    cookie = laptop.cookies["questkeep"].value
    assert send(laptop, "DELETE", "/session")[0] == 200
    assert send(laptop, "DELETE", "/session")[0] == 200
    laptop.cookies["questkeep"] = cookie
    assert (who_is(laptop), who_is(phone)) == (None, "robin")


@pytest.mark.django_db
def test_signing_in_replaces_whatever_session_the_browser_had() -> None:
    someone()
    someone("sam")
    browser = device()
    sign_in(browser=browser)
    first = browser.cookies["questkeep"].value
    sign_in(browser=browser)
    second = browser.cookies["questkeep"].value
    assert first != second
    sign_in("sam", browser=browser)
    assert who_is(browser) == "sam"
    assert SignIn.objects.count() == Session.objects.count() == 1


@pytest.mark.django_db
def test_a_wrong_name_and_a_wrong_password_look_and_cost_the_same(monkeypatch: pytest.MonkeyPatch) -> None:
    from django.contrib.auth.hashers import Argon2PasswordHasher

    someone()
    Person.objects.filter(pk=someone("off").pk).update(is_active=False)
    work: list[str] = []
    for step in ("encode", "verify"):
        real = getattr(Argon2PasswordHasher, step)
        monkeypatch.setattr(Argon2PasswordHasher, step, lambda *a, _real=real, _step=step, **k: work.append(_step) or _real(*a, **k))
    answers = []
    for username, password in [("robin", OTHER), ("nobody", PASSWORD), ("off", PASSWORD)]:
        before = len(work)
        answers.append(sign_in(username, password)[:2])
        assert len(work) == before + 1
    assert answers == [(422, {"code": "invalid", "message": "That username and password do not match."})] * 3
    assert events("sign-in-refused") == 3


@pytest.mark.django_db
def test_guessing_one_password_slows_down_and_then_works_again() -> None:
    someone()
    someone("sam")
    assert [sign_in(password=OTHER)[0] for _ in range(6)] == [422] * 5 + [429]
    assert sign_in()[1]["code"] == "slow-down"
    assert sign_in("sam")[0] == 200
    Tries.objects.update(until=timezone.now() - timedelta(seconds=1))
    assert sign_in()[0] == 200


@pytest.mark.django_db
def test_a_waiting_time_ends_even_if_someone_keeps_trying() -> None:
    someone()
    sign_in(password=OTHER)
    until = set(Tries.objects.values_list("until", flat=True))
    for _ in range(25):
        sign_in(password=OTHER)
    assert set(Tries.objects.values_list("until", flat=True)) == until
    assert set(Tries.objects.values_list("count", flat=True)) == {5}, "tries while waiting count nowhere"
    assert sign_in("sam")[0] == 422, "one name's wait does not stop the others at that address"


@pytest.mark.django_db
def test_guessing_from_elsewhere_does_not_keep_the_person_out(settings: Any) -> None:
    from ipaddress import ip_network

    settings.TRUSTED_PROXIES = [ip_network("127.0.0.1")]
    robin = someone()
    for _ in range(3):
        assert [sign_in(password=OTHER, **{"X-Forwarded-For": "10.0.0.9"})[0] for _ in range(6)] == [422] * 5 + [429]
        assert sign_in(**{"X-Forwarded-For": "10.0.0.7"})[0] == 200
        Tries.objects.update(until=timezone.now())
    for n in range(10):
        for _ in range(5):
            assert sign_in(password=OTHER, **{"X-Forwarded-For": f"10.0.1.{n}"})[0] == 422
    assert sign_in(**{"X-Forwarded-For": "10.0.0.7"})[0] == 429, "guesses from everywhere have a limit too"
    link = accounts.recovery_link_from_the_command_line(robin.username)[0]
    assert send(device(), "POST", "/recover", recover_form(link))[0] == 200
    assert sign_in(password=OTHER, **{"X-Forwarded-For": "10.0.0.7"})[0] == 200


@pytest.mark.django_db
def test_signing_in_starts_the_count_again_for_that_name_and_forgives_nothing_else() -> None:
    someone()
    for _ in range(4):
        sign_in(password=OTHER)
    assert sign_in()[0] == 200
    assert sorted(Tries.objects.values_list("count", flat=True)) == [4, 4]
    assert [sign_in(password=OTHER)[0] for _ in range(5)] == [422] * 5


@pytest.mark.django_db
def test_guessing_many_names_from_one_address_slows_down() -> None:
    someone()
    Tries.objects.create(key=limits._key("address", "127.0.0.1"), count=19, until=timezone.now() + limits.WAIT)
    assert sign_in("a")[0] == 422
    assert sign_in("b")[0] == 429
    assert send(device(), "POST", "/join", join_form("#made-up"))[0] == 429
    assert send(device(), "POST", "/recover", recover_form("#made-up"))[0] == 429


@pytest.mark.parametrize(
    ("trusted", "peer", "said", "counts_as"),
    [
        ("", "10.0.0.1", "1.2.3.4", "10.0.0.1"),
        ("10.0.0.0/8", "10.0.0.1", "1.2.3.4", "1.2.3.4"),
        ("10.0.0.0/8", "10.0.0.1", "9.9.9.9, 1.2.3.4", "1.2.3.4"),
        ("10.0.0.0/8", "10.0.0.1", "9.9.9.9, 1.2.3.4, 10.0.0.2", "1.2.3.4"),
        ("10.0.0.0/8", "10.0.0.1", "nonsense", "10.0.0.1"),
        ("10.0.0.0/8", "10.0.0.1", "", "10.0.0.1"),
        ("10.0.0.0/8", "5.6.7.8", "1.2.3.4", "5.6.7.8"),
        ("10.0.0.0/8", "::ffff:10.0.0.1", "1.2.3.4", "1.2.3.4"),
        ("", "2001:db8:1:2:3:4:5:6", "", "2001:db8:1:2::/64"),
        ("", "::ffff:5.6.7.8", "", "5.6.7.8"),
        ("10.0.0.0/8", "10.0.0.1", "fd7a:115c:a1e0::1234", "fd7a:115c:a1e0::1234"),
        ("10.0.0.0/8", "10.0.0.1", "fd7a:115c:a1e0::1:5678", "fd7a:115c:a1e0::1:5678"),
        ("10.0.0.0/8", "10.0.0.1", "fd7a:115c:a1e1::1234", "fd7a:115c:a1e1::/64"),
    ],
)
def test_only_a_trusted_proxy_can_say_where_a_request_came_from(settings: Any, trusted: str, peer: str, said: str, counts_as: str) -> None:
    from ipaddress import ip_network

    settings.TRUSTED_PROXIES = [ip_network(trusted)] if trusted else []
    assert limits.address(RequestFactory().get("/", REMOTE_ADDR=peer, headers={"X-Forwarded-For": said})) == counts_as


@pytest.mark.django_db
def test_a_session_lasts_60_days_from_its_last_use() -> None:
    browser = device(someone())
    session, seen = Session.objects.get(), SignIn.objects.get()
    assert timedelta(days=59) < session.expire_date - timezone.now() <= timedelta(days=60)
    Session.objects.update(expire_date=timezone.now() + timedelta(days=1))
    assert who_is(browser) == "robin"
    assert Session.objects.get().expire_date < timezone.now() + timedelta(days=2), "used a moment ago, so nothing is written"
    SignIn.objects.update(last_seen_at=timezone.now() - timedelta(hours=2))
    assert send(browser, "PATCH", "/me", {"name": "R"}, **headers())[0] == 200
    assert Session.objects.get().expire_date < timezone.now() + timedelta(days=2), "a save never touches the session"
    assert who_is(browser) == "robin"
    assert Session.objects.get().expire_date > timezone.now() + timedelta(days=59)
    assert SignIn.objects.get().last_seen_at >= seen.last_seen_at
    assert browser.cookies["questkeep"]["max-age"] == 60 * 24 * 60 * 60
    Session.objects.update(expire_date=timezone.now())
    assert who_is(browser) is None


@pytest.mark.django_db
def test_a_new_signing_key_signs_everybody_out(settings: Any) -> None:
    browser = device(someone())
    settings.SECRET_KEY = "another made-up key " * 4
    assert who_is(browser) is None


@pytest.mark.django_db
def test_no_answer_may_be_kept() -> None:
    assert device().get("/api/session")["Cache-Control"] == "no-store"
    assert device(someone()).get("/api/me/sessions")["Cache-Control"] == "no-store"


# Passwords


@pytest.mark.django_db
def test_a_new_password_ends_every_other_session_and_open_link() -> None:
    robin = someone()
    accounts.recovery_link_from_the_command_line("robin")
    here, phone = sign_in()[2], sign_in()[2]
    assert send(here, "PUT", "/me/password", {"current": OTHER, "new": OTHER})[1]["message"] == "That is not your current password."
    assert who_is(phone) == "robin"
    before = here.cookies["questkeep"].value
    assert send(here, "PUT", "/me/password", {"current": PASSWORD, "new": OTHER})[0] == 200
    assert (who_is(here), who_is(phone)) == ("robin", None)
    assert here.cookies["questkeep"].value != before
    assert SignIn.objects.get(person=robin).device == "Laptop"
    assert not Link.objects.exists()
    assert (sign_in()[0], sign_in(password=OTHER)[0]) == (422, 200)


@pytest.mark.django_db
def test_a_stolen_session_cannot_guess_the_password_for_long() -> None:
    browser = device(someone())
    tries = [send(browser, "PUT", "/me/password", {"current": OTHER, "new": OTHER})[0] for _ in range(6)]
    assert tries == [422] * 5 + [429]


@pytest.mark.django_db
@pytest.mark.parametrize("weak", ["short", "password1234", "heronwatcher1", "12345678901"])
def test_a_weak_password_is_refused_with_a_reason(weak: str) -> None:
    browser = device(someone("heronwatcher"))
    status, answer = send(browser, "PUT", "/me/password", {"current": PASSWORD, "new": weak})
    assert (status, answer["code"]) == (422, "invalid")
    assert "assword" in answer["message"]
    assert sign_in("heronwatcher")[0] == 200


@pytest.mark.django_db
def test_the_same_letters_from_another_keyboard_are_the_same_password() -> None:
    link, _ = accounts.invite_from_the_command_line(False)
    assert send(device(), "POST", "/join", join_form(link, password="caf\u00e9 at the corner"))[0] == 200
    assert sign_in("sam", "cafe\u0301 at the corner")[0] == 200


# Links


@pytest.mark.django_db
def test_an_invitation_makes_one_account_with_a_private_space() -> None:
    admin = device(someone("admin", admin=True))
    made = send(admin, "POST", "/admin/invitations")[1]
    assert made["link"].startswith("http://localhost:8080/join#")
    assert token_of(made["link"]) not in json.dumps(list(Link.objects.values()), default=str)
    browser = device()
    status, answer = send(browser, "POST", "/join", join_form(made["link"], username=" Sam ", name="  Sam   Reed "))
    assert (status, answer["me"]["username"], answer["me"]["name"], answer["me"]["admin"]) == (200, "sam", "Sam Reed", False)
    assert answer["me"]["settings"] == RULES["settings"]
    sam = Person.objects.get(username="sam")
    home = Space.objects.visible_to(sam.pk).get()
    assert (home.kind, home.personal_for, Membership.objects.get(space=home).role) == ("personal", sam, "owner")
    assert who_is(browser) == "sam"
    again = send(device(), "POST", "/join", join_form(made["link"], username="jo"))
    assert again == (404, {"code": "not-found", "message": accounts.NO_LINK})


@pytest.mark.django_db
@pytest.mark.parametrize(
    ("change", "code", "says"),
    [
        ({"username": "robin"}, "conflict", "already has that username"),
        ({"username": "ROBIN"}, "conflict", "already has that username"),
        ({"username": "sam reed"}, "invalid", "Pick a username"),
        ({"username": "s\u00e4m"}, "invalid", "Pick a username"),
        ({"username": ""}, "invalid", "Pick a username"),
        ({"username": "a" * 41}, "invalid", "Pick a username"),
        ({"name": "  "}, "invalid", "Enter a name"),
        ({"name": "a" * 41}, "invalid", "40 characters"),
        ({"password": "short"}, "invalid", "too short"),
        ({"timezone": "Mars/Olympus"}, "invalid", "time zone"),
        ({"admin": True}, "invalid", "do not understand"),
    ],
)
def test_a_mistake_while_joining_does_not_use_up_the_link(change: dict[str, Any], code: str, says: str) -> None:
    someone()
    link, _ = accounts.invite_from_the_command_line(False)
    browser = device()
    _, answer = send(browser, "POST", "/join", join_form(link, **change))
    assert (answer["code"], says in answer["message"]) == (code, True), answer
    assert who_is(browser) is None
    assert Person.objects.count() == 1
    assert not Space.objects.exists()
    assert send(browser, "POST", "/join", join_form(link))[0] == 200


@pytest.mark.django_db
def test_a_link_expires_and_fits_only_its_own_purpose() -> None:
    robin = someone()
    invitation, until = accounts.invite_from_the_command_line(False)
    recovery, soon = accounts.recovery_link_from_the_command_line("robin")
    assert timedelta(days=6, hours=23) < until - timezone.now() <= timedelta(days=7)
    assert timedelta(minutes=59) < soon - timezone.now() <= timedelta(hours=1)
    assert send(device(), "POST", "/join", join_form(recovery))[0] == 404
    assert send(device(), "POST", "/recover", recover_form(invitation))[0] == 404
    Link.objects.update(expires_at=timezone.now())
    assert send(device(), "POST", "/join", join_form(invitation))[0] == 404
    assert send(device(), "POST", "/recover", recover_form(recovery))[0] == 404
    robin.refresh_from_db()
    assert robin.check_password(PASSWORD)


@pytest.mark.django_db
def test_recovery_works_once_ends_old_sessions_and_shows_its_date() -> None:
    robin = someone()
    admin, old = device(someone("admin", admin=True)), device(robin)
    first = send(admin, "POST", f"/admin/people/{robin.pk}/recovery")[1]["link"]
    second = send(admin, "POST", f"/admin/people/{robin.pk}/recovery")[1]["link"]
    assert second.startswith("http://localhost:8080/recover#")
    for _ in range(5):
        sign_in(password=OTHER)
    phone = device()
    assert send(phone, "POST", "/recover", recover_form(first))[0] == 404, "a new link cancels the last"
    assert send(phone, "POST", "/recover", recover_form(second, "short"))[0] == 422
    assert who_is(old) == "robin"
    assert send(phone, "POST", "/recover", recover_form(second))[0] == 200
    assert (who_is(phone), who_is(old)) == ("robin", None)
    assert send(phone, "POST", "/recover", recover_form(second))[0] == 404
    assert len(send(phone, "GET", "/me/sessions")[1]["recoveredAt"]) == 1
    assert sign_in(password=OTHER)[0] == 200, "recovering also ends the wait after wrong guesses"


@pytest.mark.django_db
def test_the_command_line_makes_the_first_admin_and_lets_anyone_back_in(capsys: pytest.CaptureFixture[str]) -> None:
    call_command("invite", admin=True)
    link = capsys.readouterr().out.split()[0]
    browser = device()
    assert send(browser, "POST", "/join", join_form(link))[1]["me"]["admin"] is True
    assert send(browser, "GET", "/admin/people")[0] == 200
    call_command("recovery_link", "Sam")
    assert send(device(), "POST", "/recover", recover_form(capsys.readouterr().out.split()[0]))[0] == 200
    with pytest.raises(CommandError, match="not on this server"):
        call_command("recovery_link", "nobody")
    Person.objects.update(is_active=False)
    with pytest.raises(CommandError, match="turned off"):
        call_command("recovery_link", "sam")


@pytest.mark.django_db
def test_the_database_refuses_a_link_that_does_not_fit() -> None:
    robin, later = someone(), timezone.now() + timedelta(hours=1)
    for wrong in (
        {"kind": "recover"},
        {"kind": "join", "person": robin},
        {"kind": "recover", "person": robin, "makes_admin": True},
        {"kind": "other"},
    ):
        with pytest.raises(IntegrityError), transaction.atomic():
            Link.objects.create(token_hash="x", expires_at=later, **wrong)


# One's own account


@pytest.mark.django_db
def test_changing_your_name_zone_and_settings() -> None:
    robin = someone()
    Person.objects.update(settings=RULES["settings"])
    browser = device(robin)
    change = lambda form, key=None: send(browser, "PATCH", "/me", form, **headers(key))  # noqa: E731
    form = {"name": " Robin  B ", "settings": {"theme": "dark", "allDayReminderTime": "07:30"}}
    status, me = change(form, "press")
    assert (status, me["name"], me["timezone"]) == (200, "Robin B", "America/Chicago")
    assert me["settings"] == {**RULES["settings"], "theme": "dark", "allDayReminderTime": "07:30"}
    assert Person.objects.get().rev == robin.rev + 1
    later = change({"name": "Robin C"})[1]
    assert change(form, "press") == (200, me)
    assert Person.objects.get().name == later["name"] == "Robin C", "a repeat does nothing over a newer change"
    for wrong in (
        {"timezone": "Mars/Olympus"}, {"name": " "}, {"settings": {"allDayReminderTime": "25:00"}}, 
        {"settings": {"allDayReminderTime": ""}},
        {"settings": {"theme": None}}, {"settings": {"coins": 5}}, {"admin": True}, {"username": "x"}, {"name": None},
    ):  # fmt: skip
        assert change(wrong)[0] == 422, wrong
    assert change({})[1] == later
    assert change({"timezone": "Europe/Dublin"})[1]["timezone"] == "Europe/Dublin"


@pytest.mark.django_db
def test_a_tab_that_shows_someone_else_is_signed_out() -> None:
    """Two tabs share one sign-in. The one that still shows Robin must not read or save anything as Sam."""
    robin, sam = someone(), someone("sam")
    browser = device(sam)
    old = {"Questkeep-Person": str(robin.pk)}
    assert send(browser, "GET", "/changes", **old)[1]["code"] == "signed-out"
    assert send(browser, "PATCH", "/me", {"name": "R"}, **headers(), **old)[1]["code"] == "signed-out"
    assert Person.objects.get(pk=sam.pk).name == "Sam"
    assert send(browser, "PATCH", "/me", {"name": "S"}, **headers(), **{"Questkeep-Person": str(sam.pk)})[1]["name"] == "S"
    assert who_is(browser) == "sam"
    # Its sign-out button would otherwise sign Sam out.
    assert send(browser, "DELETE", "/session", **old)[0] == 200
    assert who_is(browser) == "sam"
    assert send(browser, "DELETE", "/session", **{"Questkeep-Person": str(sam.pk)})[0] == 200
    assert who_is(browser) is None


# Looking after the server


@pytest.mark.django_db
def test_an_admin_sees_accounts_and_nothing_inside_them() -> None:
    admin, robin = someone("admin", admin=True), someone()
    Person.objects.filter(pk=robin.pk).update(last_login="2027-01-05T03:30:00Z")
    space((robin, "owner"))
    rows = send(device(admin), "GET", "/admin/people")[1]
    assert [r["username"] for r in rows] == ["admin", "robin"]
    assert rows[1] == {
        "id": str(robin.pk),
        "username": "robin",
        "name": "Robin",
        "active": True,
        "admin": False,
        "lastSignIn": "2027-01-04",
    }


@pytest.mark.django_db
def test_turning_an_account_off_and_on() -> None:
    robin = someone()
    admin, theirs = device(someone("admin", admin=True)), device(robin)
    link = accounts.recovery_link_from_the_command_line("robin")[0]
    path = f"/admin/people/{robin.pk}"
    assert send(admin, "PATCH", path, {"active": False})[0] == 200
    assert who_is(theirs) is None
    assert sign_in()[1]["message"] == accounts.NO_MATCH
    assert send(device(), "POST", "/recover", recover_form(link))[0] == 404
    assert send(admin, "POST", f"{path}/recovery")[1]["code"] == "conflict"
    assert send(admin, "PATCH", path, {"active": True})[0] == 200
    assert who_is(theirs) is None, "an old session does not come back"
    assert send(device(), "POST", "/recover", recover_form(link))[0] == 404, "nor does an old link"
    assert sign_in()[0] == 200
    assert (events("turned-off"), events("turned-on")) == (1, 1)
    send(admin, "PATCH", path, {"active": True})
    assert events("turned-on") == 1


@pytest.mark.django_db
def test_an_owner_hands_a_shared_space_over_before_leaving() -> None:
    robin, admin = someone(), device(someone("admin", admin=True))
    space((robin, "owner"), kind="personal", personal_for=robin)
    home = space((robin, "owner"))
    path = f"/admin/people/{robin.pk}"
    assert send(admin, "PATCH", path, {"active": False})[1]["code"] == "conflict"
    Space.objects.filter(pk=home.pk).update(deleted_at=timezone.now())
    assert send(admin, "PATCH", path, {"active": False})[0] == 200


@pytest.mark.django_db
def test_the_last_admin_stays() -> None:
    boss = someone("boss", admin=True)
    browser, path = device(boss), f"/admin/people/{boss.pk}"
    for change in ({"admin": False}, {"active": False}):
        assert send(browser, "PATCH", path, change)[1]["code"] == "conflict"
    assert who_is(browser) == "boss"
    robin = someone()
    assert send(browser, "PATCH", f"/admin/people/{robin.pk}", {"admin": True})[0] == 200
    open_link = send(browser, "POST", "/admin/invitations")[1]["link"]
    assert send(browser, "PATCH", path, {"admin": False})[0] == 200
    assert send(browser, "GET", "/admin/people")[0] == 403
    assert send(device(), "POST", "/join", join_form(open_link))[0] == 404, "links by a former admin stop working"


@pytest.mark.django_db
def test_turning_an_admin_off_cancels_their_invitations() -> None:
    boss, other = device(someone("boss", admin=True)), someone("other", admin=True)
    link = send(device(other), "POST", "/admin/invitations")[1]["link"]
    assert send(boss, "PATCH", f"/admin/people/{other.pk}", {"active": False})[0] == 200
    assert send(device(), "POST", "/join", join_form(link))[0] == 404


@pytest.mark.django_db
def test_an_admin_cannot_change_someone_who_does_not_exist() -> None:
    admin = device(someone("admin", admin=True))
    assert send(admin, "PATCH", f"/admin/people/{uuid4()}", {"active": False})[0] == 404
    assert send(admin, "POST", f"/admin/people/{uuid4()}/recovery")[0] == 404


# Two at once


def _fake(browser: Client | None = None) -> Any:
    """A request to hand to the services directly, with a session of its own."""
    from importlib import import_module

    from django.conf import settings
    from django.contrib.auth.models import AnonymousUser

    request = RequestFactory().post("/")
    request.session = import_module(settings.SESSION_ENGINE).SessionStore()
    request.user = AnonymousUser()
    return request


def _count(results: list[Any], kind: type) -> int:
    return sum(isinstance(r, kind) for r in results)


@pytest.mark.django_db(transaction=True)
def test_two_people_with_one_invitation_make_one_account() -> None:
    link = accounts.invite_from_the_command_line(True)[0]
    token = token_of(link)
    jobs: list[Callable[[], Any]] = [
        lambda n=n: accounts.join(_fake(), token, f"p{n}", "P", PASSWORD, "UTC", "") for n in range(4)
    ]  # fmt: skip
    results = together(*jobs)
    assert (_count(results, Person), _count(results, Refused)) == (1, 3), results
    assert Person.objects.count() == Space.objects.count() == Session.objects.count() == 1


@pytest.mark.django_db(transaction=True)
def test_two_invitations_and_one_username() -> None:
    tokens = [token_of(accounts.invite_from_the_command_line(False)[0]) for _ in range(3)]
    results = together(*[lambda t=t: accounts.join(_fake(), t, "sam", "Sam", PASSWORD, "UTC", "") for t in tokens])
    assert (_count(results, Person), sorted(r.code for r in results if isinstance(r, Refused))) == (1, ["conflict", "conflict"]), results
    assert Link.objects.count() == 2


@pytest.mark.django_db(transaction=True)
def test_two_admins_cannot_remove_each_other() -> None:
    for _ in range(10):
        a, b = someone(f"a{uuid4().hex[:8]}", admin=True), someone(f"b{uuid4().hex[:8]}", admin=True)
        results = together(
            lambda a=a, b=b: accounts.change_person(a.pk, b.pk, None, False),
            lambda a=a, b=b: accounts.change_person(b.pk, a.pk, False, None),
        )
        assert sorted(r.code for r in results if r) == ["forbidden"], results
        assert Person.objects.filter(is_admin=True, is_active=True).count() == 1
        Person.objects.update(is_admin=False)


@pytest.mark.django_db(transaction=True)
def test_many_guesses_at_once_do_not_slip_past_the_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    someone()
    checked: list[str] = []
    monkeypatch.setattr(accounts, "_matches", lambda password, who: checked.append(password) or False)
    results = together(*[lambda n=n: accounts.sign_in(_fake(), "robin", f"guess {n}", "") for n in range(16)])
    assert len(checked) == 5
    assert sorted(r.code for r in results) == ["invalid"] * 5 + ["slow-down"] * 11


@pytest.mark.django_db(transaction=True)
def test_only_one_password_is_checked_at_a_time(monkeypatch: pytest.MonkeyPatch) -> None:
    """Each check takes about 100 MB, and the container has 512."""
    now, most = [], []

    def slow(*_: Any) -> bool:
        now.append(1)
        most.append(len(now))
        time.sleep(0.02)
        now.pop()
        return False

    monkeypatch.setattr(accounts, "check_password", slow)
    monkeypatch.setattr(accounts, "make_password", slow)
    together(*[lambda: accounts._matches("x", None), lambda: accounts._hashed(PASSWORD, "robin", "Robin")] * 4)
    assert most == [1] * 8


@pytest.mark.django_db(transaction=True)
def test_trouble_while_tidying_up_does_not_undo_a_sign_in(monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture) -> None:
    someone()

    def trouble() -> None:
        raise OperationalError("deadlock detected, and something private")

    monkeypatch.setattr(accounts, "tidy", trouble)
    status, _, browser = sign_in()
    assert (status, who_is(browser)) == (200, "robin")
    assert "OperationalError" in caplog.text
    assert "private" not in caplog.text


@pytest.mark.django_db(transaction=True)
def test_a_new_password_and_tidying_up_never_deadlock() -> None:
    """Both remove a link and a session. This one holds the link, and the other must not already hold the session."""
    robin = someone()
    device(robin)
    link = accounts.recovery_link_from_the_command_line("robin")[0]
    Session.objects.update(expire_date=timezone.now() - timedelta(days=1))
    Link.objects.update(expires_at=timezone.now() - timedelta(days=1))

    held = Event()

    def choose() -> None:
        with transaction.atomic():
            Link.objects.filter(token_hash=accounts._fingerprint(token_of(link))).delete()
            held.set()
            until_someone_waits()
            accounts._end_all(robin)

    def tidy() -> None:
        assert held.wait(10)
        accounts.tidy()

    assert together(choose, tidy) == [None, None]
    assert not Session.objects.exists()


@pytest.mark.django_db(transaction=True)
def test_a_new_password_that_loses_a_race_is_not_saved() -> None:
    robin, held = someone(), Event()
    device(robin)

    def change() -> None:
        with transaction.atomic():
            still = Person.objects.select_for_update(no_key=True).get(pk=robin.pk)
            held.set()
            accounts._choose(still, make_password(OTHER))
            until_someone_waits()

    def another() -> Person:
        assert held.wait(10)
        return accounts.change_password(_fake(), SignIn(person=robin, device=""), PASSWORD, "nine slow otters")

    results = together(change, another)
    assert isinstance(results[1], Refused) and results[1].code == "stale", results
    assert Person.objects.get().check_password(OTHER)


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("meanwhile", ["password", "turned off"])
def test_a_sign_in_that_loses_a_race_does_not_get_in(meanwhile: str, monkeypatch: pytest.MonkeyPatch) -> None:
    """The password was right when checked, and is not any more by the time the session would start."""
    robin, checked = someone(), Event()
    real = accounts._matches

    def after_the_check(password: str, who: Person | None) -> bool:
        right = real(password, who)
        checked.set()
        assert held.wait(10)
        return right

    held = Event()
    monkeypatch.setattr(accounts, "_matches", after_the_check)

    def slow() -> Any:
        return accounts.sign_in(_fake(), "robin", PASSWORD, "")

    def change() -> None:
        assert checked.wait(10)
        with transaction.atomic():
            still = Person.objects.select_for_update(no_key=True).get(pk=robin.pk)
            held.set()
            until_someone_waits()
            if meanwhile == "password":
                accounts._choose(still, make_password(OTHER))
            else:
                Person.objects.filter(pk=robin.pk).update(is_active=False)

    results = together(change, slow)
    assert isinstance(results[1], Refused), results
    assert results[1].message == accounts.NO_MATCH
    assert not Session.objects.exists()


# What is kept, and what never is


@pytest.mark.django_db
def test_nothing_typed_reaches_the_log_or_the_record(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG)
    link = accounts.invite_from_the_command_line(False)[0]
    typed = ["heronry", "Wren Tidewater", "marsh lantern 42", "wrong lantern 43", "new lantern 44", "Attic tablet", token_of(link)]
    username, name, password, wrong, new, label, _ = typed
    browser = device()
    send(browser, "POST", "/join", join_form(link, username=username, name=name, password=password, device=label))
    send(browser, "PUT", "/me/password", {"current": password, "new": new})
    sign_in(username, wrong)
    sign_in(wrong, password)
    send(device(), "POST", "/recover", recover_form(link))
    send(device(), "POST", "/session", {"username": username, "password": password, "device": label, wrong: 1})
    record = json.dumps([list(t.objects.values()) for t in (SecurityEvent, Tries, Link)], default=str)
    assert [t for t in typed if t in caplog.text or t in record] == []
    assert events("sign-in-refused") == 2


@pytest.mark.django_db
def test_old_records_go_when_someone_signs_in() -> None:
    robin, now = someone(), timezone.now()
    old = device(robin)
    accounts.invite_from_the_command_line(False)
    accounts.recovery_link_from_the_command_line("robin")
    for key in ("old", "new"):
        RepeatRequest.objects.create(person=robin, key=key, fingerprint="x")
    Tries.objects.create(key="old", count=3, until=now - timedelta(minutes=1))
    Session.objects.update(expire_date=now - timedelta(days=1))
    SecurityEvent.objects.filter(kind="invited").update(at=now - timedelta(days=181))
    SecurityEvent.objects.filter(kind="recovery-link-made").update(at=now - timedelta(days=179))
    Link.objects.filter(kind="join").update(expires_at=now - timedelta(minutes=1))
    RepeatRequest.objects.filter(key="old").update(created_at=now - timedelta(hours=49))
    assert sign_in()[0] == 200
    assert who_is(old) is None
    assert SignIn.objects.count() == Session.objects.count() == 1
    assert (events("invited"), events("recovery-link-made")) == (0, 1)
    assert [x.kind for x in Link.objects.all()] == ["recover"]
    assert not Tries.objects.filter(key="old").exists()
    assert [r.key for r in RepeatRequest.objects.all()] == ["new"]


@pytest.mark.django_db
def test_a_restore_ends_every_session_and_link() -> None:
    robin = someone()
    browser, link = device(robin), accounts.recovery_link_from_the_command_line("robin")[0]
    sign_in(password=OTHER)
    call_command("after_restore", verbosity=0)
    assert who_is(browser) is None
    assert not SignIn.objects.exists()
    assert not Tries.objects.exists()
    assert send(device(), "POST", "/recover", recover_form(link))[0] == 404
    assert sign_in()[0] == 200


@pytest.mark.django_db
def test_a_trial_says_so_to_everyone(client: Client, settings: Any) -> None:
    assert client.get("/api/session", headers=headers()).json()["trial"] is False
    settings.TRIAL = True
    assert client.get("/api/session", headers=headers()).json()["trial"] is True
