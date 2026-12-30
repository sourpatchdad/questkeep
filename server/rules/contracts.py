"""The facts the app and the server share, read from contracts/ and never retyped here."""

import json
import os
from pathlib import Path
from typing import Any

FOLDER = Path(os.environ.get("QUESTKEEP_CONTRACTS") or Path(__file__).resolve().parents[2] / "contracts")

RULES: dict[str, Any] = json.loads((FOLDER / "rules.json").read_text(encoding="utf-8"))
CATALOG: dict[str, Any] = json.loads((FOLDER / "catalog.json").read_text(encoding="utf-8"))
