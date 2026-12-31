"""The API and how it says no."""

import logging
import traceback
from pathlib import Path

from django.conf import settings
from django.core.exceptions import RequestDataTooBig
from django.http import Http404, HttpRequest, HttpResponse
from ninja import NinjaAPI, Schema
from ninja.errors import HttpError, ValidationError

from household import accounts
from rules.errors import STATUS, Refused

log = logging.getLogger("questkeep")

# Every endpoint needs someone signed in unless it says `auth=None`. `request.auth` is their SignIn.
# The generated page and file are for developers, so a running server does not offer them. See `manage.py contract`.
api = NinjaAPI(title="Questkeep", version="1", docs_url=None, openapi_url=None, auth=accounts.current)
api.add_router("", "questkeep.accounts.router")
api.add_router("", "questkeep.tasks.router")
api.add_router("", "questkeep.keep.router")

# What the framework itself refuses, in our words.
HTTP = {
    401: ("signed-out", "Sign in again."),
    403: ("forbidden", "You cannot do that."),
    404: ("not-found", "There is nothing at this address."),
    429: ("slow-down", "Too many tries. Wait a moment."),
}


def refuse(request: HttpRequest, code: str, message: str, **details: object) -> HttpResponse:
    return api.create_response(request, {"code": code, "message": message, **details}, status=STATUS[code])


@api.exception_handler(Refused)
def _refused(request: HttpRequest, e: Refused) -> HttpResponse:
    return refuse(request, e.code, e.message, **e.details)


@api.exception_handler(ValidationError)
def _malformed(request: HttpRequest, e: ValidationError) -> HttpResponse:
    # Enough to debug the app with. An unknown field's name came from the sender, so it is left out like any other content.
    where = [(x["loc"][:-1] if x["type"] == "extra_forbidden" else x["loc"], x["type"]) for x in e.errors[:5]]
    log.warning("malformed request: %s", ", ".join(f"{'.'.join(map(str, loc))} {kind}" for loc, kind in where))
    return refuse(request, "invalid", "This version of Questkeep and its server do not understand each other. Reload and try again.")


@api.exception_handler(HttpError)
def _unreadable(request: HttpRequest, e: HttpError) -> HttpResponse:
    code, message = HTTP.get(e.status_code, ("invalid", "That request could not be read."))
    return refuse(request, code, message)


@api.exception_handler(RequestDataTooBig)
def _too_big(request: HttpRequest, e: RequestDataTooBig) -> HttpResponse:
    return refuse(request, "invalid", "That is too much to save at once.")


@api.exception_handler(Http404)
def _missing(request: HttpRequest, e: Http404) -> HttpResponse:
    return refuse(request, "not-found", "There is nothing at this address.")


@api.exception_handler(Exception)
def broken(request: HttpRequest, e: BaseException | None) -> HttpResponse:
    """Something nobody planned for, possibly after saving. The log gets the type and place. The message can hold what someone typed."""
    steps = traceback.extract_tb(e.__traceback__) if e else []
    log.error("%s at %s", type(e).__name__, " > ".join(f"{Path(s.filename).name}:{s.lineno}" for s in steps[-6:]))
    return refuse(request, "server-error", "Something went wrong on the server. Check whether your change is there before you try again.")


class Version(Schema):
    version: str


@api.get("/version", auth=None, response=Version)
def version(request: HttpRequest) -> dict[str, str]:
    return {"version": settings.VERSION}
