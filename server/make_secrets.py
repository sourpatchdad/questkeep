"""Make the secrets a new install needs, once. Existing ones are never read out, and replaced only when named.

Each service gets a folder with only what it uses, readable only by it. Run as
root by the `secrets` service. Takes the folder that holds the three folders.
`--replace` is for deploy/new-secrets.sh, which also tells the database.
`--put-back` is for deploy/signing-key.sh, and reads a saved secret from standard input.
"""

import argparse
import os
import re
import secrets
import sys
from collections.abc import Collection
from pathlib import Path

POSTGRES, APP = 999, 10001
FILES = {
    "owner-password": [("postgres", POSTGRES), ("migrate", APP)],
    "app-password": [("migrate", APP), ("web", APP)],
    "secret-key": [("migrate", APP), ("web", APP)],
}


def main(root: Path, replace: Collection[str] = (), saved: str | None = None) -> None:
    places = {name: [(root / folder / name, owner) for folder, owner in where] for name, where in FILES.items()}
    broken = [name for name, paths in places.items() if 0 < sum(p.exists() for p, _ in paths) < len(paths)]
    if broken and not replace:
        sys.exit(
            f"Missing from one service's folder but not another's: {', '.join(broken)}. Run deploy/new-secrets.sh {' '.join(broken)}. "
            "On a first install that was cut short, run docker compose down -v --remove-orphans and start again."
        )
    for name, paths in places.items():
        needed = name in broken or not any(p.exists() for p, _ in paths)
        # Putting one back leaves the others alone. The database would have to hear about a new password.
        if name not in replace and (saved or not needed):
            continue
        value, ready = saved or secrets.token_urlsafe(48), []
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
            new.replace(path)
        print(f"{'Put back' if saved else 'Made'} {name}.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("--replace", nargs="+", choices=FILES, default=[])
    # Only the key. The database holds the passwords too, so an old copy of one would lock the server out.
    parser.add_argument("--put-back", choices=["secret-key"])
    asked = parser.parse_args()
    if asked.put_back:
        copy = sys.stdin.read().strip()
        if not re.fullmatch(r"[\w-]{64}", copy, re.ASCII):
            sys.exit("That is not a whole signing key. Nothing was changed.")
        main(asked.root, [asked.put_back], copy)
    else:
        main(asked.root, asked.replace)
