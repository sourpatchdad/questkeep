#!/bin/bash
# Practice the upgrade and the way back in docs/DEPLOY.md: bash rehearse-upgrade.sh <an older commit or tag>
# It DELETES the install it runs against. Only for a throwaway one, which you confirm with QUESTKEEP_REHEARSE=delete-everything.
set -euo pipefail
cd "$(dirname "$0")"
fail() { echo "FAILED: $1" >&2; exit 1; }
[ "${QUESTKEEP_REHEARSE:-}" = delete-everything ] || fail "this deletes the install. Read the top of the file."
new_folder=$PWD
old_commit=$(git rev-parse --short "${1:?Name an older commit or tag.}^{commit}")
new_commit=$(git describe --tags --always --dirty)
[ -z "$(docker compose ps -aq)" ] || fail "something is already running under this name."

kept=$(mktemp -d)
trap 'rm -rf "$kept"' EXIT
mkdir "$kept/old"
git -C .. archive "$old_commit" | tar -x -C "$kept/old"
old_folder=$kept/old/deploy

same() { [ -n "$2" ] && [ "$2" = "$3" ] || fail "$1. Wanted '$3', got '$2'."; echo "ok: $1"; }
sql() { docker compose exec -T postgres psql -U questkeep -d "${2:-questkeep}" -v ON_ERROR_STOP=1 -qAt -c "$1" </dev/null; }
names() { sql "SELECT coalesce(string_agg(username, ',' ORDER BY username), 'nobody') FROM household_person" "${1:-questkeep}"; }
coins() { sql "SELECT coalesce(sum(coins), 0) FROM household_ledgerentry"; }
steps() { sql "SELECT count(*) FROM django_migrations WHERE app = 'household'"; }
runs() { docker inspect -f '{{.Config.Image}}' "$(docker compose ps -q web)"; }
answers() { docker compose exec -T web python -c "import urllib.request as r; print(r.urlopen('http://127.0.0.1:8080/readyz').status)" </dev/null 2>/dev/null || echo no; }
agrees() { docker compose exec -T web python manage.py check_records </dev/null || true; }
person() {
  docker compose exec -T -e "NAME=$1" web python manage.py shell --verbosity 0 <<'PYTHON'
import os
from uuid import uuid4
from household import tasks
from household.models import Membership, Person, Space
from rules.shapes import TaskDraft
me = Person.objects.create(username=os.environ["NAME"], name="Made up", timezone="UTC")
home = Space.objects.create(name="Mine", kind="personal", personal_for=me)
Membership.objects.create(space=home, person=me, role="owner")
draft = TaskDraft.model_validate({"title": "Walk", "notes": "", "listId": None, "dueDate": "2027-01-05", "dueTime": None, "timezone": "UTC",
    "reminder": None, "priority": 0, "tags": [], "assigneeId": None, "effort": "medium", "subtasks": [], "recurrence": None})
tasks.create(me.pk, home.pk, uuid4(), draft, tasks.Shown("2027-01-05", None))
tasks.finish(me.pk, home.task_set.get().dates.get().pk, 1)
PYTHON
}

cd "$old_folder"
export QUESTKEEP_VERSION=$old_commit
docker compose up -d --build --wait --wait-timeout 300
person before
same "the older version runs" "$(runs) $(answers) $(names) $(coins)" "questkeep-server:$old_commit 200 before 10"
old_steps=$(steps)
sh ./backup.sh >"$kept/before-upgrade.dump"

cd "$new_folder"
export QUESTKEEP_VERSION=$new_commit
docker compose up -d --build --wait --wait-timeout 300
same "the new version runs on the same data" "$(runs) $(answers) $(names) $(coins)" "questkeep-server:$new_commit 200 before 10"
same "everything agrees after the upgrade" "$(agrees)" "Everything stored agrees."
[ "$(steps)" -gt "$old_steps" ] && echo "ok: the database changed with it" || echo "note: these two versions have the same database"
person after

if sh "$old_folder/restore.sh" </dev/null >/dev/null 2>&1; then fail "an empty backup was accepted."; fi
# The way back: the older files and image, and the backup from before the upgrade.
cd "$old_folder"
export QUESTKEEP_VERSION=$old_commit
docker compose rm -sf web migrate </dev/null
sh ./restore.sh <"$kept/before-upgrade.dump"
same "the older version runs again" "$(runs) $(answers) $(names) $(coins)" "questkeep-server:$old_commit 200 before 10"
same "with its own database" "$(steps)" "$old_steps"
same "everything agrees after going back" "$(agrees)" "Everything stored agrees."
aside=$(sql "SELECT datname FROM pg_database WHERE datname LIKE 'questkeep_before_%'")
same "what was saved after the upgrade is set aside" "$(names "$aside")" "after,before"

# The next try has to work as well.
cd "$new_folder"
export QUESTKEEP_VERSION=$new_commit
docker compose up -d --wait --wait-timeout 300
same "a second upgrade works" "$(runs) $(answers) $(names) $(coins)" "questkeep-server:$new_commit 200 before 10"
same "and everything agrees" "$(agrees)" "Everything stored agrees."
echo "The upgrade and the way back worked."
