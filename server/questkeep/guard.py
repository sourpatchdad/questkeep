"""What every request passes on its way in and out."""

from collections.abc import Callable
from typing import Any

from django.conf import settings
from django.http import HttpRequest, HttpResponse
from django.middleware.csrf import CsrfViewMiddleware


class CheckEveryWrite(CsrfViewMiddleware):
    """Django lets a view opt out of the forgery check, and django-ninja does that for all of its views. Here none can."""

    def process_view(self, request: HttpRequest, callback: Any, args: Any, kwargs: Any) -> HttpResponse | None:
        return super().process_view(request, None, args, kwargs)


def keep_nothing(get_response: Callable[[HttpRequest], HttpResponse]) -> Callable[[HttpRequest], HttpResponse]:
    """No browser or proxy may keep an answer. The next person at the same computer could open it."""

    def answer(request: HttpRequest) -> HttpResponse:
        response = get_response(request)
        response["Cache-Control"] = "no-store"
        # A proxy's own page can look like an answer. The app believes only what carries this.
        response["Questkeep-Version"] = settings.VERSION
        return response

    return answer


def right_version(get_response: Callable[[HttpRequest], HttpResponse]) -> Callable[[HttpRequest], HttpResponse]:
    """A page left open during an upgrade is told to reload before anything it says is read the wrong way."""

    def answer(request: HttpRequest) -> HttpResponse:
        said = request.headers.get("Questkeep-App", "")
        if said.isascii() and said.isdigit() and int(said[:9]) < settings.OLDEST_APP:
            from .api import refuse

            return refuse(request, "update-needed", "Questkeep was updated. Reload this page to go on.")
        return get_response(request)

    return answer
