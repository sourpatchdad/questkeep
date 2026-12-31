"""Every change goes through here, so changes to one space happen one at a time.

The browser version works the same way, and its rules rely on it. Whoever comes
second waits a moment, then sees what the first one did.
"""

import hashlib
import json
from collections.abc import Callable, Iterable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import timedelta
from typing import Any
from uuid import UUID

from django.db import transaction
from django.db.models import F

from rules.errors import Refused
from rules.permissions import RANK, Role

from . import clock
from .models import Membership, Person, RepeatRequest, ServerState, Space

# Answers are kept for longer than this, so none is gone while its request is still accepted.
ACCEPT_FOR = timedelta(hours=24)
# A phone works out the server's time from its last answer, so it can be a little ahead.
AHEAD = timedelta(minutes=5)
# In place of a fingerprint, for a request that must never be saved.
STOPPED = "stopped"
NO_SPACE = "That space no longer exists."


@dataclass(frozen=True)
class Work:
    """What one write has locked. Asking for anything else is a mistake in the code, so it fails."""

    actor: UUID
    spaces: dict[UUID, Space]
    people: dict[UUID, Person]

    def member(self, space_id: UUID, at_least: Role = "member") -> Membership:
        """The access check for a write. It reads after the lock, so someone removed a moment ago is already out."""
        self.spaces[space_id]
        found = Membership.objects.filter(space_id=space_id, person_id=self.actor).first()
        if not found:
            raise Refused("not-found", NO_SPACE)
        if RANK[found.role] < RANK[at_least]:
            raise Refused("forbidden", f"Only {'the owner' if at_least == 'owner' else 'an owner or admin'} can do that.")
        return found


def _may_enter(actor: UUID, spaces: set[UUID]) -> None:
    """The first question of every write. A space the actor is not in answers exactly like one that does not exist."""
    if not Person.objects.filter(pk=actor, is_active=True).exists():
        raise Refused("signed-out", "Sign in again.")
    if Membership.objects.filter(person_id=actor, space_id__in=spaces, space__deleted_at=None).count() != len(spaces):
        raise Refused("not-found", NO_SPACE)


@contextmanager
def changing(actor: UUID, *, spaces: Iterable[UUID] = (), people: Iterable[UUID] = ()) -> Iterator[Work]:
    """One all-or-nothing write. Name every space it touches, and every person whose coins or character change.

    Locks are always taken in the same order, spaces then people and lowest id
    first, so two writes can wait for each other but never deadlock. Each person
    must be the actor or belong to one of the spaces. Taking a reward back from
    someone who has left is the one exception the design allows. It gets its own
    function beside the ledger, and must not become an option here.

    `no_key` on people matters. Saving a row that points at a person takes a
    light lock on them, and a full lock here would block it. Two writes that each
    mention the other's person could then wait forever.
    """
    with transaction.atomic():
        wanted, whose = set(spaces), set(people)
        locked = {s.pk: s for s in Space.objects.select_for_update().filter(pk__in=wanted).order_by("pk")}
        _may_enter(actor, wanted)
        reachable = {actor, *Membership.objects.filter(space_id__in=wanted, person_id__in=whose).values_list("person_id", flat=True)}
        rows = Person.objects.select_for_update(no_key=True).filter(pk__in=whose & reachable, is_active=True).order_by("pk")
        persons = {p.pk: p for p in rows}
        if persons.keys() != whose:
            raise Refused("not-found", "That person is not in this space.")
        yield Work(actor, locked, persons)
        # Raised while still locked, so nobody can see the new number beside old data.
        Space.objects.filter(pk__in=wanted).update(rev=F("rev") + 1)
        Person.objects.filter(pk__in=whose).update(rev=F("rev") + 1)


@dataclass(frozen=True)
class Asked:
    """How a request says which one it is. The app picks these when a person presses, and sends the same ones again."""

    key: str
    epoch: UUID
    first_sent: int


def _still_welcome(asked: Asked) -> None:
    """A request from before a restore, or older than the answers kept here, could do again what was already done."""
    if ServerState.objects.get().epoch != asked.epoch:
        raise Refused("restored", "This server was restored from a backup. Look at what is here now before you make this change again.")
    age = clock.now() - clock.from_ms(asked.first_sent)
    if age > ACCEPT_FOR:
        raise Refused("too-old", "This change waited too long to be sent. Look at what is here now before you make it again.")
    if age < -AHEAD:
        raise Refused("invalid", "That request could not be read.")


def once(actor: UUID, asked: Asked, request: object, work: Callable[[], Any], *, space: Callable[[], UUID] | None = None) -> Any:
    """Do something at most once per key, however often a phone sends it.

    The answer is saved in the same transaction as the work. A second copy that
    arrives early waits for the first. If the first failed, nothing was saved and
    the second does the work. `space` finds the space the request is about: someone
    who has left it gets no old answer from it. It is looked up once and kept, so a
    repeat still gets its answer after the date it was about is gone.
    """
    key = asked.key
    if not 1 <= len(key) <= RepeatRequest.KEY_LENGTH:
        raise Refused("invalid", "That request could not be read.")
    fingerprint = hashlib.sha256(json.dumps(request, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    with transaction.atomic():
        RepeatRequest.objects.bulk_create([RepeatRequest(person_id=actor, key=key, fingerprint=fingerprint)], ignore_conflicts=True)
        row = RepeatRequest.objects.select_for_update().get(person_id=actor, key=key)
        # First, because after a restore what it was about may be gone, and "restored" is the answer that explains it.
        _still_welcome(asked)
        if row.answer is None and space:
            row.space_id = space()
        _may_enter(actor, {row.space_id} if row.space_id else set())
        if row.fingerprint == STOPPED:
            raise Refused("conflict", "That request was stopped, so nothing was saved.")
        if row.fingerprint != fingerprint:
            raise Refused("conflict", "That request was already used for something else.")
        if row.answer is None:
            row.answer = {"value": work()}
            row.save(update_fields=["answer", "space"])
        return row.answer["value"]


def stop(actor: UUID, asked: Asked) -> tuple[bool, Any]:
    """Settle a request that never got its answer: whether it was saved, and what it answered. If it was not, it never will be.

    A copy can still be on its way when someone gives up on it and does the thing again. This is what
    keeps both from being saved. A copy being saved right now holds the row, so this waits for it.
    """
    with transaction.atomic():
        RepeatRequest.objects.bulk_create([RepeatRequest(person_id=actor, key=asked.key, fingerprint=STOPPED)], ignore_conflicts=True)
        row = RepeatRequest.objects.select_for_update().get(person_id=actor, key=asked.key)
        _still_welcome(asked)
        _may_enter(actor, {row.space_id} if row.space_id else set())
        return (True, row.answer["value"]) if row.answer else (False, None)
