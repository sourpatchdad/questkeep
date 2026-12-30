"""Whether the process is up, and whether it can do its job."""

from django.db import DatabaseError, connection
from django.db.migrations.executor import MigrationExecutor
from django.http import HttpRequest, HttpResponse


def schema_is_current() -> bool:
    """False while the database lacks a change this version needs."""
    executor = MigrationExecutor(connection)
    return not executor.migration_plan(executor.loader.graph.leaf_nodes())


def alive(request: HttpRequest) -> HttpResponse:
    return HttpResponse("ok\n", content_type="text/plain")


def ready(request: HttpRequest) -> HttpResponse:
    try:
        why = "" if schema_is_current() else "The database is waiting for an upgrade."
    except DatabaseError:
        why = "The database does not answer."
    return HttpResponse(f"{why or 'ready'}\n", content_type="text/plain", status=503 if why else 200)
