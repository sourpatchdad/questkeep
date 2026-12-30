#!/bin/sh
# Replace the database with a backup read from standard input. docs/BACKUP.md has the full command.
#
# The backup is loaded and upgraded beside the current data. Only when that has worked do the two trade places,
# so a wrong key, a damaged file, or a failed upgrade leaves everything as it was. The old data is kept.
set -eu
cd "$(dirname "$0")"
new=questkeep_restoring
old=questkeep_before_$(date -u +%Y%m%d_%H%M%S)
traded=

db() { docker compose exec -T postgres "$@"; }
sql() { db psql -U questkeep -d "$1" -v ON_ERROR_STOP=1 -qAt -c "$2" </dev/null; }
job() { docker compose run --rm -T --no-deps -e QUESTKEEP_DB_NAME="$new" migrate "$@" </dev/null; }
start_web() {
  if [ -n "$(docker compose ps -aq web </dev/null)" ]; then docker compose start web </dev/null; else docker compose up -d </dev/null; fi
}
finish() {
  code=$?
  trap '' INT TERM HUP
  trap - EXIT
  # The answer comes from the database, because a signal can land between the trade and the next line.
  if [ -z "$traded" ] && [ "$(sql postgres "SELECT 1 FROM pg_database WHERE datname = '$old'" 2>/dev/null || true)" = 1 ]; then traded=yes; fi
  if [ -n "$traded" ]; then
    echo "Restored. The data from before is still there, as $old. When you are sure, remove it with:"
    echo "  docker compose exec postgres dropdb -U questkeep $old"
  else
    echo "The restore did not finish. The current data was not replaced." >&2
    db dropdb -U questkeep --if-exists --force "$new" </dev/null >/dev/null 2>&1 || true
  fi
  if ! start_web; then
    echo "The server is not running. Find out why, then start it with: docker compose up -d" >&2
    [ "$code" -ne 0 ] || code=1
  fi
  exit "$code"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

db dropdb -U questkeep --if-exists "$new" </dev/null
db createdb -U questkeep "$new" </dev/null
db pg_restore -U questkeep -d "$new" --no-owner --no-acl --exit-on-error --single-transaction
sql "$new" "SELECT 'The backup is a Questkeep database.' FROM household_serverstate"
job
job python manage.py after_restore

docker compose stop web </dev/null
sql postgres "BEGIN; ALTER DATABASE questkeep RENAME TO $old; ALTER DATABASE $new RENAME TO questkeep; REVOKE CONNECT ON DATABASE $old FROM PUBLIC, questkeep_app; COMMIT;"
traded=yes
