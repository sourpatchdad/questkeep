"""The only code that moves coins and XP. It adds entries and never changes one."""

from django.db.models import F, Sum

from rules.contracts import RULES

from . import clock
from .models import LedgerEntry, Occurrence, Person
from .writing import Work

type Amount = dict[str, int]
NOTHING: Amount = {"coins": 0, "xp": 0}
Kind = LedgerEntry.Kind


def balance(person_id: object) -> Amount:
    total = LedgerEntry.objects.filter(person_id=person_id).aggregate(coins=Sum("coins", default=0), xp=Sum("xp", default=0))
    return {"coins": total["coins"], "xp": total["xp"]}


def _key(what: str, occ: Occurrence) -> str:
    return f"{what}:{occ.pk}:{occ.completions}"


def pay(work: Work, occ: Occurrence, effort: str) -> Amount:
    """For the date just finished, to whoever finished it. The database refuses the same payment twice."""
    amount: Amount = RULES["rewards"][effort]
    LedgerEntry.objects.create(
        person=work.people[work.actor], kind=Kind.REWARD, key=_key("reward", occ), occurrence_id=occ.pk, created_at=clock.now(), **amount
    )
    return dict(amount)


def spend(work: Work, item_id: str, price: int, request_id: str, use: bool) -> None:
    """For something the actor just bought. The database refuses to sell anyone the same thing twice."""
    LedgerEntry.objects.create(
        person=work.people[work.actor], kind=Kind.PURCHASE, key=f"purchase:{item_id}", coins=-price, xp=0, item_id=item_id,
        request_id=request_id, use=use, created_at=clock.now(),
    )  # fmt: skip


def level(xp: int) -> int:
    """Each level takes one more step of XP than the last: 0, 50, 150, 300, 500."""
    reached = 1
    while RULES["levelStep"] * reached * (reached + 1) // 2 <= xp:
        reached += 1
    return reached


def take_back(work: Work, occ: Occurrence) -> Amount:
    """Return exactly what finishing this date paid, from the person it paid.

    They may have left the space, or their account may be off, so this locks one
    person that `changing` would refuse. That is why it takes a date and nothing
    else: whom and how much come from the payment. Nobody is told who it was.
    """
    work.spaces[occ.space_id]
    payment = LedgerEntry.objects.filter(kind=Kind.REWARD, occurrence_id=occ.pk, key=_key("reward", occ))
    first = payment.first()
    if not first or not Person.objects.select_for_update(no_key=True).filter(pk=first.person_id).first():
        return dict(NOTHING)
    paid = payment.first()  # Again, now that nothing about this person can change.
    if not paid:
        return dict(NOTHING)
    LedgerEntry.objects.create(
        person_id=paid.person_id, kind=Kind.REVERSAL, key=_key("reversal", occ), occurrence_id=occ.pk, reverses=paid,
        coins=-paid.coins, xp=-paid.xp, created_at=clock.now(),
    )  # fmt: skip
    Person.objects.filter(pk=paid.person_id).update(rev=F("rev") + 1)
    return {"coins": paid.coins, "xp": paid.xp}
