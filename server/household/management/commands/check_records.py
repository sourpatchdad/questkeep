"""Check that everything stored agrees with itself. Reads only. Fails when something does not."""

from typing import Any

from django.core.management.base import BaseCommand, CommandError
from django.db import connection, transaction

from household.check import problems


class Command(BaseCommand):
    help = __doc__

    def handle(self, *args: Any, **options: Any) -> None:
        # Everything as it was at one moment, even while people are using the app.
        with transaction.atomic(), connection.cursor() as cursor:
            cursor.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            found = problems()
        for line in found:
            self.stderr.write(line)
        if found:
            raise CommandError(f"{len(found)} {'thing does' if len(found) == 1 else 'things do'} not agree. Nothing was changed.")
        self.stdout.write("Everything stored agrees.")
