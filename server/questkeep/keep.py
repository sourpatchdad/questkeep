"""What a screen reads, lists, characters, and the shop over HTTP. The rules are in household/{reading,lists,belongings}.py."""

import logging
import threading
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Annotated, Any
from uuid import UUID

from django.http import HttpRequest
from ninja import Query, Router
from pydantic import Field, ValidationError

from household import accounts, belongings, export, lists, moving, reading, sharing
from household.writing import Asked, stop
from rules.errors import Refused
from rules.shapes import Shape, Text

from .accounts import Done, Me, MeChange, given, me_wire
from .tasks import Amount, DateAnswer, Epoch, Key, Sent, TaskAnswer, me_of, write

log = logging.getLogger("questkeep")
router = Router()
Cursor = Annotated[str | None, Query(max_length=100)]
Words = Annotated[str, Query(max_length=200)]
# Far more than anyone types, so only nonsense is refused here.
Typed = Annotated[Text, Field(max_length=1000)]
Outfit = Annotated[dict[Typed, Typed | None], Field(max_length=20)]


class Changes(Shape):
    epoch: str
    now: int
    today: str = Field(description="The date where this person is.")
    me: int = Field(description="Goes up with every change to this person's own data.")
    spaces: dict[str, int] = Field(description="Goes up with every change in the space.")
    due: list[str] = Field(description="Reminders that wait on this person.")


class SpaceAnswer(Shape):
    id: str
    name: str
    kind: str
    plain: bool
    created_at: int


class SpaceRow(SpaceAnswer):
    role: str
    due_today: int


class ListAnswer(Shape):
    id: str
    workspace_id: str
    name: str
    color: str
    icon: str
    position: int


class Member(Shape):
    user_id: str
    name: str
    role: str
    active: bool = Field(default=True, description="False while their account is turned off.")
    share_character: bool
    share_progress: bool


class Invited(Shape):
    """Someone who was asked in. It never says whether an account has that name."""

    id: str
    username: str
    expires_at: int


class Invitation(Shape):
    """An invitation for the person who is signed in."""

    id: str
    space_id: str
    space: str
    kind: str
    from_: str = Field(alias="from")
    expires_at: int


class SpaceView(Shape):
    space: SpaceAnswer
    me: Member
    zone: str
    members: list[Member]
    invited: list[Invited] = Field(description="Invitations that wait for an answer. Empty for someone who may not invite.")
    lists: list[ListAnswer]
    tasks: list[TaskAnswer]
    occurrences: list[DateAnswer] = Field(description="Open dates, and those settled in the last 30 days. Older ones are in the history.")


class LookAnswer(Shape):
    id: str
    name: str
    items: dict[str, str]


class CharacterAnswer(Shape):
    name: str
    pronouns: str
    appearance: dict[str, str]
    created_at: int
    looks: list[LookAnswer]


class Owned(Shape):
    item_id: str
    acquired_at: int
    nickname: str | None
    # An answer saved before this existed is still given to a repeat, so it needs a default.
    coat: str | None = Field(default=None, description="What a companion wears now, for one that comes in several coats.")


class Belongings(Shape):
    wallet: Amount
    inventory: list[Owned]
    equipped: dict[str, str]
    placed: list[str]


class Worn(Shape):
    removed: list[str] = Field(description="What had to come off.")
    belongings: Belongings


class DueReminder(Shape):
    id: str
    task_id: str
    workspace_id: str
    due_at: int
    fire_at: int
    title: str
    workspace_name: str
    due_date: str | None
    due_time: str | None


class State(Shape):
    changes: Changes
    me: Me
    character: CharacterAnswer | None
    belongings: Belongings
    spaces: list[SpaceRow]
    space: SpaceView
    reminders: list[DueReminder]
    invitations: list[Invitation]


class History(Shape):
    tasks: list[TaskAnswer]
    occurrences: list[DateAnswer]
    before: str | None = Field(description="Send this to get the next page. Null when there is none.")


class SpaceForm(Shape):
    name: Typed
    kind: Typed
    plain: bool


class InviteForm(Shape):
    username: Typed


class AnswerForm(Shape):
    accept: bool


class CameIn(Shape):
    space: str | None = Field(description="Where they are a member now. Null after saying no.")


class RoleForm(Shape):
    role: Typed


class OwnerForm(Shape):
    person: Annotated[UUID, Field(strict=False)]


class ListForm(Shape):
    name: Typed
    color: Typed
    icon: Typed


class SpaceChange(Shape):
    name: Typed | None = None
    plain: bool | None = None


class CharacterForm(Shape):
    name: Typed
    pronouns: Typed
    appearance: Annotated[dict[Typed, Typed], Field(max_length=40)]


class LookForm(Shape):
    name: Typed
    items: Outfit


class Purchase(Shape):
    item_id: Typed
    use: bool


class OutfitForm(Shape):
    items: Outfit


class WearForm(Shape):
    item_id: Typed | None = Field(description="Null takes off what is there.")


class PlaceForm(Shape):
    placed: bool


class PetForm(Shape):
    name: Typed


class CoatForm(Shape):
    coat: Typed


# Reading


@router.get("/changes", response=Changes, by_alias=True)
def changes(request: HttpRequest) -> Any:
    return reading.changes(me_of(request))


@router.get("/state", response=State, by_alias=True, exclude_unset=True)
def state(request: HttpRequest, space: UUID | None = None) -> Any:
    found = reading.state(me_of(request), space)
    return {**found, "me": me_wire(found["me"])}


@router.get("/spaces/{space_id}/history", response=History, by_alias=True, exclude_unset=True)
def history(request: HttpRequest, space_id: UUID, before: Cursor = None, query: Words = "", list: UUID | None = None) -> Any:
    return reading.history(me_of(request), space_id, before, query, list)


# A request that never got its answer


class Outcome(Shape):
    saved: bool = Field(description="When false, it never will be.")
    answer: Any = Field(description="What the request answered when it was saved.")


@router.post("/requests/stop", response=Outcome, by_alias=True)
def stop_request(request: HttpRequest, key: Key, epoch: Epoch, sent: Sent) -> Any:
    saved, answer = stop(me_of(request), Asked(key, epoch, sent))
    return {"saved": saved, "answer": answer}


# Spaces and lists


@router.patch("/spaces/{space_id}", response=SpaceAnswer, by_alias=True)
def change_space(request: HttpRequest, space_id: UUID, form: SpaceChange, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(request, (key, epoch, sent), lambda: space_id, form, lambda: lists.change_space(me, space_id, form.name, form.plain))


@router.post("/spaces", response=SpaceAnswer, by_alias=True)
def add_space(request: HttpRequest, form: SpaceForm, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(request, (key, epoch, sent), None, form, lambda: sharing.create(me, form.name, form.kind, form.plain))


def _done(work: Callable[[], None]) -> Callable[[], dict[str, bool]]:
    def run() -> dict[str, bool]:
        work()
        return {"ok": True}

    return run


@router.delete("/spaces/{space_id}", response=Done)
def delete_space(request: HttpRequest, space_id: UUID, key: Key, epoch: Epoch, sent: Sent) -> Any:
    # It names no space for `write`, or a repeat of this would hear that the space is gone instead of that it worked.
    me = me_of(request)
    return write(request, (key, epoch, sent), None, None, _done(lambda: sharing.delete(me, space_id)))


@router.post("/spaces/{space_id}/invitations", response=Invited, by_alias=True)
def invite(request: HttpRequest, space_id: UUID, form: InviteForm, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(request, (key, epoch, sent), lambda: space_id, form, lambda: sharing.invite(me, space_id, form.username))


@router.delete("/invitations/{invitation_id}", response=Done)
def cancel_invitation(request: HttpRequest, invitation_id: UUID, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    where = lambda: sharing.space_of(me, invitation_id)  # noqa: E731
    return write(request, (key, epoch, sent), where, None, _done(lambda: sharing.cancel(me, invitation_id)))


@router.put("/invitations/{invitation_id}", response=CameIn, by_alias=True)
def answer_invitation(request: HttpRequest, invitation_id: UUID, form: AnswerForm, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(request, (key, epoch, sent), None, form, lambda: sharing.answer(me, invitation_id, form.accept))


@router.put("/spaces/{space_id}/owner", response=Done)
def hand_over(request: HttpRequest, space_id: UUID, form: OwnerForm, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(request, (key, epoch, sent), lambda: space_id, form, _done(lambda: sharing.hand_over(me, space_id, form.person)))


@router.patch("/spaces/{space_id}/members/{person_id}", response=Done)
def set_role(request: HttpRequest, space_id: UUID, person_id: UUID, form: RoleForm, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(request, (key, epoch, sent), lambda: space_id, form, _done(lambda: sharing.set_role(me, space_id, person_id, form.role)))


@router.delete("/spaces/{space_id}/members/{person_id}", response=Done)
def remove_member(request: HttpRequest, space_id: UUID, person_id: UUID, key: Key, epoch: Epoch, sent: Sent) -> Any:
    # Someone who leaves is out when a repeat of this arrives, so it names no space for `write`.
    me = me_of(request)
    return write(request, (key, epoch, sent), None, None, _done(lambda: sharing.remove(me, space_id, person_id)))


@router.post("/spaces/{space_id}/lists", response=ListAnswer, by_alias=True)
def add_list(request: HttpRequest, space_id: UUID, form: ListForm, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(request, (key, epoch, sent), lambda: space_id, form, lambda: lists.add(me, space_id, form.name, form.color, form.icon))


@router.patch("/lists/{list_id}", response=ListAnswer, by_alias=True)
def change_list(request: HttpRequest, list_id: UUID, form: ListForm, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    where = lambda: lists.space_of_list(me, list_id)  # noqa: E731
    return write(request, (key, epoch, sent), where, form, lambda: lists.change(me, list_id, form.name, form.color, form.icon))


@router.delete("/lists/{list_id}", response=Done)
def remove_list(request: HttpRequest, list_id: UUID, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)

    def work() -> dict[str, bool]:
        lists.remove(me, list_id)
        return {"ok": True}

    return write(request, (key, epoch, sent), lambda: lists.space_of_list(me, list_id), None, work)


# One's own account, character, and belongings


@router.patch("/me", response=Me, by_alias=True)
def change_me(request: HttpRequest, form: MeChange, key: Key, epoch: Epoch, sent: Sent) -> Any:
    person = request.auth.person  # type: ignore[attr-defined]

    def work() -> dict[str, Any]:
        changed = accounts.change_me(person, given(form, "name"), given(form, "timezone"), given(form, "settings"))
        return me_wire(changed).model_dump(mode="json", by_alias=True)

    return write(request, (key, epoch, sent), None, form, work)


@router.put("/me/character", response=CharacterAnswer, by_alias=True)
def save_character(request: HttpRequest, form: CharacterForm, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(request, (key, epoch, sent), None, form, lambda: belongings.save_character(me, form.name, form.pronouns, form.appearance))


@router.post("/me/looks", response=CharacterAnswer, by_alias=True)
def save_look(request: HttpRequest, form: LookForm, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(request, (key, epoch, sent), None, form, lambda: belongings.save_look(me, form.name, form.items))


@router.delete("/me/looks/{look_id}", response=CharacterAnswer | None, by_alias=True)
def remove_look(request: HttpRequest, look_id: UUID, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(request, (key, epoch, sent), None, None, lambda: belongings.remove_look(me, look_id))


@router.post("/me/purchases", response=Belongings, by_alias=True)
def buy(request: HttpRequest, form: Purchase, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(request, (key, epoch, sent), None, form, lambda: belongings.buy(me, form.item_id, form.use, key))


@router.put("/me/equipment", response=Belongings, by_alias=True)
def wear_look(request: HttpRequest, form: OutfitForm, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(request, (key, epoch, sent), None, form, lambda: belongings.wear_look(me, form.items))


@router.put("/me/equipment/{slot}", response=Worn, by_alias=True)
def equip(request: HttpRequest, slot: str, form: WearForm, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(request, (key, epoch, sent), None, form, lambda: belongings.equip(me, slot, form.item_id))


@router.put("/me/garden/{item_id}", response=Belongings, by_alias=True)
def place(request: HttpRequest, item_id: str, form: PlaceForm, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(request, (key, epoch, sent), None, form, lambda: belongings.place(me, item_id, form.placed))


@router.put("/me/pets/{item_id}", response=Belongings, by_alias=True)
def name_pet(request: HttpRequest, item_id: str, form: PetForm, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(request, (key, epoch, sent), None, form, lambda: belongings.name_pet(me, item_id, form.name))


@router.put("/me/pets/{item_id}/coat", response=Belongings, by_alias=True)
def choose_coat(request: HttpRequest, item_id: str, form: CoatForm, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(request, (key, epoch, sent), None, form, lambda: belongings.choose_coat(me, item_id, form.coat))


# Bringing tasks over from the browser version

# Ten thousand finished dates are about ten million. Everything else the app sends stays within Django's own limit.
LARGEST_FILE = 12_000_000
# A file that large takes 140 MB for a moment, so each worker reads one at a time.
_one_file = threading.Lock()


@contextmanager
def _alone() -> Iterator[None]:
    """Nobody waits long for someone else's file, because whoever waits keeps other requests out."""
    if not _one_file.acquire(timeout=2):
        raise Refused("slow-down", "A backup is still being brought over. Try again in a minute.")
    try:
        yield
    finally:
        _one_file.release()


class Brought(Shape):
    open_tasks: int
    finished: int
    lists: int
    items: int
    character: str | None
    wallet: Amount
    from_elsewhere: Amount = Field(description="Of the wallet, what was earned in spaces that stay behind.")
    shortened: int = Field(description="Finished and skipped dates with text longer than a task may have, which is cut.")


def _sent_file(request: HttpRequest) -> bytes:
    """Read here and not as a form, because it may be larger than anything else the app sends."""
    raw = request.read(LARGEST_FILE + 1)
    if len(raw) > LARGEST_FILE:
        raise Refused("invalid", "That backup is too large to bring over.")
    return raw


def _understood(raw: bytes) -> moving.Moving:
    try:
        return moving.read(raw)
    except ValidationError as e:
        # Each one is written out in full, and a hostile file can have a great many.
        found = e.errors(include_url=False, include_context=False, include_input=False) if e.error_count() <= 50 else []
        where = ", ".join(f"{'.'.join(str(x) for x in d['loc'] if x in moving.FIELDS)} {d['type']}" for d in found[:5])
        log.warning("a backup could not be read: %s", where)
        raise Refused("invalid", moving.UNKNOWN) from None


@router.get("/me/export", response=dict[str, Any], description="A backup file that the browser version opens.")
def take_out(request: HttpRequest) -> Any:
    return export.backup(me_of(request))


@router.post("/me/import/preview", response=Brought, by_alias=True, description="What the import would bring. Nothing stays.")
def preview_import(request: HttpRequest) -> Any:
    raw = _sent_file(request)
    with _alone():
        return moving.preview(me_of(request), _understood(raw))


@router.post("/me/import", response=Brought, by_alias=True, description="The body is what src/remote/moving.ts makes from a backup file.")
def bring(request: HttpRequest, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me, raw = me_of(request), _sent_file(request)
    with _alone():
        file = _understood(raw)
        return write(request, (key, epoch, sent), None, file, lambda: moving.bring(me, file))
