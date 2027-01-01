"""Spaces that people share: who is invited, who is in, and what becomes of their tasks when they go.

Nothing here looks inside a space for someone who is not in it. A server admin
has no special rights, which is why handing a space over without its owner is
only possible from the command line.
"""

import re
from collections.abc import Iterable
from datetime import timedelta
from typing import Any
from uuid import UUID, uuid4

from django.db import transaction
from django.db.models import F

from rules.errors import Refused

from . import clock, limits, reminders
from .belongings import clean
from .lists import space_wire
from .models import Membership, Occurrence, Person, SecurityEvent, ServerState, Space, SpaceInvitation, Task
from .writing import NO_SPACE, Work, changing

type Wire = dict[str, Any]
Role = Membership.Role
Event = SecurityEvent.Kind
OPEN_FOR = timedelta(days=14)
# Far more than a household needs. They keep one person from filling the server or someone's screen.
MOST_SPACES = 20
# A deleted space is still stored, so it counts for a while.
DELETED_COUNTS_FOR = timedelta(days=30)
MOST_WAITING = 20
KINDS = (Space.Kind.HOUSEHOLD, Space.Kind.TEAM, Space.Kind.GROUP)
NO_INVITATION = "That invitation is gone. Ask for a new one."
NOT_HERE = "That person is not in this space."
ALONE = "A personal space has one member."


def _note(kind: str, person: UUID, actor: UUID | None) -> None:
    SecurityEvent.objects.create(kind=kind, person_id=person, actor_id=actor)


def _tell(*people: UUID) -> None:
    """Their devices ask whether anything is new, and a person's own number is how they learn of it."""
    # Lowest id first, so two of these can wait for each other but never deadlock.
    list(Person.objects.select_for_update(no_key=True).filter(pk__in=people).order_by("pk").values_list("pk"))
    Person.objects.filter(pk__in=people).update(rev=F("rev") + 1)


def _shared(work: Work, space_id: UUID) -> Space:
    if work.spaces[space_id].kind == Space.Kind.PERSONAL:
        raise Refused("invalid", ALONE)
    return work.spaces[space_id]


def _member(space_id: UUID, person_id: UUID) -> Membership:
    if not (found := Membership.objects.select_related("person").filter(space_id=space_id, person_id=person_id).first()):
        raise Refused("not-found", NOT_HERE)
    return found


# Spaces


def create(actor: UUID, name: str, kind: str, plain: bool) -> Wire:
    with changing(actor, people=[actor]):
        if not (name := clean(name, 40)):
            raise Refused("invalid", "Give the space a name.")
        if kind not in KINDS:
            raise Refused("invalid", "That is not a kind of space this version has.")
        owned = Membership.objects.filter(person_id=actor, role=Role.OWNER, space__kind__in=KINDS)
        if owned.exclude(space__deleted_at__lte=clock.now() - DELETED_COUNTS_FOR).count() >= MOST_SPACES:
            raise Refused("conflict", f"You can own {MOST_SPACES} shared spaces, with those you deleted in the last 30 days.")
        made = Space.objects.create(name=name, kind=kind, plain=plain)
        Membership.objects.create(space=made, person_id=actor, role=Role.OWNER)
        return space_wire(made)


def delete(actor: UUID, space_id: UUID) -> None:
    """Gone for everyone at once. The command line can bring it back."""
    with changing(actor, spaces=[space_id]) as work:
        work.member(space_id, "owner")
        _shared(work, space_id)
        waiting = SpaceInvitation.objects.filter(space_id=space_id)
        asked = [p for p in waiting.values_list("person_id", flat=True) if p]
        waiting.delete()
        # They are not in the space, so nothing else would tell them that it is gone.
        _tell(*asked)
        Space.objects.filter(pk=space_id).update(deleted_at=clock.now())
        _note(Event.SPACE_DELETED, actor, actor)


# Invitations


def invite(actor: UUID, space_id: UUID, username: str) -> Wire:
    """Ask someone in by the exact name they sign in with.

    The answer is the same whether or not there is such an account, so nobody can use this to find out who is here.
    An invitation to a name that is free stays with nobody, also when someone takes that name later.
    """
    with changing(actor, spaces=[space_id]) as work:
        work.member(space_id, "admin")
        _shared(work, space_id)
        username = username.strip().lower()
        if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,39}", username):
            raise Refused("invalid", "Enter the username they sign in with.")
        who = Person.objects.filter(username=username, is_active=True).first()
        # A name that nobody has takes the same steps, so how long this takes says nothing either.
        whom = who.pk if who else uuid4()
        if Membership.objects.filter(space_id=space_id, person_id=whom).exists():
            raise Refused("conflict", "That person is already in this space.")
        waiting = SpaceInvitation.objects.filter(space_id=space_id)
        waiting.filter(expires_at__lte=clock.now()).delete()
        if waiting.exclude(username=username).count() >= MOST_WAITING:
            raise Refused("conflict", "Many invitations are waiting already. Cancel one first.")
        limits.count_invitation(actor)
        made, _ = SpaceInvitation.objects.update_or_create(
            space_id=space_id, username=username, defaults={"person": who, "invited_by_id": actor, "expires_at": clock.now() + OPEN_FOR}
        )
        _tell(whom)
        return sent_wire(made)


def sent_wire(x: SpaceInvitation) -> Wire:
    """For those who may invite. It says what was typed, and nothing about whether anyone has that name."""
    return {"id": str(x.pk), "username": x.username, "expiresAt": clock.to_ms(x.expires_at)}


def space_of(actor: UUID, invitation_id: UUID) -> UUID:
    mine = SpaceInvitation.objects.filter(pk=invitation_id, space__deleted_at=None, space__membership__person_id=actor)
    if not (found := mine.values_list("space_id", flat=True).first()):
        raise Refused("not-found", NO_INVITATION)
    return found


def cancel(actor: UUID, invitation_id: UUID) -> None:
    space_id = space_of(actor, invitation_id)
    with changing(actor, spaces=[space_id]) as work:
        work.member(space_id, "admin")
        if not (x := SpaceInvitation.objects.filter(pk=invitation_id).first()):
            raise Refused("not-found", NO_INVITATION)
        x.delete()
        if x.person_id:
            _tell(x.person_id)


def withdraw(spaces: Iterable[UUID], person_id: UUID) -> list[UUID]:
    """Someone who may not invite any more has no invitations out either. Otherwise they could come back in through one.

    Call it with the spaces locked. The people it gives back have to hear of it. Lock them together with everyone else
    in the same write, or two writes that each hold the other's person wait forever.
    """
    sent = SpaceInvitation.objects.filter(space_id__in=list(spaces), invited_by_id=person_id)
    asked = [p for p in sent.values_list("person_id", flat=True) if p]
    sent.delete()
    return asked


def received(actor: UUID) -> list[Wire]:
    mine = SpaceInvitation.objects.filter(person_id=actor, expires_at__gt=clock.now(), space__deleted_at=None)
    return [
        {
            "id": str(x.pk),
            "spaceId": str(x.space_id),
            "space": x.space.name,
            "kind": x.space.kind,
            "from": x.invited_by.name,
            "expiresAt": clock.to_ms(x.expires_at),
        }
        for x in mine.select_related("space", "invited_by").order_by("created_at", "pk")
    ]


def answer(actor: UUID, invitation_id: UUID, accept: bool) -> Wire:
    """Come in, or say no. The only write in a space by someone who is not in it yet, so it takes its locks itself."""

    def find() -> SpaceInvitation:
        open_now = SpaceInvitation.objects.filter(pk=invitation_id, person_id=actor, expires_at__gt=clock.now(), space__deleted_at=None)
        if not (found := open_now.first()):
            raise Refused("not-found", NO_INVITATION)
        return found

    with transaction.atomic():
        space_id = find().space_id
        Space.objects.select_for_update().get(pk=space_id)
        if not Person.objects.select_for_update(no_key=True).filter(pk=actor, is_active=True).exists():
            raise Refused("signed-out", "Sign in again.")
        # Once more, now that nobody can cancel it or delete the space.
        find().delete()
        if accept:
            _, new = Membership.objects.get_or_create(space_id=space_id, person_id=actor, defaults={"role": Role.MEMBER})
            if new:
                reminders.settle(space_id)
                _note(Event.CAME_IN, actor, actor)
        Space.objects.filter(pk=space_id).update(rev=F("rev") + 1)
        _tell(actor)
        return {"space": str(space_id) if accept else None}


# Members


def set_role(actor: UUID, space_id: UUID, person_id: UUID, role: str) -> None:
    with changing(actor, spaces=[space_id]) as work:
        work.member(space_id, "owner")
        if role not in (Role.ADMIN, Role.MEMBER):
            raise Refused("invalid", "Someone in a space is a member or an admin.")
        found = _member(space_id, person_id)
        if found.role == Role.OWNER:
            raise Refused("invalid", "The owner keeps the owner role.")
        if found.role != role:
            Membership.objects.filter(pk=found.pk).update(role=role)
            if role == Role.MEMBER:
                _tell(*withdraw([space_id], person_id))
            _note(Event.ROLE_CHANGED, person_id, actor)


def hand_over(actor: UUID, space_id: UUID, person_id: UUID) -> None:
    """Make another member the owner. Whoever had it stays as an admin."""
    with changing(actor, spaces=[space_id]) as work:
        work.member(space_id, "owner")
        _shared(work, space_id)
        _pass_on(space_id, person_id, actor)


def _pass_on(space_id: UUID, person_id: UUID, actor: UUID | None) -> None:
    found = _member(space_id, person_id)
    if not found.person.is_active:
        raise Refused("conflict", "This account is turned off, so it cannot own a space.")
    if found.role == Role.OWNER:
        return
    Membership.objects.filter(space_id=space_id, role=Role.OWNER).update(role=Role.ADMIN)
    Membership.objects.filter(pk=found.pk).update(role=Role.OWNER)
    reminders.settle(space_id)
    _note(Event.HANDED_OVER, person_id, actor)


def remove(actor: UUID, space_id: UUID, person_id: UUID) -> None:
    """Leave, or remove someone. What they finished stays in the history, and their coins stay theirs."""
    with changing(actor, spaces=[space_id]) as work:
        work.member(space_id, "member" if actor == person_id else "admin")
        _shared(work, space_id)
        found = _member(space_id, person_id)
        if found.role == Role.OWNER:
            raise Refused("conflict", "The owner cannot leave. Hand the space to someone else first.")
        asked = withdraw([space_id], person_id)
        release([space_id], person_id)
        found.delete()
        _tell(person_id, *asked)
        _note(Event.LEFT if actor == person_id else Event.REMOVED, person_id, actor)


def release(spaces: Iterable[UUID], person_id: UUID) -> None:
    """Their open tasks become nobody's, and their reminders go to someone who is still there. Call it with the spaces locked."""
    for space_id in spaces:
        Task.objects.filter(space_id=space_id, assignee_id=person_id).update(assignee=None, version=F("version") + 1)
        held = Occurrence.objects.filter(space_id=space_id, status=Occurrence.Status.OPEN, override__assigneeId=str(person_id))
        for o in held:
            o.override = {**(o.override or {}), "assigneeId": None}
            o.version += 1
            o.save(update_fields=["override", "version"])
        reminders.settle(space_id, without=person_id)


# From the command line


def _locked(space_id: UUID) -> Space:
    # Turning an account off takes this first too. It passes over deleted spaces, so the lock on the space would not hold it back.
    ServerState.objects.select_for_update().get()
    space = Space.objects.select_for_update().filter(pk=space_id, kind__in=KINDS).first()
    if not space:
        raise Refused("not-found", NO_SPACE)
    return space


def hand_over_from_the_command_line(space_id: UUID, username: str) -> Space:
    """For when the owner is gone for good."""
    with transaction.atomic():
        space = _locked(space_id)
        who = Person.objects.filter(username=username.strip().lower()).first()
        if not who:
            raise Refused("not-found", NOT_HERE)
        _pass_on(space_id, who.pk, None)
        Space.objects.filter(pk=space_id).update(rev=F("rev") + 1)
        return space


def bring_back(space_id: UUID) -> Space:
    with transaction.atomic():
        space = _locked(space_id)
        if space.deleted_at:
            # Accounts may have been turned off or on meanwhile, and a deleted space heard nothing of it.
            for off in Membership.objects.filter(space_id=space_id, person__is_active=False).values_list("person_id", flat=True):
                release([space_id], off)
            reminders.settle(space_id)
            Space.objects.filter(pk=space_id).update(deleted_at=None, rev=F("rev") + 1)
            owner = Membership.objects.get(space_id=space_id, role=Role.OWNER)
            _note(Event.SPACE_BACK, owner.person_id, None)
        return space
