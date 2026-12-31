"""Settings for `serve.py`: a server for the browser tests, which must never look after real data."""

import os

os.environ.setdefault("QUESTKEEP_PUBLIC_URL", f"http://localhost:{os.environ.get('QUESTKEEP_TEST_PORT', '5183')}")

from tests.settings import *  # noqa: F403

DATABASES["default"] |= {"NAME": os.environ.get("QUESTKEEP_TEST_NAME", "questkeep_browser"), "CONN_MAX_AGE": 0}  # noqa: F405
LOGGING["loggers"] |= {"django.server": {"level": "WARNING"}}  # noqa: F405
MIDDLEWARE = ["tests.serve.controls", *MIDDLEWARE]  # noqa: F405
