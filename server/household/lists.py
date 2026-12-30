"""Lists, and what a space is called. The same rules and words as src/services/people.ts."""

from typing import Any
from uuid import UUID

from django.db.models import F

from rules.contracts import RULES
from rules.errors import Refused

from . import clock
from .belongings import clean
from .models import Space, Task, TaskList
from .writing import changing

type Wire = dict[str, Any]
NO_LIST = "That list no longer exists."


def list_wire(x: TaskList) -> Wire:
    return {"id": str(x.pk), "workspaceId": str(x.space_id), "name": x.name, "color": x.color, "icon": x.icon, "position": x.position}


def space_of_list(actor: UUID, list_id: UUID) -> UUID:
    mine = TaskList.objects.filter(pk=list_id, space__deleted_at=None, space__membership__person_id=actor)
    if not (found := mine.values_list("space_id", flat=True).first()):
        raise Refused("not-found", NO_LIST)
    return found


def _checked(name: str, color: str, icon: str) -> Wire:
    if not (name := clean(name, 40)):
        raise Refused("invalid", "Give the list a name.")
    if color not in RULES["listColors"] or icon not in RULES["listIcons"]:
        raise Refused("invalid", "That color or picture is not one this version has.")
    return {"name": name, "color": color, "icon": icon}


def add(actor: UUID, space_id: UUID, name: str, color: str, icon: str) -> Wire:
    with changing(actor, spaces=[space_id]) as work:
        work.member(space_id)
        said = _checked(name, color, icon)
        last = TaskList.objects.filter(space_id=space_id).order_by("-position").values_list("position", flat=True).first()
        return list_wire(TaskList.objects.create(space_id=space_id, position=0 if last is None else last + 1, **said))


def change(actor: UUID, list_id: UUID, name: str, color: str, icon: str) -> Wire:
    space_id = space_of_list(actor, list_id)
    with changing(actor, spaces=[space_id]) as work:
        work.member(space_id)
        said = _checked(name, color, icon)
        if not TaskList.objects.filter(pk=list_id).update(**said):
            raise Refused("not-found", NO_LIST)
        return list_wire(TaskList.objects.get(pk=list_id))


def remove(actor: UUID, list_id: UUID) -> None:
    """Only an owner or admin may. Its tasks move to the inbox, and history keeps its name."""
    space_id = space_of_list(actor, list_id)
    with changing(actor, spaces=[space_id]) as work:
        work.member(space_id, "admin")
        Task.objects.filter(list_id=list_id).update(list=None, version=F("version") + 1)
        TaskList.objects.filter(pk=list_id).delete()


def change_space(actor: UUID, space_id: UUID, name: str | None, plain: bool | None) -> Wire:
    with changing(actor, spaces=[space_id]) as work:
        work.member(space_id, "admin")
        space = work.spaces[space_id]
        space.name = clean(name or "", 40) or space.name
        space.plain = space.plain if plain is None else plain
        space.save(update_fields=["name", "plain"])
        return space_wire(space)


def space_wire(x: Space) -> Wire:
    return {"id": str(x.pk), "name": x.name, "kind": x.kind, "plain": x.plain, "createdAt": clock.to_ms(x.created_at)}
