"""Characters, and what people buy, wear, place, and name. The same rules and words as src/services/shop.ts and people.ts.

Nothing here can take away something a person bought. Everything belongs to one person, so every change locks that person.
"""

from typing import Any
from uuid import UUID

from rules.contracts import CATALOG, RULES
from rules.draft import SPACE, one_line, shorten
from rules.errors import Refused

from . import clock, ledger
from .models import Character, Decoration, Equipment, InventoryItem, SavedLook
from .writing import Work, changing

type Wire = dict[str, Any]
type Item = dict[str, Any]
ITEMS: dict[str, Item] = {i["id"]: i for i in CATALOG["items"]}
SLOTS: dict[str, str] = {s["id"]: s["name"] for s in CATALOG["slots"]}
APPEARANCE: dict[str, list[str]] = RULES["appearance"]
MOST_LOOKS = 8


def clean(text: str, most: int) -> str:
    return shorten(one_line(text), most)


def _item(item_id: str) -> Item:
    if item_id not in ITEMS:
        raise Refused("not-found", "That item is not in the shop.")
    return ITEMS[item_id]


def _own(actor: UUID, item: Item) -> InventoryItem:
    found = InventoryItem.objects.filter(person_id=actor, item_id=item["id"]).first()
    if not found:
        raise Refused("not-owned", f"You do not own the {item['name']} yet.")
    return found


# Reading


def belongings(actor: UUID) -> Wire:
    owned = InventoryItem.objects.filter(person_id=actor).order_by("-acquired_at", "item_id")
    return {
        "wallet": ledger.balance(actor),
        "inventory": [
            {"itemId": i.item_id, "acquiredAt": clock.to_ms(i.acquired_at), "nickname": i.nickname, "coat": i.coat} for i in owned
        ],
        "equipped": dict(Equipment.objects.filter(person_id=actor).values_list("slot", "item_id")),
        "placed": list(Decoration.objects.filter(person_id=actor).order_by("item_id").values_list("item_id", flat=True)),
    }


def character(actor: UUID) -> Wire | None:
    found = Character.objects.filter(pk=actor).first()
    return found and {
        "name": found.name, "pronouns": found.pronouns, "appearance": found.appearance, "createdAt": clock.to_ms(found.created_at),
        "looks": [{"id": str(x.pk), "name": x.name, "items": x.items} for x in found.looks.order_by("created_at", "pk")],
    }  # fmt: skip


# The shop


def buy(actor: UUID, item_id: str, use: bool, request_id: str) -> Wire:
    """The coins and the item change hands together or not at all. The server looks up the price."""
    item = _item(item_id)
    if item["upcoming"]:
        raise Refused("not-found", f"The {item['name']} is not in the shop yet.")
    with changing(actor, people=[actor]) as work:
        wallet = ledger.balance(actor)
        if InventoryItem.objects.filter(person_id=actor, item_id=item_id).exists():
            raise Refused("already-owned", f"You already own the {item['name']}.")
        if ledger.level(wallet["xp"]) < item["minLevel"]:
            raise Refused("level-too-low", f"The {item['name']} unlocks at level {item['minLevel']}.")
        if wallet["coins"] < item["price"]:
            raise Refused("insufficient-coins", f"You need {item['price'] - wallet['coins']} more coins for the {item['name']}.")
        ledger.spend(work, item_id, item["price"], request_id, use)
        InventoryItem.objects.create(person_id=actor, item_id=item_id, acquired_at=clock.now(), coat=next(iter(item["coats"]), None))
        if use and item["slot"]:
            _wear(work, item, item["slot"])
        elif use:
            Decoration.objects.create(person_id=actor, item_id=item_id)
        return belongings(actor)


# Wearing


def _wear(work: Work, item: Item, slot: str) -> list[str]:
    """Put on something the actor owns. Says what it replaced."""
    _own(work.actor, item)
    if item["slot"] != slot:
        where = f"goes on {SLOTS[item['slot']].lower()}" if item["slot"] else "belongs in the garden"
        raise Refused("wrong-slot", f"The {item['name']} {where}.")
    removed = []
    for worn in Equipment.objects.filter(person_id=work.actor).order_by("slot"):
        also = ITEMS[worn.item_id]["alsoUses"]
        if worn.item_id != item["id"] and (worn.slot in (slot, item["alsoUses"]) or also == slot):
            worn.delete()
            removed.append(worn.item_id)
    Equipment.objects.get_or_create(person_id=work.actor, slot=slot, item_id=item["id"])
    return removed


def equip(actor: UUID, slot: str, item_id: str | None) -> Wire:
    if slot not in SLOTS:
        raise Refused("invalid", "Nothing is worn there.")
    with changing(actor, people=[actor]) as work:
        if item_id is None:
            Equipment.objects.filter(person_id=actor, slot=slot).delete()
            removed = []
        else:
            removed = _wear(work, _item(item_id), slot)
        return {"removed": removed, "belongings": belongings(actor)}


def _look(wanted: dict[str, str | None]) -> dict[str, str]:
    """The items of a whole outfit, once it is sure they can be worn together."""
    worn = {slot: item_id for slot, item_id in wanted.items() if item_id}
    for slot, item_id in worn.items():
        item = ITEMS.get(item_id)
        if not item:
            raise Refused("invalid", "That look has something this version does not know.")
        if item["slot"] != slot:
            raise Refused("invalid", f"The {item['name']} does not go there.")
        if item["alsoUses"] in worn:
            raise Refused("invalid", f"The {item['name']} takes both hands, so nothing else can be held.")
    return worn


def wear_look(actor: UUID, wanted: dict[str, str | None]) -> Wire:
    """Change the whole outfit in one step."""
    worn = _look(wanted)
    with changing(actor, people=[actor]) as work:
        Equipment.objects.filter(person_id=actor).delete()
        for slot, item_id in worn.items():
            _wear(work, ITEMS[item_id], slot)
        return belongings(actor)


# The garden and pets


def place(actor: UUID, item_id: str, on: bool) -> Wire:
    item = _item(item_id)
    if item["slot"]:
        raise Refused("wrong-slot", f"The {item['name']} is worn, not placed.")
    with changing(actor, people=[actor]):
        _own(actor, item)
        if on:
            Decoration.objects.get_or_create(person_id=actor, item_id=item_id)
        else:
            Decoration.objects.filter(person_id=actor, item_id=item_id).delete()
        return belongings(actor)


def name_pet(actor: UUID, item_id: str, name: str) -> Wire:
    with changing(actor, people=[actor]):
        is_pet = item_id in ITEMS and ITEMS[item_id]["slot"] == "pet"
        pet = InventoryItem.objects.filter(person_id=actor, item_id=item_id).first() if is_pet else None
        if not pet:
            raise Refused("not-owned", "You can only name a pet you own.")
        pet.nickname = shorten(name.strip(SPACE), 24) or None
        pet.save(update_fields=["nickname"])
        return belongings(actor)


def has_coat(item: Item, coat: str | None) -> bool:
    """Whether an owned item can have this coat. Most things have none."""
    return coat in item["coats"] if item["coats"] else coat is None


def choose_coat(actor: UUID, item_id: str, coat: str) -> Wire:
    """Every coat comes with the companion, so changing it is free."""
    item = _item(item_id)
    with changing(actor, people=[actor]):
        owned = _own(actor, item)
        if not has_coat(item, coat):
            raise Refused("invalid", f"The {item['name']} does not come in that coat.")
        owned.coat = coat
        owned.save(update_fields=["coat"])
        return belongings(actor)


# Characters


def known_appearance(look: dict[str, Any]) -> bool:
    return look.keys() == APPEARANCE.keys() and all(look[part] in choices for part, choices in APPEARANCE.items())


def save_character(actor: UUID, name: str, pronouns: str, appearance: dict[str, str]) -> Wire | None:
    name = clean(name, 24)
    if not name:
        raise Refused("invalid", "Give your character a name.")
    if not known_appearance(appearance):
        raise Refused("invalid", "That look uses an option this version does not have.")
    with changing(actor, people=[actor]):
        said = {"name": name, "pronouns": clean(pronouns, 24), "appearance": appearance}
        Character.objects.update_or_create(person_id=actor, defaults=said, create_defaults={**said, "created_at": clock.now()})
        return character(actor)


def save_look(actor: UUID, name: str, wanted: dict[str, str | None]) -> Wire | None:
    with changing(actor, people=[actor]):
        mine = Character.objects.filter(pk=actor).first()
        if not mine:
            raise Refused("not-found", "Create a character first.")
        worn = _look(wanted)
        if InventoryItem.objects.filter(person_id=actor, item_id__in=worn.values()).count() != len(worn):
            raise Refused("not-owned", "A look can only use things you own.")
        had = mine.looks.count()
        if had >= MOST_LOOKS:
            raise Refused("invalid", "You can keep eight looks. Remove one first.")
        SavedLook.objects.create(character=mine, name=clean(name, 24) or f"Look {had + 1}", items=worn, created_at=clock.now())
        return character(actor)


def remove_look(actor: UUID, look_id: UUID) -> Wire | None:
    """Removing one that is already gone is not a mistake."""
    with changing(actor, people=[actor]):
        SavedLook.objects.filter(pk=look_id, character_id=actor).delete()
        return character(actor)
