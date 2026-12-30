import logging
import sys
import traceback
from pathlib import Path

bind = "0.0.0.0:8080"
workers = 2
threads = 4
timeout = 30
# No line per request. A request too broken to read still leaves a warning, without its content.
accesslog = None
worker_tmp_dir = "/dev/shm"  # noqa: S108
control_socket_disable = True


def _quiet(record: logging.LogRecord) -> bool:
    """A broken request can have anything in it, a password too. Keep who sent it and what kind of trouble it was."""
    said, trouble = record.getMessage(), sys.exception()
    if said.startswith(("Invalid request from ip=", "Error handling request")):
        steps = traceback.extract_tb(trouble.__traceback__)[-6:] if trouble and record.exc_info else []
        place = " at " + " > ".join(f"{Path(s.filename).name}:{s.lineno}" for s in steps) if steps else ""
        start = said.partition(": ")[0] if said.startswith("Invalid") else "Error handling request"
        record.msg, record.args = f"{start}: {type(trouble).__name__}{place}", ()
        record.exc_info = record.exc_text = None
    return True


logging.getLogger("gunicorn.error").addFilter(_quiet)
