"""Make the secrets a new install needs, once. Existing ones are never read out or replaced.

Each service gets a folder with only what it uses, readable only by it. Run as
root by the `secrets` service. Takes the folder that holds the three folders.
"""

import os
import secrets
import sys
from pathlib import Path

POSTGRES, APP = 999, 10001
FILES = {
    "owner-password": [("postgres", POSTGRES), ("migrate", APP)],
    "app-password": [("migrate", APP), ("web", APP)],
    "secret-key": [("migrate", APP), ("web", APP)],
}


def main(root: Path) -> None:
    for name, places in FILES.items():
        paths = [(root / folder / name, owner) for folder, owner in places]
        there = [p for p, _ in paths if p.exists()]
        if there and len(there) < len(paths):
            sys.exit(
                f"{name} is missing from one service's folder but not another's. Restore the secrets from your backup. "
                "On a first install that was cut short, remove the volumes and start again."
            )
        if there:
            continue
        value, ready = secrets.token_urlsafe(48), []
        for path, owner in paths:
            # Under another name until it is whole, so a start cut short never leaves half a secret in place.
            new = path.with_name(f"{path.name}.new")
            path.parent.mkdir(parents=True, exist_ok=True)
            new.unlink(missing_ok=True)
            new.touch(mode=0o600)
            new.write_text(value, encoding="utf-8")
            new.chmod(0o400)
            if hasattr(os, "chown") and os.geteuid() == 0:
                os.chown(new, owner, owner)
            ready.append((new, path))
        for new, path in ready:
            new.rename(path)
        print(f"Made {name}.")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
