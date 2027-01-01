#!/bin/bash
# Practice the upgrade and the way back in docs/DEPLOY.md: bash rehearse-upgrade.sh <an older commit or tag>
# It makes a throwaway install with a name, a folder, and settings of its own, and removes it at the end. It reads no
# settings of yours and stops if anything with its name is already there. It uses port 18090, or QUESTKEEP_REHEARSE_PORT.
set -euo pipefail
cd "$(dirname "$0")"
fail() { echo "FAILED: $1" >&2; exit 1; }
port=${QUESTKEEP_REHEARSE_PORT:-18090}
run=${QUESTKEEP_RUN:-rehearse-upgrade}
project=questkeep-rehearse-upgrade
# Nothing from this terminal counts, so each step works only if the settings file is enough.
unset ${!QUESTKEEP_@} ${!COMPOSE_@} MSYS_NO_PATHCONV MSYS2_ARG_CONV_EXCL
old_commit=$(git rev-parse "${1:?Name an older commit or tag.}^{commit}")
new_commit=$(git rev-parse HEAD)
git diff --quiet HEAD || fail "this practices with what is committed, and you have changes that are not."

there=$(docker ps -aq --filter "label=com.docker.compose.project=$project"; docker volume ls -q --filter "name=^${project}_"; docker network ls -q --filter "name=^${project}_")
[ -z "$there" ] || fail "something named $project is already there. If it is left from a rehearsal that was cut off, remove it with: docker compose -p $project down -v"

# A step of its own, so the script stops here when there is no room for one. Only this folder is ever removed.
made=$(mktemp -d)
# On Windows, a path that both bash and Docker understand.
kept=$(cd "$made" && { pwd -W 2>/dev/null || pwd; })
ours=
cleanup() {
  code=$?
  set +e
  if [ -n "$ours" ]; then
    docker compose down -v >/dev/null 2>&1 || echo "Not everything was removed. Do it with: docker compose -p $project down -v" >&2
    for version in $ours; do docker image rm "questkeep-server:$version" >/dev/null 2>&1; done
  fi
  cd /
  rm -rf "$made"
  exit "$code"
}
trap cleanup EXIT
git clone -q --shared --no-checkout -c core.autocrlf=false "$(git rev-parse --show-toplevel)" "$kept/install"
cat >"$kept/labels.yml" <<LABELS
x-labels: &labels { dev.disposable: "1", dev.project: questkeep, dev.run: "$run" }
services:
  secrets: { labels: *labels, build: { labels: *labels } }
  migrate: { labels: *labels, build: { labels: *labels } }
  web: { labels: *labels, build: { labels: *labels } }
  postgres: { labels: *labels }
networks: { data: { labels: *labels }, front: { labels: *labels } }
volumes: { database: { labels: *labels }, postgres-secrets: { labels: *labels }, migrate-secrets: { labels: *labels }, web-secrets: { labels: *labels } }
LABELS
export COMPOSE_PROJECT_NAME=$project COMPOSE_ENV_FILES=$kept/settings.txt

# Check out a version and name it in the settings, which are the only place that holds it.
switch_to() {
  git -C "$kept/install" checkout -q "$1"
  cd "$kept/install/deploy"
  version=rehearse-$(git describe --tags --always --dirty)
  cat >"$kept/settings.txt" <<SETTINGS
COMPOSE_PATH_SEPARATOR=:
COMPOSE_FILE=compose.yml:../../labels.yml
QUESTKEEP_PUBLIC_URL=http://localhost:$port
QUESTKEEP_PORT=$port
QUESTKEEP_VERSION=$version
SETTINGS
  same "the settings name $version" "$(docker compose config --images | grep questkeep-server | sort -u)" "questkeep-server:$version"
}
same() { [ -n "$2" ] && [ "$2" = "$3" ] || fail "$1. Wanted '$3', got '$2'."; echo "ok: $1"; }
sql() { docker compose exec -T postgres psql -U questkeep -d "${2:-questkeep}" -v ON_ERROR_STOP=1 -qAt -c "$1" </dev/null; }
names() { sql "SELECT coalesce(string_agg(username, ',' ORDER BY username), 'nobody') FROM household_person" "${1:-questkeep}"; }
coins() { sql "SELECT coalesce(sum(coins), 0) FROM household_ledgerentry"; }
steps() { sql "SELECT count(*) FROM django_migrations WHERE app = 'household'"; }
runs() { docker inspect -f '{{.Config.Image}}' "$(docker compose ps -q web)" | cut -d: -f2; }
answers() { docker compose exec -T web python -c "import urllib.request as r; print(r.urlopen('http://127.0.0.1:8080/readyz').status)" </dev/null 2>/dev/null || echo no; }
agrees() { docker compose exec -T web python manage.py check_records </dev/null || true; }
now() { echo "$(runs) $(answers) $(names) $(coins)"; }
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
# A terminal of its own, which knows only what the settings file says.
restore() { bash -c 'sh ./restore.sh' <"$1"; }

switch_to "$old_commit"
old=$version
ours=$old
docker compose up -d --build --wait --wait-timeout 300
person before
same "the older version runs" "$(now)" "$old 200 before 10"
old_steps=$(steps)

switch_to "$new_commit"
new=$version
[ "$new" != "$old" ] || fail "these are the same version."
ours="$old $new"
docker compose build
same "the older version still runs after the build" "$(runs) $(answers)" "$old 200"
person meanwhile
docker compose stop web
sh ./backup.sh >"$kept/upgrade.dump"
docker compose up -d --wait --wait-timeout 300
same "the new version runs on the same data" "$(now)" "$new 200 before,meanwhile 20"
same "the image knows its version" "$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.version"}}' "questkeep-server:$new")" "$new"
same "everything agrees after the upgrade" "$(agrees)" "Everything stored agrees."
if [ "$(steps)" -gt "$old_steps" ]; then echo "ok: the database changed with it"; else echo "note: these two versions have the same database"; fi
person after

switch_to "$old_commit"
if [ "${OSTYPE:-}" = msys ] && ! grep -q MSYS2_ARG_CONV_EXCL one-at-a-time.sh; then
  echo "note: the older scripts do not work in Git Bash by themselves, so they get help here"
  help=(env "MSYS2_ARG_CONV_EXCL=*")
fi
docker compose rm -sf web migrate </dev/null
"${help[@]:-env}" bash -c 'sh ./restore.sh' <"$kept/upgrade.dump"
same "the older version runs again, with what was saved during the build" "$(now)" "$old 200 before,meanwhile 20"
same "with its own database" "$(steps)" "$old_steps"
same "everything agrees after going back" "$(agrees)" "Everything stored agrees."
aside=$(sql "SELECT datname FROM pg_database WHERE datname LIKE 'questkeep_before_%'")
same "what was saved after the upgrade is set aside" "$(names "$aside")" "after,before,meanwhile"
docker compose up -d --wait --wait-timeout 300
same "starting it again does not upgrade it" "$(now) $(steps)" "$old 200 before,meanwhile 20 $old_steps"

# The next try has to work as well.
switch_to "$new_commit"
docker compose up -d --wait --wait-timeout 300
same "a second upgrade works" "$(now)" "$new 200 before,meanwhile 20"
same "and everything agrees" "$(agrees)" "Everything stored agrees."

# A restore that fails with the server removed, as it is on the way back.
docker compose rm -sf web migrate </dev/null
head -c 3000 "$kept/upgrade.dump" >"$kept/cut.dump"
if restore "$kept/cut.dump" >"$kept/said.txt" 2>&1; then fail "half a backup was accepted."; fi
same "a failed restore says what not to do" "$(grep -c "The server is not running\|do not run docker compose up" "$kept/said.txt")" "2"
same "and does not start the server" "$(docker compose ps -aq web | wc -l | tr -d ' ')" "0"
same "and leaves no private copy" "$(docker compose exec -T postgres sh -c 'ls /tmp/questkeep-restore 2>/dev/null; echo none' </dev/null)" "none"
restore "$kept/upgrade.dump"
same "the same restore works with the whole backup" "$(now)" "$new 200 before,meanwhile 20"
echo "The upgrade and the way back worked."
