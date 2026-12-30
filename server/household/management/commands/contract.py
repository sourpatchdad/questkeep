"""Write contracts/openapi.json, which the app's types will come from."""

import json
from pathlib import Path
from typing import Any

from django.core.management.base import BaseCommand

from questkeep.api import api
from rules.contracts import FOLDER

FILE: Path = FOLDER / "openapi.json"


def text() -> str:
    return json.dumps(api.get_openapi_schema(path_prefix="/api/"), indent=2, sort_keys=True) + "\n"


class Command(BaseCommand):
    help = __doc__
    requires_system_checks = ()

    def handle(self, *args: Any, **options: Any) -> None:
        FILE.write_text(text(), encoding="utf-8", newline="\n")
