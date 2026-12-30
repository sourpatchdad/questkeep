"""Every change goes through here, so changes to one space happen one at a time.

The browser version works the same way, and its rules rely on it. Whoever comes
second waits a moment, then sees what the first one did.
"""

import hashlib
import json
from collections.abc import Callable, Iterable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from django.db import transaction
from django.db.models import F

from rules.errors import Refused
from rules.permissions import RANK, Role

from .models import Membership, Person, RepeatRequest, Space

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


def once(actor: UUID, key: str, request: object, work: Callable[[], Any], *, spaces: Iterable[UUID] = ()) -> Any:
    """Do something at most once per key, however often a phone sends it.

    The answer is saved in the same transaction as the work. A second copy that
    arrives early waits for the first. If the first failed, nothing was saved and
    the second does the work. Name the spaces the request is about: someone who
    has left one gets no old answer from it.
    """
    if not 1 <= len(key) <= RepeatRequest.KEY_LENGTH:
        raise Refused("invalid", "That request could not be read.")
    fingerprint = hashlib.sha256(json.dumps(request, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    with transaction.atomic():
        RepeatRequest.objects.bulk_create([RepeatRequest(person_id=actor, key=key, fingerprint=fingerprint)], ignore_conflicts=True)
        row = RepeatRequest.objects.select_for_update().get(person_id=actor, key=key)
        _may_enter(actor, set(spaces))
        if row.fingerprint != fingerprint:
            raise Refused("conflict", "That request was already used for something else.")
        if row.answer is None:
            row.answer = {"value": work()}
            row.save(update_fields=["answer"])
        return row.answer["value"]
