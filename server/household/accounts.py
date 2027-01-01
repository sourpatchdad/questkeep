"""Joining, signing in, recovering, and looking after the people on a server.

Nothing here opens a space. Someone who looks after the server sees usernames
and the last day each person signed in, and never a list or a task.

Locks are taken in one order: the server's row, then people, then links, then sessions.
"""

import hashlib
import logging
import re
import secrets
import unicodedata
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta
from threading import Lock
from typing import Any
from uuid import UUID

from django.conf import settings
from django.contrib.auth import login, logout
from django.contrib.auth.hashers import check_password, make_password
from django.contrib.auth.password_validation import validate_password
from django.contrib.sessions.models import Session
from django.core.exceptions import ValidationError
from django.db import DatabaseError, IntegrityError, connection, transaction
from django.db.models import F
from django.http import HttpRequest
from django.utils import timezone

from rules.contracts import RULES
from rules.dates import is_time, is_zone
from rules.draft import length, one_line
from rules.errors import Refused
from rules.shapes import SettingsChange

from . import limits, reminders, sharing
from .models import Link, Membership, Person, RepeatRequest, SecurityEvent, ServerState, SignIn, Space, SpaceInvitation, Tries
from .writing import changing

log = logging.getLogger("questkeep")
Event = SecurityEvent.Kind
JOIN_WITHIN, RECOVER_WITHIN = timedelta(days=7), timedelta(hours=1)
KEEP_EVENTS, KEEP_ANSWERS = timedelta(days=180), timedelta(hours=48)
NO_MATCH = "That username and password do not match."
NO_LINK = "This link no longer works. Ask for a new one."
NO_PERSON = "That person is not on this server."

# One password check takes about 100 MB on purpose. Several at once would run the server out of memory.
_one_at_a_time = Lock()


def _typed(password: str) -> str:
    """Phones and computers can send the same letters as different bytes."""
    return unicodedata.normalize("NFKC", password)


def _matches(password: str, person: Person | None) -> bool:
    """As slow for someone who does not exist, so the wait gives nothing away."""
    with _one_at_a_time:
        return check_password(_typed(password), person.password if person else "!")


def _hashed(password: str, username: str, name: str) -> str:
    try:
        validate_password(_typed(password), Person(username=username, name=name))
    except ValidationError as e:
        raise Refused("invalid", " ".join(e.messages)) from None
    with _one_at_a_time:
        return make_password(_typed(password))


def _name(typed: str) -> str:
    name = one_line(typed)
    if not name:
        raise Refused("invalid", "Enter a name.")
    if length(name) > 40:
        raise Refused("invalid", "Keep the name to 40 characters.")
    return name


def _zone(typed: str) -> str:
    if not is_zone(typed):
        raise Refused("invalid", "Choose a valid time zone.")
    return typed


def _note(kind: Event, person: Person | None, actor: UUID | None) -> None:
    SecurityEvent.objects.create(kind=kind, person=person, actor_id=actor)


# Sessions


def _open(request: HttpRequest, person: Person, device: str) -> None:
    """Sign this device in. Always the last step of a transaction, so a failure cannot leave the session behind."""
    request.session.flush()
    login(request, person)
    request.session.save()
    SignIn.objects.create(session_id=request.session.session_key, person=person, device=one_line(device)[:60] or "Unknown device")


def _end_all(person: Person) -> None:
    Session.objects.filter(signin__person=person).delete()


def current(request: HttpRequest) -> SignIn | None:
    """Who is asking, and from which device. None when signed out, ended from elsewhere, or turned off."""
    if not request.user.is_authenticated:
        return None
    # Tabs share one sign-in. One that still shows someone else must not act as whoever signed in since.
    if request.headers.get("Questkeep-Person", str(request.user.pk)) != str(request.user.pk):
        return None
    found = SignIn.objects.filter(session_id=request.session.session_key, person_id=request.user.pk).select_related("person").first()
    # Only while reading. A save must not come back as signed out because someone ended the session in the same instant.
    if found and request.method == "GET" and found.last_seen_at < timezone.now() - timedelta(hours=1):
        SignIn.objects.filter(pk=found.pk).update(last_seen_at=timezone.now())
        request.session.modified = True  # Starts the 60 days again.
    return found


def sign_in(request: HttpRequest, username: str, password: str, device: str) -> Person:
    username = username.strip().lower()
    limits.count(request, username)
    person = Person.objects.filter(username=username, is_active=True).first()
    if not _matches(password, person) or not person:
        _note(Event.REFUSED, person, None)
        raise Refused("invalid", NO_MATCH)
    with transaction.atomic():
        # The check above takes a while. Whoever changed the password or turned the account off meanwhile comes first.
        still = Person.objects.select_for_update(no_key=True).filter(pk=person.pk, password=person.password, is_active=True).first()
        if not still:
            raise Refused("invalid", NO_MATCH)
        limits.it_was_fine(request, username)
        _note(Event.SIGNED_IN, still, still.pk)
        _open(request, still, device)
    try:
        tidy()
    except DatabaseError as e:
        # They are signed in, and must hear so. The next sign-in tidies up.
        log.warning("tidying up failed: %s", type(e).__name__)
    return still


def sign_out(request: HttpRequest) -> None:
    # A tab that still shows someone else must not sign out whoever is here now. That someone is signed out already.
    if request.headers.get("Questkeep-Person", str(request.user.pk)) == str(request.user.pk):
        logout(request)


def devices(person: Person, here: SignIn) -> list[dict[str, Any]]:
    mine = SignIn.objects.filter(person=person, session__expire_date__gt=timezone.now()).order_by("-last_seen_at")
    return [
        {"id": s.pk, "device": s.device, "created_at": s.created_at, "last_seen_at": s.last_seen_at, "here": s.pk == here.pk} for s in mine
    ]


def recoveries(person: Person) -> list[datetime]:
    """When a link was used to choose a new password. The person sees these, so nobody else can do it unnoticed."""
    return list(SecurityEvent.objects.filter(kind=Event.RECOVERED, person=person).order_by("-at").values_list("at", flat=True))


def end_session(request: HttpRequest, here: SignIn, sign_in_id: UUID) -> None:
    if sign_in_id == here.pk:
        return sign_out(request)
    if not Session.objects.filter(signin__pk=sign_in_id, signin__person=here.person_id).delete()[0]:
        raise Refused("not-found", "That device is already signed out.")


def change_password(request: HttpRequest, here: SignIn, old: str, new: str) -> Person:
    person = here.person
    limits.count(request, person.username)
    if not _matches(old, person):
        _note(Event.REFUSED, person, person.pk)
        raise Refused("invalid", "That is not your current password.")
    limits.it_was_fine(request, person.username)
    hashed = _hashed(new, person.username, person.name)
    with transaction.atomic():
        still = Person.objects.select_for_update(no_key=True).filter(pk=person.pk, password=person.password, is_active=True).first()
        if not still:
            raise Refused("stale", "Your password was just changed somewhere else.")
        _choose(still, hashed)
        _note(Event.PASSWORD_CHANGED, still, still.pk)
        _open(request, still, here.device)
    return still


def _choose(person: Person, hashed: str) -> None:
    """A new password ends every session and cancels a link that could set another."""
    person.password = hashed
    person.save(update_fields=["password"])
    Link.objects.filter(person=person).delete()
    _end_all(person)


# Links


def _fingerprint(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _make_link(kind: Link.Kind, within: timedelta, **about: Any) -> tuple[str, datetime]:
    """The token goes after `#`, which a browser never sends, so it stays out of every log on the way."""
    token, expires = secrets.token_urlsafe(32), timezone.now() + within
    Link.objects.create(kind=kind, token_hash=_fingerprint(token), expires_at=expires, **about)
    return f"{settings.PUBLIC_URL}/{kind}#{token}", expires


def _find_link(request: HttpRequest, kind: Link.Kind, token: str) -> Link:
    limits.count(request)
    link = Link.objects.filter(kind=kind, token_hash=_fingerprint(token), expires_at__gt=timezone.now()).select_related("person").first()
    if not link:
        raise Refused("not-found", NO_LINK)
    limits.it_was_fine(request)
    return link


def _use(link: Link) -> None:
    """Of two people with the same link, one gets here first and the other finds it gone."""
    if not Link.objects.filter(pk=link.pk, expires_at__gt=timezone.now()).delete()[0]:
        raise Refused("not-found", NO_LINK)


def join(request: HttpRequest, token: str, username: str, name: str, password: str, zone: str, device: str) -> Person:
    link = _find_link(request, Link.Kind.JOIN, token)
    username = username.strip().lower()
    if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,39}", username):
        raise Refused("invalid", "Pick a username of up to 40 letters and numbers. Dots, dashes, and underscores can go in between.")
    name, zone = _name(name), _zone(zone)
    hashed = _hashed(password, username, name)
    with transaction.atomic():
        _use(link)
        try:
            with transaction.atomic():
                person = Person.objects.create(
                    username=username, name=name, timezone=zone, password=hashed, settings=RULES["settings"], is_admin=link.makes_admin
                )
        except IntegrityError:
            raise Refused("conflict", "Someone here already has that username. Pick another.") from None
        home = Space.objects.create(name="Personal", kind=Space.Kind.PERSONAL, personal_for=person)
        Membership.objects.create(space=home, person=person, role=Membership.Role.OWNER)
        _note(Event.JOINED, person, person.pk)
        _open(request, person, device)
    return person


def recover(request: HttpRequest, token: str, password: str, device: str) -> Person:
    link = _find_link(request, Link.Kind.RECOVER, token)
    assert link.person  # noqa: S101 - the database says so too
    hashed = _hashed(password, link.person.username, link.person.name)
    with transaction.atomic():
        # Also whoever this browser is signed in as, because opening a session ends theirs.
        rows = Person.objects.select_for_update(no_key=True).filter(pk__in=[link.person.pk, request.user.pk]).order_by("pk")
        person = {p.pk: p for p in rows}.get(link.person.pk)
        if not person or not person.is_active:
            raise Refused("not-found", NO_LINK)
        _use(link)
        _choose(person, hashed)
        limits.forget(request, person.username)
        _note(Event.RECOVERED, person, None)
        _open(request, person, device)
    return person


# One's own account


def change_me(person: Person, name: str | None, zone: str | None, change: SettingsChange | None) -> Person:
    try:
        return _change_me(person, name, zone, change)
    except Refused as e:
        if e.code != "not-found":
            raise
        # They were removed from a space, or it was deleted, just after this looked up which ones they are in.
        return _change_me(person, name, zone, change)


def _change_me(person: Person, name: str | None, zone: str | None, change: SettingsChange | None) -> Person:
    # Reminders for all-day tasks follow the person, and everyone in a space sees their name.
    # So these change something in each of their spaces.
    moves = zone is not None or (change is not None and "all_day_reminder_time" in change.model_fields_set)
    spaces = Space.objects.visible_to(person.pk).values_list("pk", flat=True) if moves or name is not None else ()
    with changing(person.pk, spaces=spaces, people=[person.pk]) as work:
        me = work.people[person.pk]
        if name is not None:
            me.name = _name(name)
        if zone is not None:
            me.timezone = _zone(zone)
        if change:
            wanted = change.wire()
            if not is_time(wanted.get("allDayReminderTime", "09:00")):
                raise Refused("invalid", "Enter a valid time.")
            me.settings = {**me.settings, **wanted}
        me.save(update_fields=["name", "timezone", "settings"])
        if moves:
            reminders.refresh(me.pk)
    return me


# Looking after the server


@contextmanager
def _looking_after(actor: UUID) -> Iterator[None]:
    """One at a time, and checked after waiting. Otherwise two admins could remove each other and leave nobody."""
    with transaction.atomic():
        ServerState.objects.select_for_update().get()
        if not Person.objects.filter(pk=actor, is_admin=True, is_active=True).exists():
            raise Refused("forbidden", "Only someone who looks after this server can do that.")
        yield


def people(actor: Person) -> list[dict[str, Any]]:
    if not actor.is_admin:
        raise Refused("forbidden", "Only someone who looks after this server can do that.")
    return [
        {"id": p.pk, "username": p.username, "name": p.name, "active": p.is_active, "admin": p.is_admin, "last_sign_in": p.last_login}
        for p in Person.objects.order_by("username")
    ]


def invite(actor: UUID) -> tuple[str, datetime]:
    with _looking_after(actor):
        _note(Event.INVITED, None, actor)
        return _make_link(Link.Kind.JOIN, JOIN_WITHIN, made_by_id=actor)


def invite_from_the_command_line(admin: bool) -> tuple[str, datetime]:
    with transaction.atomic():
        _note(Event.INVITED, None, None)
        return _make_link(Link.Kind.JOIN, JOIN_WITHIN, makes_admin=admin)


def recovery_link(actor: UUID, person_id: UUID) -> tuple[str, datetime]:
    with _looking_after(actor):
        return _recovery_link(actor, Person.objects.filter(pk=person_id))


def recovery_link_from_the_command_line(username: str) -> tuple[str, datetime]:
    with transaction.atomic():
        return _recovery_link(None, Person.objects.filter(username=username.strip().lower()))


def _recovery_link(actor: UUID | None, who: Any) -> tuple[str, datetime]:
    person = who.select_for_update(no_key=True).first()
    if not person:
        raise Refused("not-found", NO_PERSON)
    if not person.is_active:
        raise Refused("conflict", "This account is turned off. Turn it on first.")
    Link.objects.filter(person=person).delete()
    _note(Event.RECOVERY_LINK, person, actor)
    return _make_link(Link.Kind.RECOVER, RECOVER_WITHIN, person=person, made_by_id=actor)


def change_person(actor: UUID, person_id: UUID, active: bool | None, admin: bool | None) -> None:
    with _looking_after(actor):
        # Spaces first, as everywhere, or this and a save in one of them could wait for each other forever.
        shared = Space.objects.filter(membership__person_id=person_id, deleted_at=None).exclude(kind=Space.Kind.PERSONAL)
        theirs = [] if active is None else list(Space.objects.select_for_update().filter(pk__in=shared.values("pk")).order_by("pk"))
        asked = sharing.withdraw([s.pk for s in theirs], person_id) if active is False else []
        rows = Person.objects.select_for_update(no_key=True).filter(pk__in=[person_id, *asked]).order_by("pk")
        if not (person := next((p for p in rows if p.pk == person_id), None)):
            raise Refused("not-found", NO_PERSON)
        if active is not None and {s.pk for s in theirs} != set(shared.values_list("pk", flat=True)):
            raise Refused("conflict", "This person just came into a space or left one. Try again.")
        if active is not None and active != person.is_active:
            owns = Space.objects.filter(deleted_at=None, membership__person=person, membership__role="owner")
            if not active and owns.exclude(kind=Space.Kind.PERSONAL).exists():
                raise Refused("conflict", "This person owns a shared space. They have to hand it over first.")
            person.is_active = active
            _note(Event.TURNED_ON if active else Event.TURNED_OFF, person, actor)
        if admin is not None and admin != person.is_admin:
            person.is_admin = admin
            _note(Event.MADE_ADMIN if admin else Event.NO_LONGER_ADMIN, person, actor)
        person.rev = F("rev") + 1
        person.save(update_fields=["is_active", "is_admin", "rev"])
        Person.objects.filter(pk__in=asked).update(rev=F("rev") + 1)
        if not Person.objects.filter(is_admin=True, is_active=True).exists():
            raise Refused("conflict", "Someone has to look after this server. Make another person an admin first.")
        if not person.is_active:
            Link.objects.filter(person=person).delete()
            _end_all(person)
        if theirs:
            for s in theirs:
                sharing.release([s.pk], person.pk) if active is False else reminders.settle(s.pk)
            Space.objects.filter(pk__in=[s.pk for s in theirs]).update(rev=F("rev") + 1)
        if not (person.is_active and person.is_admin):
            Link.objects.filter(made_by=person).delete()


# Keeping the tables small


def tidy() -> None:
    """Runs after a sign-in, because nothing else in this version runs by itself. If another is at it, that one is enough."""
    now = timezone.now()
    with transaction.atomic():
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_try_advisory_xact_lock(hashtext('questkeep tidy'))")
            if not cursor.fetchone()[0]:
                return
        Link.objects.filter(expires_at__lte=now).delete()
        Session.objects.filter(expire_date__lte=now).delete()
        Tries.objects.filter(until__lte=now).delete()
        SecurityEvent.objects.filter(at__lte=now - KEEP_EVENTS).delete()
        RepeatRequest.objects.filter(created_at__lte=now - KEEP_ANSWERS).delete()
        SpaceInvitation.objects.filter(expires_at__lte=now).delete()


def after_restore() -> None:
    """An old backup can hold a session someone has ended since, or a link that was used. Nobody gets in with either.

    It can also hold an invitation to a space that was cancelled since, so those have to be sent again.
    """
    Session.objects.all().delete()
    Link.objects.all().delete()
    Tries.objects.all().delete()
    SpaceInvitation.objects.all().delete()
