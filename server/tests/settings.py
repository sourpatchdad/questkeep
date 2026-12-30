"""The real settings, with made-up secrets and a throwaway database."""

import os
import tempfile
from pathlib import Path

_folder = Path(tempfile.mkdtemp(prefix="questkeep-tests-"))
for _name, _value in {
    "QUESTKEEP_SECRET_KEY": "made-up-key-for-tests-only-" * 3,
    "QUESTKEEP_DB_PASSWORD": os.environ.get("QUESTKEEP_TEST_DB_PASSWORD", "made-up"),
}.items():
    (_folder / _name).write_text(_value, encoding="utf-8")
    os.environ[f"{_name}_FILE"] = str(_folder / _name)
os.environ.setdefault("QUESTKEEP_DB_USER", "postgres")
# By number. Windows tries `localhost` over IPv6 first and waits two seconds for each refusal.
os.environ.setdefault("QUESTKEEP_DB_HOST", "127.0.0.1")

from questkeep.settings import *  # noqa: E402, F403

# Parts of the suite can run at the same time when each names its own database.
DATABASES["default"]["TEST"] = {"NAME": f"test_questkeep{os.environ.get('QUESTKEEP_TEST_PART', '')}"}  # noqa: F405
