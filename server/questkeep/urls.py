import sys

from django.conf import settings
from django.contrib.sessions.exceptions import SessionInterrupted
from django.http import HttpRequest, HttpResponse
from django.urls import path

from .api import api, broken, refuse
from .health import alive, ready


def _front(request: HttpRequest) -> HttpResponse:
    """The app. Links to join and recover open it too, with their token after `#`, where only the app can see it."""
    page = settings.APP_DIR / "index.html"
    if not page.is_file():
        return HttpResponse("The Questkeep server is running. The app is not built.\n", content_type="text/plain")
    return HttpResponse(page.read_bytes(), content_type="text/html; charset=utf-8")


urlpatterns = [
    path("", _front),
    path("join", _front),
    path("recover", _front),
    path("healthz", alive),
    path("readyz", ready),
    path("api/", api.urls),
]


def forged(request: HttpRequest, reason: str = "") -> HttpResponse:
    return refuse(request, "forbidden", "This page is out of date. Reload it and try again. Nothing was saved.")


def handler400(request: HttpRequest, exception: Exception) -> HttpResponse:
    if isinstance(exception, SessionInterrupted):
        return refuse(request, "signed-out", "Sign in again.")
    return refuse(request, "invalid", "That request could not be read.")


def handler404(request: HttpRequest, exception: Exception) -> HttpResponse:
    return refuse(request, "not-found", "There is nothing at this address.")


def handler500(request: HttpRequest) -> HttpResponse:
    return broken(request, sys.exc_info()[1])
