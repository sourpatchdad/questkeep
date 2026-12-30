"""Print a link that makes one account. With --admin, that person looks after the server. This is how the first one starts."""

from typing import Any

from django.core.management.base import BaseCommand, CommandParser

from household import accounts


class Command(BaseCommand):
    help = __doc__

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--admin", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        link, _ = accounts.invite_from_the_command_line(options["admin"])
        self.stdout.write(f"{link}\nIt works once, for 7 days. Whoever opens it gets the account, so send it privately.")
