"""Print a link with which one person can choose a new password. For when no admin can sign in."""

from typing import Any

from django.core.management.base import BaseCommand, CommandError, CommandParser

from household import accounts
from rules.errors import Refused


class Command(BaseCommand):
    help = __doc__

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("username")

    def handle(self, *args: Any, **options: Any) -> None:
        try:
            link, _ = accounts.recovery_link_from_the_command_line(options["username"])
        except Refused as e:
            raise CommandError(e.message) from None
        self.stdout.write(f"{link}\nIt works once, for 1 hour. Whoever opens it gets the account, so send it privately.")
