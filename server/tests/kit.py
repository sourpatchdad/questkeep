"""Made-up people and spaces, and a way to do two things at the same moment."""

import threading
import time
from collections.abc import Callable
from typing import Any
from uuid import UUID, uuid4

from django.db import connection, connections

from household.models import Membership, Person, Space


def person(username: str = "") -> Person:
    username = username or f"p{uuid4().hex[:12]}"
    return Person.objects.create(username=username, name=username.title(), timezone="America/Chicago")


def space(*members: tuple[Person, str], kind: str = "household", personal_for: Person | None = None) -> Space:
    made = Space.objects.create(name="Maple Street", kind=kind, personal_for=personal_for)
    for who, role in members:
        Membership.objects.create(space=made, person=who, role=role)
    return made


def missing() -> UUID:
    return uuid4()


def until_someone_waits() -> None:
    """Hold still until another connection to this database is stuck behind a lock."""
    for _ in range(500):
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_stat_clear_snapshot()")
            cursor.execute("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'")
            if cursor.fetchone()[0]:
                return
        time.sleep(0.01)
    raise AssertionError("nobody waited")


def together(*jobs: Callable[[], Any], wait: float = 20) -> list[Any]:
    """Run each job on its own connection, all released at once. An exception comes back as the result."""
    gate, results = threading.Barrier(len(jobs)), [None] * len(jobs)

    def run(i: int) -> None:
        try:
            gate.wait()
            results[i] = jobs[i]()
        except Exception as e:
            results[i] = e
        finally:
            connections.close_all()

    threads = [threading.Thread(target=run, args=(i,), daemon=True) for i in range(len(jobs))]
    for t in threads:
        t.start()
    for t in threads:
        t.join(wait)
    assert not any(t.is_alive() for t in threads), "a write never finished"
    return results
