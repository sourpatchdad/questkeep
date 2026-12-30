"""Finish a restore: everybody signs in again, old links stop working, and devices load everything again. deploy/restore.sh runs this."""

import uuid
from typing import Any

from django.core.management.base import BaseCommand, CommandError
from django.db import connection
from django.db.migrations.loader import MigrationLoader

from household import accounts
from household.models import ServerState


class Command(BaseCommand):
    help = __doc__

    def handle(self, *args: Any, **options: Any) -> None:
        loader = MigrationLoader(connection)
        if unknown := loader.applied_migrations.keys() - loader.disk_migrations.keys():
            newest = ", ".join(sorted(".".join(m) for m in unknown))
            raise CommandError(f"This backup is from a newer version of Questkeep. Install that version first. Unknown here: {newest}.")
        accounts.after_restore()
        ServerState.objects.update_or_create(pk=1, defaults={"epoch": uuid.uuid4()})
        self.stdout.write("Everybody signs in again. Every device will load the restored data.")
