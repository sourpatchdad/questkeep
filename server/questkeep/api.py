"""The API and how it says no. Endpoints arrive with accounts, in the next phase."""

import logging
import traceback
from pathlib import Path

from django.conf import settings
from django.http import HttpRequest, HttpResponse
from ninja import NinjaAPI, Schema
from ninja.errors import HttpError, ValidationError

from rules.errors import STATUS, Refused

log = logging.getLogger("questkeep")

# The generated page and file are for developers, so a running server does not offer them. See `manage.py contract`.
api = NinjaAPI(title="Questkeep", version="1", docs_url=None, openapi_url=None)


def refuse(request: HttpRequest, code: str, message: str) -> HttpResponse:
    return api.create_response(request, {"code": code, "message": message}, status=STATUS[code])


@api.exception_handler(Refused)
def _refused(request: HttpRequest, e: Refused) -> HttpResponse:
    return refuse(request, e.code, e.message)


@api.exception_handler(ValidationError)
def _malformed(request: HttpRequest, e: ValidationError) -> HttpResponse:
    # Name the fields for whoever is debugging the app, never what was in them.
    log.warning("malformed request: %s", ", ".join(".".join(map(str, x["loc"])) + " " + x["type"] for x in e.errors[:5]))
    return refuse(request, "invalid", "This version of Questkeep and its server do not understand each other. Reload and try again.")


@api.exception_handler(HttpError)
def _unreadable(request: HttpRequest, e: HttpError) -> HttpResponse:
    return refuse(request, "invalid", "That request could not be read.")


@api.exception_handler(Exception)
def broken(request: HttpRequest, e: BaseException | None) -> HttpResponse:
    """Something nobody planned for. The log gets the type and where, never the message, which can hold what someone typed."""
    steps = traceback.extract_tb(e.__traceback__) if e else []
    log.error("%s at %s", type(e).__name__, " > ".join(f"{Path(s.filename).name}:{s.lineno}" for s in steps[-6:]))
    return refuse(request, "server-error", "Something went wrong on the server. Nothing was saved. Try again.")


class Version(Schema):
    version: str


@api.get("/version", response=Version)
def version(request: HttpRequest) -> dict[str, str]:
    return {"version": settings.VERSION}
