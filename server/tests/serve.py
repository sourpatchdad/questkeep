"""The real server for the browser tests, with a few controls only a test should have.

    uv run python -m tests.serve

It makes its own throwaway database, always empty at the start unless QUESTKEEP_TEST_KEEP is set.
Each page says what time it is, so a test can move its own clock without touching anyone else's.
Under /test/ are a way in without a password, a pretend restore, and a way to be cut off in the middle of a save.
"""

import json
import os
import time
from collections.abc import Callable
from contextvars import ContextVar
from datetime import datetime
from uuid import uuid4

from django.http import HttpRequest, HttpResponse, JsonResponse

NOW: ContextVar[datetime | None] = ContextVar("now", default=None)
Handler = Callable[[HttpRequest], HttpResponse]
# How the next write ends: "inside" stops before it is saved, "after" once it is. Then the test ends the process.
hold: list[str] = []
held: list[str] = []


def _start(form: dict[str, object]) -> HttpResponse:
    """A new person, signed in."""
    from django.contrib.auth.hashers import make_password

    from household.models import Membership, Person, Space
    from rules.contracts import RULES
    from tests.kit import device

    name = str(form.get("name", "Robin"))
    who = Person.objects.create(
        username=form.get("username") or f"p{uuid4().hex[:12]}", name=name, timezone="America/Chicago", settings=RULES["settings"],
        is_admin=bool(form.get("admin")), password=make_password(str(form["password"])) if "password" in form else "!",
    )  # fmt: skip
    home = Space.objects.create(name="Personal", kind=Space.Kind.PERSONAL, personal_for=who)
    Membership.objects.create(space=home, person=who, role=Membership.Role.OWNER)
    answer = JsonResponse({"id": str(who.pk), "username": who.username})
    for name, cookie in device(who, label="Test browser").cookies.items():
        answer.set_cookie(name, cookie.value, httponly=True, samesite="Lax")
    return answer


def _restore() -> HttpResponse:
    """What a restored backup from before anything was made looks like to a device: other data, and nobody signed in."""
    from django.contrib.sessions.models import Session

    from household.models import Occurrence, RepeatRequest, ServerState, Task

    Occurrence.objects.all().delete()
    Task.objects.all().delete()
    RepeatRequest.objects.all().delete()
    Session.objects.all().delete()
    ServerState.objects.update(epoch=uuid4())
    return JsonResponse({})


def controls(get_response: Handler) -> Handler:
    from django.db import transaction

    def answer(request: HttpRequest) -> HttpResponse:
        from household import clock

        said = request.headers.get("X-Test-Now")
        token = NOW.set(clock.from_ms(int(said)) if said else None)
        try:
            if request.path == "/test/start":
                return _start(json.loads(request.body or b"{}"))
            if request.path == "/test/restore":
                return _restore()
            if request.path == "/test/hold":
                hold[:] = [request.GET["how"]]
                return JsonResponse({})
            if request.path == "/test/held":
                return HttpResponse("yes" if held else "no")
            if request.path == "/test/die":
                os._exit(1)
            if hold and request.method != "GET":
                how = hold.pop()
                held.append(how)
                with transaction.atomic():
                    found = get_response(request)
                    if how == "inside":
                        time.sleep(60)
                time.sleep(60)  # Only the end of the process comes out of this.
                return found
            return get_response(request)
        finally:
            NOW.reset(token)

    return answer


def main() -> None:
    os.environ["DJANGO_SETTINGS_MODULE"] = "tests.serving"
    import django
    import psycopg
    from django.conf import settings

    django.setup()
    from django.core.management import call_command
    from django.core.servers.basehttp import get_internal_wsgi_application, run

    from household import clock
    from tests.serve import NOW as shared  # This file runs as `__main__`, and the middleware is another copy of it.

    real = clock.now
    clock.now = lambda: shared.get() or real()

    at = settings.DATABASES["default"]
    if not at["NAME"].startswith("questkeep_browser"):
        raise SystemExit("This empties its database, so the name has to start with questkeep_browser.")
    with psycopg.connect(
        host=at["HOST"], port=at["PORT"], user=at["USER"], password=at["PASSWORD"], dbname="postgres", autocommit=True
    ) as db:
        if not os.environ.get("QUESTKEEP_TEST_KEEP"):
            db.execute(f'DROP DATABASE IF EXISTS "{at["NAME"]}" WITH (FORCE)')
            db.execute(f'CREATE DATABASE "{at["NAME"]}"')
    call_command("migrate", verbosity=0)
    # As the `migrate` service does. Without it there is no data for a device to name.
    from household.models import ServerState

    ServerState.objects.get_or_create(pk=1)
    print("ready", flush=True)
    run("127.0.0.1", int(os.environ.get("QUESTKEEP_TEST_PORT", "5183")), get_internal_wsgi_application(), ipv6=False, threading=True)


if __name__ == "__main__":
    main()
