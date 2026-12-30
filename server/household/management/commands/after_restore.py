"""Finish a restore. Every device sees a new epoch and loads everything again. deploy/restore.sh runs this."""

import uuid
from typing import Any

from django.core.management.base import BaseCommand

from household.models import ServerState


class Command(BaseCommand):
    help = __doc__

    def handle(self, *args: Any, **options: Any) -> None:
        ServerState.objects.update_or_create(pk=1, defaults={"epoch": uuid.uuid4()})
        self.stdout.write("Every device will load the restored data.")
