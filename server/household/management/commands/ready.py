"""Stop here if the database is not ready for this version, so the app never runs on an older schema."""

from typing import Any

from django.core.management.base import BaseCommand, CommandError

from questkeep.health import schema_is_current


class Command(BaseCommand):
    help = __doc__
    requires_system_checks = ()

    def handle(self, *args: Any, **options: Any) -> None:
        if not schema_is_current():
            raise CommandError("The database is waiting for an upgrade. Run the migrate service first.")
