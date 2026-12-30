"""Slowing down whoever is guessing. It never locks an account for good, so nobody can lock someone else out for long."""

from datetime import timedelta
from ipaddress import IPv4Address, IPv6Address, ip_address, ip_network

from django.conf import settings
from django.db import connection
from django.http import HttpRequest
from django.utils import timezone
from django.utils.crypto import salted_hmac

from rules.errors import Refused

from .models import Tries

WAIT = timedelta(minutes=15)
PER_USERNAME, PER_ADDRESS = 5, 20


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
    return str(ip_network((at, 64), strict=False)) if isinstance(at, IPv6Address) else str(at)


def _key(kind: str, value: str) -> str:
    return salted_hmac(f"questkeep.tries.{kind}", value, algorithm="sha256").hexdigest()


def _count(key: str, limit: int) -> None:
    """Counted before the answer is known, so many guesses at once cannot all slip in under the limit."""
    now = timezone.now()
    with connection.cursor() as cursor:
        cursor.execute(
            """
            INSERT INTO household_tries AS t (key, count, until) VALUES (%(key)s, 1, %(until)s)
            ON CONFLICT (key) DO UPDATE SET count = CASE WHEN t.until <= %(now)s THEN 1 ELSE t.count + 1 END, until = excluded.until
            WHERE t.until <= %(now)s OR t.count < %(limit)s
            """,
            {"key": key, "until": now + WAIT, "now": now, "limit": limit},
        )
        if not cursor.rowcount:
            raise Refused("slow-down", "Too many tries. Wait 15 minutes, then try again.")


def count_address(request: HttpRequest) -> None:
    _count(_key("address", address(request)), PER_ADDRESS)


def count_username(username: str) -> None:
    _count(_key("username", username), PER_USERNAME)


def it_was_fine(request: HttpRequest, username: str | None = None) -> None:
    """Take back the try just counted. Tries by others at the same address stay, and so do tries at other usernames."""
    with connection.cursor() as cursor:
        cursor.execute("UPDATE household_tries SET count = count - 1 WHERE key = %s AND count > 0", [_key("address", address(request))])
    if username is not None:
        forget_username(username)


def forget_username(username: str) -> None:
    Tries.objects.filter(key=_key("username", username)).delete()
