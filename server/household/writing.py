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


@contextmanager
def changing(actor: UUID, *, spaces: Iterable[UUID] = (), people: Iterable[UUID] = ()) -> Iterator[Work]:
    """One all-or-nothing write. Name every space it touches, and every person whose coins or character change.

    Locks are always taken in the same order, spaces then people and lowest id
    first, so two writes can wait for each other but never deadlock. A space the
    actor is not in answers exactly like one that does not exist.

    `no_key` matters: adding any row that points at a person holds a light lock
    on them. A full lock would wait for that, and two requests from one person
    could then each wait for the other.
    """
    with transaction.atomic():
        wanted, whose = set(spaces), set(people)
        locked = {s.pk: s for s in Space.objects.select_for_update(no_key=True).filter(pk__in=wanted, deleted_at=None).order_by("pk")}
        mine = set(Membership.objects.filter(person_id=actor, space_id__in=wanted).values_list("space_id", flat=True))
        if locked.keys() != wanted or mine != wanted:
            raise Refused("not-found", NO_SPACE)
        persons = {p.pk: p for p in Person.objects.select_for_update(no_key=True).filter(pk__in=whose, is_active=True).order_by("pk")}
        if persons.keys() != whose:
            raise Refused("not-found", "That person no longer exists.")
        yield Work(actor, locked, persons)
        # Raised while still locked, so nobody can see the new number beside old data.
        Space.objects.filter(pk__in=wanted).update(rev=F("rev") + 1)
        Person.objects.filter(pk__in=whose).update(rev=F("rev") + 1)


def once(actor: UUID, key: str, request: object, work: Callable[[], Any]) -> Any:
    """Do something at most once per key, however often a phone sends it.

    The answer is saved in the same transaction as the work. A second copy that
    arrives early waits for the first. If the first failed, nothing was saved and
    the second does the work.
    """
    fingerprint = hashlib.sha256(json.dumps(request, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    with transaction.atomic():
        RepeatRequest.objects.bulk_create([RepeatRequest(person_id=actor, key=key, fingerprint=fingerprint)], ignore_conflicts=True)
        row = RepeatRequest.objects.select_for_update().get(person_id=actor, key=key)
        if row.fingerprint != fingerprint:
            raise Refused("conflict", "That request was already used for something else.")
        if row.answer is None:
            row.answer = {"value": work()}
            row.save(update_fields=["answer"])
        return row.answer["value"]
