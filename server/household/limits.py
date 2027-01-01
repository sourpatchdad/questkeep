"""Slowing down whoever is guessing.

Tries count for one username from one address, for one address, and more loosely
for one username from everywhere. So a guesser elsewhere does not keep the person
out. Every count ends 15 minutes after it began, whatever is tried meanwhile.
"""

from datetime import timedelta
from ipaddress import IPv4Address, IPv6Address, ip_address, ip_network
from uuid import UUID

from django.conf import settings
from django.db import connection, transaction
from django.db.models import F
from django.http import HttpRequest
from django.utils import timezone
from django.utils.crypto import salted_hmac

from rules.errors import Refused

from .models import Tries

WAIT = timedelta(minutes=15)
PER_BOTH, PER_ADDRESS, PER_USERNAME = 5, 20, 50
# Tailscale gives each device one address in here, and many devices can share a block.
ONE_EACH = ip_network("fd7a:115c:a1e0::/48")
HOUR, INVITATIONS = timedelta(hours=1), 30


def _plain(text: str) -> IPv4Address | IPv6Address:
    """An IPv4 address can also arrive written as an IPv6 one."""
    at = ip_address(text.strip())
    return (at.ipv4_mapped or at) if isinstance(at, IPv6Address) else at


def address(request: HttpRequest) -> str:
    """Where a request came from. What a proxy says about that counts only if we were told to trust the proxy."""
    at = _plain(request.META["REMOTE_ADDR"])
    for hop in reversed(request.headers.get("X-Forwarded-For", "").split(",")):
        if not any(at in network for network in settings.TRUSTED_PROXIES):
            break
        try:
            at = _plain(hop)
        except ValueError:
            break
    # One home or phone has a whole block of IPv6 addresses to pick from.
    return str(ip_network((at, 64), strict=False)) if isinstance(at, IPv6Address) and at not in ONE_EACH else str(at)


def _key(kind: str, value: str) -> str:
    return salted_hmac(f"questkeep.tries.{kind}", value, algorithm="sha256").hexdigest()


def _keys(request: HttpRequest, username: str | None) -> list[tuple[str, int]]:
    """What a try counts toward, always in this order, so two at once can wait for each other but never deadlock."""
    at = address(request)
    whole = [(_key("address", at), PER_ADDRESS)]
    return (
        whole if username is None else [(_key("both", f"{username}\n{at}"), PER_BOTH), (_key("username", username), PER_USERNAME), *whole]
    )


def count(request: HttpRequest, username: str | None = None) -> None:
    """Counted before the answer is known, so many guesses at once cannot all slip in under the limit. A refused try counts nowhere."""
    if not _room(_keys(request, username), WAIT):
        raise Refused("slow-down", "Too many tries. Wait 15 minutes, then try again.")


def count_invitation(person: UUID) -> None:
    """Not "slow-down", because the app would then keep asking by itself for an hour."""
    if not _room([(_key("invitation", str(person)), INVITATIONS)], HOUR):
        raise Refused("conflict", "You sent many invitations. Wait an hour, then try again.")


def _room(keys: list[tuple[str, int]], wait: timedelta) -> bool:
    now = timezone.now()
    with transaction.atomic(), connection.cursor() as cursor:
        for key, limit in keys:
            cursor.execute(
                """
                INSERT INTO household_tries AS t (key, count, until) VALUES (%(key)s, 1, %(until)s)
                ON CONFLICT (key) DO UPDATE SET
                    count = CASE WHEN t.until <= %(now)s THEN 1 ELSE t.count + 1 END,
                    until = CASE WHEN t.until <= %(now)s THEN excluded.until ELSE t.until END
                WHERE t.until <= %(now)s OR t.count < %(limit)s
                """,
                {"key": key, "until": now + wait, "now": now, "limit": limit},
            )
            if not cursor.rowcount:
                transaction.set_rollback(True)
                return False
    return True


def it_was_fine(request: HttpRequest, username: str | None = None) -> None:
    """Take back the try just counted, and start this person's count here again. Tries by others stay."""
    keys = [key for key, _ in _keys(request, username)]
    if username is not None:
        Tries.objects.filter(key=keys.pop(0)).delete()
    for key in keys:
        Tries.objects.filter(key=key, count__gt=0).update(count=F("count") - 1)


def forget(request: HttpRequest, username: str) -> None:
    """Someone with a recovery link is that person, so every wait on their name ends."""
    Tries.objects.filter(key__in=[key for key, _ in _keys(request, username)[:2]]).delete()
