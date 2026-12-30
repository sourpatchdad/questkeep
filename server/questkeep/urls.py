import sys

from django.http import HttpRequest, HttpResponse
from django.urls import path

from .api import api, broken, refuse
from .health import alive, ready


def _front(request: HttpRequest) -> HttpResponse:
    return HttpResponse("The Questkeep server is running. The app itself arrives with accounts.\n", content_type="text/plain")


urlpatterns = [path("", _front), path("healthz", alive), path("readyz", ready), path("api/", api.urls)]


def handler404(request: HttpRequest, exception: Exception) -> HttpResponse:
    return refuse(request, "not-found", "There is nothing at this address.")


def handler500(request: HttpRequest) -> HttpResponse:
    return broken(request, sys.exc_info()[1])
