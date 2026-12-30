"""Made-up people and spaces, and a way to do two things at the same moment."""

import json
import threading
import time
from collections.abc import Callable
from typing import Any
from uuid import UUID, uuid4

from django.db import connection, connections
from django.test import Client

from household import clock
from household.models import Membership, Person, ServerState, SignIn, Space
from household.writing import Asked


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


def asked(key: str | None = None) -> Asked:
    """How a request made just now, by an app that has the current data, names itself."""
    return Asked(str(uuid4()) if key is None else key, ServerState.objects.get_or_create(pk=1)[0].epoch, clock.to_ms(clock.now()))


def headers(key: str | None = None) -> dict[str, str]:
    a = asked(key)
    return {"Idempotency-Key": a.key, "Questkeep-Epoch": str(a.epoch), "Questkeep-First-Sent": str(a.first_sent)}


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


def device(who: Person | None = None, label: str = "Phone", csrf: bool = False) -> Client:
    """A browser, already signed in if someone is named. Quicker than typing a password, which is slow on purpose."""
    browser = Client(enforce_csrf_checks=csrf, headers={"accept": "application/json"})
    if who:
        browser.force_login(who)
        SignIn.objects.create(session_id=browser.session.session_key, person=who, device=label)
    return browser


def send(browser: Client, method: str, path: str, body: object = None, **headers: str) -> tuple[int, Any]:
    answer = browser.generic(
        method, f"/api{path}", "" if body is None else json.dumps(body), content_type="application/json", headers=headers
    )
    return answer.status_code, answer.json()
