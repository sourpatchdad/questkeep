"""Characters, the shop, the garden, lists, and what a screen reads. The first half is src/services/shop.test.ts and its neighbors."""

import json
from threading import Event
from typing import Any
from uuid import uuid4

import pytest
from django.db import IntegrityError, transaction

from household import belongings, ledger, reading
from household.check import problems
from household.models import (
    Character,
    Decoration,
    Equipment,
    InventoryItem,
    LedgerEntry,
    Membership,
    SavedLook,
    TaskList,
)  # fmt: skip
from rules.contracts import CATALOG, RULES

from .kit import device, headers, person, send, space, together
from .test_tasks import TODAY, App, Hands, _agrees, app, draft, hands, home, rule  # noqa: F401 (some are fixtures)

pytestmark = pytest.mark.django_db
LOOK = {part: choices[0] for part, choices in RULES["appearance"].items()}
FACE = {"name": "Wren", "pronouns": "they/them", "appearance": LOOK}
GREEN = {"name": "Garden", "color": "forest", "icon": "leaf"}


def earn(app: App, coins: int) -> None:  # noqa: F811
    """As if they had finished enough large tasks."""
    for _ in range(coins // 20):
        app.finish(app.add(effort="large")["open"])


def buy(app: App, *items: str, use: bool = False) -> Any:  # noqa: F811
    answer = None
    for i in items:
        answer = app.ok("POST", "/me/purchases", {"itemId": i, "use": use})
    return answer


def mine(app: App) -> Any:  # noqa: F811
    return app.ok("GET", "/state")["belongings"]


# Every endpoint, as every kind of person

KINDS = ("signed out", "outsider", "admin outsider", "member", "owner")
OWN = (401, 200, 200, 200, 200)
KEEP_TABLE: dict[tuple[str, str], tuple[object, tuple[int, ...]]] = {
    ("GET", "/changes"): (None, OWN),
    ("GET", "/state"): (None, OWN),
    ("GET", "/spaces/{space_id}/history"): (None, (401, 404, 404, 200, 200)),
    ("PATCH", "/spaces/{space_id}"): ({"name": "New", "plain": True}, (401, 404, 404, 403, 200)),
    ("POST", "/spaces/{space_id}/lists"): (GREEN, (401, 404, 404, 200, 200)),
    ("PATCH", "/lists/{list_id}"): (GREEN, (401, 404, 404, 200, 200)),
    ("DELETE", "/lists/{list_id}"): (None, (401, 404, 404, 403, 200)),
    ("PUT", "/me/character"): (FACE, OWN),
    ("POST", "/me/looks"): ({"name": "Rain", "items": {}}, (401, 404, 404, 404, 404)),
    ("DELETE", "/me/looks/{look_id}"): (None, OWN),
    ("POST", "/me/purchases"): ({"itemId": "knit-cap", "use": True}, (401, 403, 403, 403, 403)),
    ("PUT", "/me/equipment"): ({"items": {"head": None}}, OWN),
    ("PUT", "/me/equipment/{slot}"): ({"itemId": None}, OWN),
    ("PUT", "/me/garden/{item_id}"): ({"placed": False}, (401, 404, 404, 404, 404)),
    ("PUT", "/me/pets/{item_id}"): ({"name": "Biscuit"}, (401, 403, 403, 403, 403)),
    ("PUT", "/me/pets/{item_id}/coat"): ({"coat": "cream"}, (401, 404, 404, 404, 404)),
}


@pytest.mark.parametrize("kind", KINDS)
@pytest.mark.parametrize("endpoint", KEEP_TABLE, ids=lambda e: " ".join(e))
def test_who_may_do_what(endpoint: tuple[str, str], kind: str, home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, _, alex = home
    here = TaskList.objects.create(space=robin.home, **GREEN)
    stranger = person("stranger")
    stranger.is_admin = kind == "admin outsider"
    stranger.save()
    own = space((stranger, "owner"), kind="personal", personal_for=stranger)
    asker = {"member": alex, "owner": robin}.get(kind) or App(stranger, own)
    method, path = endpoint
    body, expected = KEEP_TABLE[endpoint]
    at = path.format(space_id=robin.home.pk, list_id=here.pk, look_id=uuid4(), slot="head", item_id="nothing")
    status, answer = send(device(), method, at, body, **headers()) if kind == "signed out" else asker.ask(method, at, body)
    assert status == expected[KINDS.index(kind)], answer
    if (status == 404 and "{space_id}" in path) or ("{list_id}" in path and status == 404):
        nowhere = path.format(space_id=uuid4(), list_id=uuid4())
        assert asker.ask(method, nowhere, body)[1] == answer, "it can be told apart from one that does not exist"


def test_belongings_are_ones_own(home: tuple[App, App, App]) -> None:  # noqa: F811
    """There is no way to name another person, so it is enough that nothing of theirs moved or shows."""
    robin, sam, _ = home
    earn(robin, 40)
    buy(robin, "knit-cap", use=True)
    robin.ok("PUT", "/me/character", FACE)
    robin.ok("POST", "/me/looks", {"name": "Winter", "items": {"head": "knit-cap"}})
    look = SavedLook.objects.get()
    before = mine(robin)
    assert sam.no("PUT", "/me/equipment/head", {"itemId": "knit-cap"}) == ("not-owned", "You do not own the Pompom knit cap yet.")
    sam.ok("DELETE", f"/me/looks/{look.pk}")
    sam.ok("PUT", "/me/equipment", {"items": {}})
    assert (mine(robin), SavedLook.objects.count()) == (before, 1)
    assert "knit-cap" not in json.dumps(sam.ok("GET", f"/state?space={robin.home.pk}"))


# Buying


def test_the_coins_and_the_item_change_hands_together(app: App) -> None:  # noqa: F811
    earn(app, 40)
    assert buy(app, "knit-cap", use=True) == mine(app)
    after = mine(app)
    assert (after["wallet"], after["equipped"]) == ({"coins": 10, "xp": 40}, {"head": "knit-cap"})
    entry = LedgerEntry.objects.get(kind="purchase")
    assert (entry.coins, entry.xp, entry.key, entry.use) == (-30, 0, "purchase:knit-cap", True)


def test_what_the_shop_refuses(app: App) -> None:  # noqa: F811
    ask = lambda item: app.no("POST", "/me/purchases", {"itemId": item, "use": False})  # noqa: E731
    assert ask("knit-cap") == ("insufficient-coins", "You need 30 more coins for the Pompom knit cap.")
    assert ask("golden-goose") == ("not-found", "That item is not in the shop.")
    earn(app, 160)  # Level 3.
    assert ask("pet-fox") == ("level-too-low", "The Red fox unlocks at level 4.")
    assert buy(app, "wizard-hat")["wallet"]["coins"] == 10
    assert ask("wizard-hat") == ("already-owned", "You already own the Crooked star hat.")
    assert app.ask("POST", "/me/purchases", {"itemId": "knit-cap", "use": False, "price": 0})[0] == 422, "the server looks up the price"


def test_a_purchase_sent_twice_is_one_purchase(app: App) -> None:  # noqa: F811
    earn(app, 80)
    form = {"itemId": "knit-cap", "use": True}
    first = app.ok("POST", "/me/purchases", form, key="press")
    assert app.ok("POST", "/me/purchases", form, key="press") == first
    assert app.ask("POST", "/me/purchases", {**form, "use": False}, key="press")[1]["code"] == "conflict"
    assert app.no("POST", "/me/purchases", form)[0] == "already-owned"
    assert mine(app)["wallet"]["coins"] == 50


@pytest.mark.django_db(transaction=True)
def test_two_devices_cannot_spend_the_same_coins(app: App) -> None:  # noqa: F811
    earn(app, 40)
    other = App(app.me, app.home)
    for a, b in [("knit-cap", "straw-hat"), ("long-scarf", "long-scarf")]:
        LedgerEntry.objects.filter(kind="purchase").delete()
        InventoryItem.objects.all().delete()
        jobs = [lambda x=x, i=i: x.ask("POST", "/me/purchases", {"itemId": i, "use": False})[0] for x, i in ((app, a), (other, b))]
        got = together(*jobs)
        assert sorted(got) in ([200, 403], [200, 409])
        assert (InventoryItem.objects.count(), ledger.balance(app.me.pk)["coins"] >= 0) == (1, True)


def test_an_undone_reward_can_leave_a_debt_but_never_takes_an_item(app: App) -> None:  # noqa: F811
    done = [app.add(effort="large")["open"] for _ in range(2)]
    for occ in done:
        app.finish(occ)
    buy(app, "knit-cap")
    app.reopen(done[0])
    assert (mine(app)["wallet"], mine(app)["inventory"][0]["itemId"]) == ({"coins": -10, "xp": 20}, "knit-cap")
    assert app.no("POST", "/me/purchases", {"itemId": "straw-hat", "use": False}) == (
        "insufficient-coins", "You need 50 more coins for the Haymaker straw hat.",
    )  # fmt: skip


def test_levels_grow_by_fifty_a_step() -> None:
    assert [ledger.level(xp) for xp in (-10, 0, 49, 50, 149, 150, 299, 300, 500)] == [1, 1, 1, 2, 2, 3, 3, 4, 5]


# Wearing, placing, and naming


@pytest.fixture
def rich(app: App) -> App:  # noqa: F811
    earn(app, 600)
    buy(app, "knit-cap", "straw-hat", "wooden-sword", "fishing-rod", "storm-lantern", "decor-bench", "pet-dog")
    return app


def test_things_that_share_a_place_take_turns(rich: App) -> None:
    wear = lambda slot, item: rich.ok("PUT", f"/me/equipment/{slot}", {"itemId": item})  # noqa: E731
    coins = mine(rich)["wallet"]
    assert wear("head", "knit-cap")["removed"] == []
    assert wear("head", "knit-cap")["removed"] == [], "wearing it again changes nothing"
    assert wear("head", "straw-hat")["removed"] == ["knit-cap"]
    wear("head", None)
    wear("mainHand", "wooden-sword")
    wear("offHand", "storm-lantern")
    assert wear("mainHand", "fishing-rod")["removed"] == ["wooden-sword", "storm-lantern"]
    after = wear("offHand", "storm-lantern")
    assert (after["removed"], after["belongings"]["equipped"]) == (["fishing-rod"], {"offHand": "storm-lantern"})
    assert mine(rich)["wallet"] == coins


def test_things_only_go_where_they_belong(rich: App) -> None:
    refuse = lambda slot, item: rich.no("PUT", f"/me/equipment/{slot}", {"itemId": item})  # noqa: E731
    assert refuse("neck", "knit-cap") == ("wrong-slot", "The Pompom knit cap goes on head.")
    assert refuse("offHand", "oak-shield") == ("not-owned", "You do not own the Oak shield yet.")
    assert refuse("head", "decor-bench") == ("wrong-slot", "The Garden bench belongs in the garden.")
    assert rich.no("PUT", "/me/garden/knit-cap", {"placed": True}) == ("wrong-slot", "The Pompom knit cap is worn, not placed.")
    assert rich.no("PUT", "/me/garden/decor-beehive", {"placed": True})[0] == "not-owned"


def test_a_whole_outfit_goes_on_in_one_step_or_not_at_all(rich: App) -> None:
    wear = lambda items: ("PUT", "/me/equipment", {"items": items})  # noqa: E731
    rich.ok(*wear({"head": "knit-cap", "pet": "pet-dog", "neck": None}))
    assert mine(rich)["equipped"] == {"head": "knit-cap", "pet": "pet-dog"}
    for bad, code in [
        ({"mainHand": "fishing-rod", "offHand": "storm-lantern"}, "invalid"), ({"head": "wooden-sword"}, "invalid"),
        ({"head": "golden-goose"}, "invalid"), ({"head": "straw-hat", "neck": "long-scarf"}, "not-owned"),
    ]:  # fmt: skip
        assert rich.no(*wear(bad))[0] == code
        assert mine(rich)["equipped"] == {"head": "knit-cap", "pet": "pet-dog"}


def test_the_garden_and_a_pets_name(rich: App) -> None:
    assert rich.ok("PUT", "/me/garden/decor-bench", {"placed": True})["placed"] == ["decor-bench"]
    assert rich.ok("PUT", "/me/garden/decor-bench", {"placed": True})["placed"] == ["decor-bench"]
    assert rich.ok("PUT", "/me/garden/decor-bench", {"placed": False})["placed"] == []
    called = lambda: {i["itemId"]: i["nickname"] for i in mine(rich)["inventory"]}["pet-dog"]  # noqa: E731
    for typed, kept in [("  Biscuit ", "Biscuit"), ("🐕" * 13, "🐕" * 12), (" ", None)]:
        rich.ok("PUT", "/me/pets/pet-dog", {"name": typed})
        assert called() == kept
    for item in ("knit-cap", "pet-cat", "nothing"):
        assert rich.no("PUT", f"/me/pets/{item}", {"name": "Biscuit"}) == ("not-owned", "You can only name a pet you own.")


# Companions

COMPANIONS = {i["id"]: i for i in CATALOG["items"] if i["coats"]}
PET_WEAR = [i for i in CATALOG["items"] if i["slot"] == "petWear"]


@pytest.fixture
def kennel(app: App, monkeypatch: pytest.MonkeyPatch) -> App:  # noqa: F811
    """The shop as it will be once their art is in it."""
    for item in belongings.ITEMS.values():
        monkeypatch.setitem(item, "upcoming", False)
    earn(app, 600)
    return app


def test_what_has_no_art_yet_is_not_sold(app: App) -> None:  # noqa: F811
    earn(app, 200)
    assert [*COMPANIONS] == ["pet-doodle", "pet-shepherd"]
    for item in (*COMPANIONS.values(), *PET_WEAR):
        assert item["upcoming"]
        said = f"The {item['name']} is not in the shop yet."
        assert app.no("POST", "/me/purchases", {"itemId": item["id"], "use": False}) == ("not-found", said)
    assert mine(app)["wallet"]["coins"] == 200


@pytest.mark.parametrize("pet", COMPANIONS)
def test_a_companion_comes_with_every_coat(pet: str, kennel: App) -> None:
    path, coats = f"/me/pets/{pet}/coat", COMPANIONS[pet]["coats"]
    first = buy(kennel, pet, use=True)
    assert (first["equipped"], first["inventory"][0]["coat"]) == ({"pet": pet}, coats[0])
    for coat in (*coats, coats[1], coats[1]):
        now = kennel.ok("PUT", path, {"coat": coat})
        assert (now["inventory"][0]["coat"], now["wallet"]) == (coat, first["wallet"]), "free, however often"
    for wrong in ("tabby", "", coats[0].upper()):
        assert kennel.no("PUT", path, {"coat": wrong}) == ("invalid", f"The {COMPANIONS[pet]['name']} does not come in that coat.")


def test_only_an_owned_companion_changes_its_coat(kennel: App) -> None:
    buy(kennel, "pet-dog", "pet-doodle")
    assert kennel.no("PUT", "/me/pets/pet-shepherd/coat", {"coat": "red-tri"})[0] == "not-owned"
    assert kennel.no("PUT", "/me/pets/pet-dog/coat", {"coat": "golden"})[0] == "invalid"
    assert {i["itemId"]: i["coat"] for i in mine(kennel)["inventory"]} == {"pet-dog": None, "pet-doodle": "golden"}


def test_companions_take_turns_and_keep_what_is_theirs(kennel: App) -> None:
    buy(kennel, *COMPANIONS, "companion-collar", "companion-bandana")
    kennel.ok("PUT", "/me/pets/pet-doodle", {"name": "Waffles"})
    kennel.ok("PUT", "/me/pets/pet-shepherd/coat", {"coat": "blue-tri"})
    wear = lambda slot, item: kennel.ok("PUT", f"/me/equipment/{slot}", {"itemId": item})  # noqa: E731
    wear("pet", "pet-doodle")
    wear("petWear", "companion-collar")
    assert wear("pet", "pet-shepherd")["removed"] == ["pet-doodle"]
    after = wear("petWear", "companion-bandana")
    assert after["removed"] == ["companion-collar"]
    assert after["belongings"]["equipped"] == {"pet": "pet-shepherd", "petWear": "companion-bandana"}
    kept = {i["itemId"]: (i["nickname"], i["coat"]) for i in after["belongings"]["inventory"]}
    assert (kept["pet-doodle"], kept["pet-shepherd"]) == (("Waffles", "golden"), (None, "blue-tri"))
    assert kennel.no("PUT", "/me/equipment/neck", {"itemId": "companion-collar"})[0] == "wrong-slot"
    assert kennel.no("PUT", "/me/pets/companion-collar", {"name": "Buckle"})[0] == "not-owned", "a collar is not a pet"


def test_a_companion_changes_nothing_but_looks(kennel: App) -> None:
    def pays(effort: str) -> Any:
        answer = kennel.finish(kennel.add(effort=effort)["open"])
        return answer["reward"]

    before = [pays(e) for e in ("small", "medium", "large")]
    buy(kennel, *COMPANIONS, *(i["id"] for i in PET_WEAR), use=True)
    assert [pays(e) for e in ("small", "medium", "large")] == before
    assert all(i["minLevel"] == 1 for i in (*COMPANIONS.values(), *PET_WEAR)), "nobody has to reach a level for one"


def test_the_database_lets_nobody_wear_or_place_what_they_do_not_own(app: App) -> None:  # noqa: F811
    for make in (lambda: Equipment.objects.create(person=app.me, slot="head", item_id="knit-cap"),
                 lambda: Decoration.objects.create(person=app.me, item_id="decor-bench")):  # fmt: skip
        with pytest.raises(IntegrityError), transaction.atomic():
            make()


# Characters and looks


def test_a_character_is_checked_and_kept(app: App) -> None:  # noqa: F811
    assert app.ok("GET", "/state")["character"] is None
    saved = app.ok("PUT", "/me/character", {**FACE, "name": "  Wren   of the Green Hollow  "})
    assert (saved["name"], saved["looks"]) == ("Wren of the Green Hollow", [])
    assert app.ok("PUT", "/me/character", {**FACE, "pronouns": ""})["createdAt"] == saved["createdAt"]
    for bad in (
        {"name": "  "}, {"appearance": {}}, {"appearance": {**LOOK, "hair": "flames"}}, {"appearance": {**LOOK, "tail": "long"}},
    ):  # fmt: skip
        assert app.no("PUT", "/me/character", {**FACE, **bad})[0] == "invalid"


def test_a_look_uses_only_what_is_owned(rich: App, hands: Hands) -> None:  # noqa: F811
    look = {"name": " Rainy  day ", "items": {"head": "knit-cap", "neck": None}}
    assert rich.no("POST", "/me/looks", look) == ("not-found", "Create a character first.")
    rich.ok("PUT", "/me/character", FACE)
    (saved,) = rich.ok("POST", "/me/looks", look)["looks"]
    assert (saved["name"], saved["items"]) == ("Rainy day", {"head": "knit-cap"})
    assert rich.no("POST", "/me/looks", {**look, "items": {"neck": "long-scarf"}})[0] == "not-owned"
    assert rich.no("POST", "/me/looks", {**look, "items": {"mainHand": "fishing-rod", "offHand": "storm-lantern"}})[0] == "invalid"
    for _ in range(7):
        hands.on(seconds=1)
        last = rich.ok("POST", "/me/looks", {"name": "", "items": {}})
    assert last["looks"][-1]["name"] == "Look 8"
    assert rich.no("POST", "/me/looks", look)[1] == "You can keep eight looks. Remove one first."
    assert len(rich.ok("DELETE", f"/me/looks/{saved['id']}")["looks"]) == 7
    assert rich.ok("PUT", "/me/character", {**FACE, "name": "Sparrow"})["looks"] == last["looks"][1:], "a new face keeps the outfits"


# Lists and the space's name


def test_lists_come_change_and_go(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, _ = home
    first, second = (sam.ok("POST", f"/spaces/{robin.home.pk}/lists", {**GREEN, "name": n}) for n in ("  Yard  work ", "Shed"))
    assert ((first["name"], first["position"]), second["position"]) == (("Yard work", 0), 1)
    task = robin.add(listId=first["id"])
    done = robin.add(listId=first["id"])
    robin.finish(done["open"])
    assert sam.ok("PATCH", f"/lists/{first['id']}", {**GREEN, "name": "Outside"})["name"] == "Outside"
    for bad in ({"name": " "}, {"color": "mauve"}, {"icon": "skull"}):
        assert sam.no("PATCH", f"/lists/{first['id']}", {**GREEN, **bad})[0] == "invalid"
    assert sam.no("DELETE", f"/lists/{first['id']}")[0] == "forbidden"
    robin.ok("DELETE", f"/lists/{first['id']}")
    after = robin.look(task)["task"]
    assert (after["listId"], after["version"]) == (None, 2)
    assert robin.look(done)["dates"][0]["record"]["listName"] == "Yard work", "the name it had that day"
    assert robin.ok("POST", f"/spaces/{robin.home.pk}/lists", GREEN)["position"] == 2, "after the ones still there"


def test_a_space_keeps_a_name(app: App) -> None:  # noqa: F811
    path = f"/spaces/{app.home.pk}"
    assert app.ok("PATCH", path, {"name": "  Our   place "})["name"] == "Our place"
    assert app.ok("PATCH", path, {"name": "  "})["name"] == "Our place"
    answer = app.ok("PATCH", path, {"plain": True})
    assert (answer["name"], answer["plain"]) == ("Our place", True)


# What a screen reads


def test_a_screen_loads_everything_and_nothing_of_anyone_elses(home: tuple[App, App, App], hands: Hands) -> None:  # noqa: F811
    robin, sam, _ = home
    secret = space((sam.me, "owner"), kind="personal", personal_for=sam.me)
    App(sam.me, secret).add("Buy a surprise")
    sam.ok("PUT", "/me/character", {**FACE, "name": "Heron"})
    robin.add("Water the beans", reminder={"type": "at-due"}, dueDate=TODAY)
    found = robin.ok("GET", f"/state?space={robin.home.pk}")
    assert [t["title"] for t in found["space"]["tasks"]] == ["Water the beans"]
    assert [r["title"] for r in found["reminders"]] == ["Water the beans"]
    assert {m["name"]: m["role"] for m in found["space"]["members"]} == {"Robin": "owner", "Sam": "member", "Alex": "member"}
    for hidden in ("surprise", str(secret.pk), "Heron"):
        assert hidden not in json.dumps(found)
    for elsewhere in (secret.pk, uuid4()):
        other = robin.ok("GET", f"/state?space={elsewhere}")
        assert other == robin.ok("GET", "/state"), "one's own space, whether or not the other exists"
        assert other["space"]["space"]["kind"] == "personal"
    Membership.objects.filter(person=sam.me, space=robin.home).delete()
    assert "beans" not in json.dumps(sam.ok("GET", f"/state?space={robin.home.pk}"))


def test_counts_what_this_person_could_finish_by_tonight(home: tuple[App, App, App]) -> None:  # noqa: F811
    robin, sam, _ = home
    for change in (
        {"dueDate": TODAY}, {"dueDate": "2027-01-01"}, {"dueDate": "2027-01-06"}, {}, {"dueDate": TODAY, "assigneeId": str(sam.me.pk)},
        {"dueDate": "2027-01-06", "dueTime": "08:00", "timezone": "Pacific/Auckland"},  # 1 PM on the 5th in Chicago.
        {"dueDate": "2027-01-06", "dueTime": "23:00", "timezone": "Pacific/Auckland"},  # 4 AM on the 6th.
    ):  # fmt: skip
        robin.add(**change)
    robin.ok("PUT", f"/tasks/{robin.add(dueDate=TODAY)['task']['id']}/state", {"state": "archived"})
    count = lambda who: {s["id"]: s["dueToday"] for s in who.ok("GET", "/state")["spaces"]}[str(robin.home.pk)]  # noqa: E731
    assert (count(robin), count(sam)) == (3, 4)


def test_keeps_a_month_of_history_and_what_the_calendar_needs(app: App, hands: Hands) -> None:  # noqa: F811
    old, away, early = app.add("Old"), app.add("Put away"), app.add("Early", recurrence=rule(interval=60))
    for saved in (old, away, early):
        app.finish(saved["open"])
    app.finish_next(early)  # The one on March 6, finished two months ahead.
    app.ok("PUT", f"/tasks/{away['task']['id']}/state", {"state": "archived"})
    hands.on(days=31)
    recent = app.add("Recent")
    app.finish(recent["open"])
    found = app.ok("GET", "/state")["space"]
    assert {t["title"] for t in found["tasks"]} == {"Put away", "Early", "Recent"}
    assert sorted(o["scheduledDate"] for o in found["occurrences"] if o["taskId"] == early["task"]["id"]) == ["2027-03-06", "2027-05-05"]


def test_history_comes_a_page_at_a_time(app: App, hands: Hands, monkeypatch: pytest.MonkeyPatch) -> None:  # noqa: F811
    monkeypatch.setattr(reading, "PAGE", 3)
    shed = app.ok("POST", f"/spaces/{app.home.pk}/lists", {**GREEN, "name": "Shed"})
    for i in range(8):
        app.finish(app.add(f"Task {i}", listId=shed["id"] if i % 2 else None, tags=["Yard"] if i == 4 else [])["open"])
        hands.on(seconds=i % 2)  # So that some share a moment.
    path = f"/spaces/{app.home.pk}/history"

    def read(query: str = "") -> list[str]:
        seen, before = [], None
        while True:
            page = app.ok("GET", f"{path}?query={query}" + (f"&before={before.replace('+', '%2B')}" if before else ""))
            names = {t["id"]: t["title"] for t in page["tasks"]}
            seen += [names[o["taskId"]] for o in page["occurrences"]]
            if not (before := page["before"]):
                return seen

    everything = read()
    assert sorted(everything) == [f"Task {i}" for i in range(8)]
    assert [int(t[-1]) // 2 for t in everything] == [3, 3, 2, 2, 1, 1, 0, 0]
    assert read("%23yard") == ["Task 4"]
    assert sorted(read("shed%20task")) == ["Task 1", "Task 3", "Task 5", "Task 7"]
    assert (read("title"), read("%25"), read("shed%204")) == ([], [], [])
    app.ok("PATCH", f"/lists/{shed['id']}", {**GREEN, "name": "Barn"})
    assert (len(read("barn")), read("shed")) == (4, []), "by the name it has now, which is the one shown"
    for bad in ("x", "2027-01-01~x", f"2027-01-01T00:00:00~{uuid4()}"):
        assert app.ask("GET", f"{path}?before={bad}")[1]["code"] == "invalid"


def test_the_numbers_say_when_something_is_new(home: tuple[App, App, App], hands: Hands) -> None:  # noqa: F811
    robin, sam, _ = home
    now = lambda: robin.ok("GET", "/changes")  # noqa: E731
    first, shared = now(), str(robin.home.pk)
    assert first["today"] == TODAY
    assert now() == first
    sam.add()
    second = now()
    assert (second["spaces"][shared], second["me"]) == (first["spaces"][shared] + 1, first["me"])
    robin.ok("PUT", "/me/character", FACE)
    assert now()["me"] == first["me"] + 1
    assert robin.ok("GET", "/state")["changes"] == now()
    robin.add(dueDate=TODAY, dueTime="10:00", reminder={"type": "at-due"})
    assert now()["due"] == []
    hands.on(hours=1)
    assert len(now()["due"]) == 1
    hands.on(hours=14)
    assert now()["today"] == "2027-01-06"


@pytest.mark.django_db(transaction=True)
def test_coins_and_tasks_come_from_one_moment(app: App, monkeypatch: pytest.MonkeyPatch) -> None:  # noqa: F811
    """A finish that lands in the middle of a load shows up whole in the next one, and not at all in this one."""
    occ, halfway, saved = app.add(effort="large")["open"], Event(), Event()
    real = reading._due_today

    def slowly(*about: Any) -> Any:
        halfway.set()
        assert saved.wait(10)
        return real(*about)

    monkeypatch.setattr(reading, "_due_today", slowly)

    def finish() -> None:
        assert halfway.wait(10)
        app.finish(occ)
        saved.set()

    found, nothing = together(lambda: reading.state(app.me.pk, None), finish)
    assert nothing is None
    assert (found["belongings"]["wallet"]["coins"], [o["status"] for o in found["space"]["occurrences"]]) == (0, ["open"])
    monkeypatch.undo()
    assert ledger.balance(app.me.pk)["coins"] == 20


# The check


def test_the_check_reads_belongings(rich: App) -> None:
    rich.ok("PUT", "/me/character", FACE)
    rich.ok("POST", "/me/looks", {"name": "", "items": {"head": "knit-cap"}})
    rich.ok("PUT", "/me/equipment", {"items": {"head": "knit-cap", "mainHand": "wooden-sword", "offHand": "storm-lantern"}})
    rich.ok("PUT", "/me/garden/decor-bench", {"placed": True})
    assert problems() == []
    damage: list[tuple[Any, dict[str, Any], str]] = [
        (InventoryItem.objects.filter(item_id="straw-hat"), {"item_id": "gate-helm"}, "never bought"),
        (InventoryItem.objects.filter(item_id="straw-hat"), {"item_id": "gate-helm"}, "is missing something"),
        (InventoryItem.objects.filter(item_id="straw-hat"), {"nickname": "Hat"}, "not a pet"),
        (InventoryItem.objects.filter(item_id="pet-dog"), {"coat": "golden"}, "a coat it does not come in"),
        (LedgerEntry.objects.filter(item_id="straw-hat"), {"key": "purchase:x"}, "not one the shop makes"),
        (Equipment.objects.filter(slot="head"), {"slot": "neck"}, "does not go there"),
        (Equipment.objects.filter(slot="mainHand"), {"item_id": "fishing-rod"}, "does not go there"),
        (Decoration.objects.all(), {"item_id": "knit-cap"}, "does not belong in a garden"),
        (Character.objects.all(), {"appearance": {**LOOK, "hair": "flames"}}, "nobody could have chosen"),
        (Character.objects.all(), {"appearance": []}, "nobody could have chosen"),
        (SavedLook.objects.all(), {"items": {"neck": "long-scarf"}}, "not owned"),
        (SavedLook.objects.all(), {"items": {"head": "wooden-sword"}}, "does not fit"),
        (SavedLook.objects.all(), {"items": [1]}, "does not fit"),
    ]
    for rows, change, expected in damage:
        was = {f: rows.values_list(f, flat=True).get() for f in change}
        pk = rows.values_list("pk", flat=True).get()
        assert rows.update(**change) == 1
        assert any(expected in p for p in problems()), (change, problems())
        rows.model.objects.filter(pk=pk).update(**was)
        assert problems() == []


def test_every_item_can_be_told_apart() -> None:
    assert {i["slot"] for i in CATALOG["items"] if i["slot"]} <= belongings.SLOTS.keys()
    assert all(i["price"] > 0 and i["minLevel"] >= 1 for i in CATALOG["items"])
