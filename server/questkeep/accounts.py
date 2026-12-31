"""Accounts over HTTP. The rules are in household/accounts.py."""

from datetime import datetime
from typing import Annotated, Any
from uuid import UUID
from zoneinfo import ZoneInfo

from django.http import HttpRequest
from django.middleware.csrf import get_token
from ninja import Router
from pydantic import Field

from household import accounts, clock
from household.models import Person, ServerState
from rules.shapes import SettingsChange, Shape, Text

router = Router()
# Far more than anyone types, so only nonsense is refused here.
Typed = Annotated[Text, Field(max_length=1000)]


def _ms(at: datetime) -> int:
    """The app counts moments in milliseconds."""
    return int(at.timestamp() * 1000)


class Done(Shape):
    ok: bool = True


class Me(Shape):
    id: str
    username: str
    name: str
    timezone: str
    settings: dict[str, Any]
    admin: bool


class SessionAnswer(Shape):
    me: Me | None
    csrf: str
    epoch: str = Field(description="Which data this is. Every change sends it back, and a restore makes a new one.")
    now: int = Field(description="The server's time. Every change says when it was first sent, by this clock.")


class SignInForm(Shape):
    username: Typed
    password: Typed
    device: Typed


class JoinForm(Shape):
    token: Typed
    username: Typed
    name: Typed
    password: Typed
    timezone: Typed
    device: Typed


class RecoverForm(Shape):
    token: Typed
    password: Typed
    device: Typed


class PasswordForm(Shape):
    current: Typed
    new: Typed


class MeChange(Shape):
    name: Typed = ""
    timezone: Typed = ""
    settings: SettingsChange = SettingsChange()


class Device(Shape):
    id: str
    device: str
    created_at: int
    last_seen_at: int
    here: bool


class Devices(Shape):
    devices: list[Device]
    recovered_at: list[int]


class PersonRow(Shape):
    id: str
    username: str
    name: str
    active: bool
    admin: bool
    last_sign_in: str | None


class PersonChange(Shape):
    active: bool = True
    admin: bool = False


class OneTimeLink(Shape):
    link: str
    expires_at: int


def me_wire(p: Person) -> Me:
    return Me(id=str(p.pk), username=p.username, name=p.name, timezone=p.timezone, settings=p.settings, admin=p.is_admin)


def _session(request: HttpRequest, person: Person | None) -> SessionAnswer:
    epoch = str(ServerState.objects.get().epoch)
    return SessionAnswer(me=me_wire(person) if person else None, csrf=get_token(request), epoch=epoch, now=clock.to_ms(clock.now()))


def _given(form: Shape, field: str) -> Any:
    """What was sent, or None when it was left out."""
    return getattr(form, field) if field in form.model_fields_set else None


@router.get("/session", auth=None, response=SessionAnswer, by_alias=True)
def session(request: HttpRequest) -> SessionAnswer:
    here = accounts.current(request)
    return _session(request, here.person if here else None)


@router.post("/session", auth=None, response=SessionAnswer, by_alias=True)
def sign_in(request: HttpRequest, form: SignInForm) -> SessionAnswer:
    return _session(request, accounts.sign_in(request, form.username, form.password, form.device))


@router.delete("/session", auth=None, response=Done)
def sign_out(request: HttpRequest) -> Done:
    accounts.sign_out(request)
    return Done()


@router.post("/join", auth=None, response=SessionAnswer, by_alias=True)
def join(request: HttpRequest, form: JoinForm) -> SessionAnswer:
    person = accounts.join(request, form.token, form.username, form.name, form.password, form.timezone, form.device)
    return _session(request, person)


@router.post("/recover", auth=None, response=SessionAnswer, by_alias=True)
def recover(request: HttpRequest, form: RecoverForm) -> SessionAnswer:
    return _session(request, accounts.recover(request, form.token, form.password, form.device))


@router.patch("/me", response=Me, by_alias=True)
def change_me(request: HttpRequest, form: MeChange) -> Me:
    return me_wire(accounts.change_me(request.auth.person, _given(form, "name"), _given(form, "timezone"), _given(form, "settings")))


@router.put("/me/password", response=SessionAnswer, by_alias=True)
def change_password(request: HttpRequest, form: PasswordForm) -> SessionAnswer:
    return _session(request, accounts.change_password(request, request.auth, form.current, form.new))


@router.get("/me/sessions", response=Devices, by_alias=True)
def devices(request: HttpRequest) -> Devices:
    here = request.auth
    rows = [
        Device(id=str(d["id"]), device=d["device"], created_at=_ms(d["created_at"]), last_seen_at=_ms(d["last_seen_at"]), here=d["here"])
        for d in accounts.devices(here.person, here)
    ]
    return Devices(devices=rows, recovered_at=[_ms(at) for at in accounts.recoveries(here.person)])


@router.delete("/me/sessions/{sign_in_id}", response=Done)
def end_session(request: HttpRequest, sign_in_id: UUID) -> Done:
    accounts.end_session(request, request.auth, sign_in_id)
    return Done()


@router.get("/admin/people", response=list[PersonRow], by_alias=True)
def people(request: HttpRequest) -> list[PersonRow]:
    """Only the day of the last sign-in. The hour would say when someone was up."""
    me = request.auth.person
    zone = ZoneInfo(me.timezone)
    return [
        PersonRow(
            id=str(p["id"]), username=p["username"], name=p["name"], active=p["active"], admin=p["admin"],
            last_sign_in=p["last_sign_in"].astimezone(zone).date().isoformat() if p["last_sign_in"] else None,
        )
        for p in accounts.people(me)
    ]  # fmt: skip


@router.post("/admin/invitations", response=OneTimeLink, by_alias=True)
def invite(request: HttpRequest) -> OneTimeLink:
    link, expires = accounts.invite(request.auth.person_id)
    return OneTimeLink(link=link, expires_at=_ms(expires))


@router.post("/admin/people/{person_id}/recovery", response=OneTimeLink, by_alias=True)
def recovery_link(request: HttpRequest, person_id: UUID) -> OneTimeLink:
    link, expires = accounts.recovery_link(request.auth.person_id, person_id)
    return OneTimeLink(link=link, expires_at=_ms(expires))


@router.patch("/admin/people/{person_id}", response=Done)
def change_person(request: HttpRequest, person_id: UUID, form: PersonChange) -> Done:
    accounts.change_person(request.auth.person_id, person_id, _given(form, "active"), _given(form, "admin"))
    return Done()
