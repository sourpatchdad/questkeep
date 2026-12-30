#!/bin/sh
# Replace the database with a backup read from standard input: age -d -i key.txt file | sh deploy/restore.sh
#
# The backup is loaded and upgraded beside the current data. Only when that has worked do the two trade places,
# so a wrong key, a damaged file, or a failed upgrade leaves everything as it was. The old data is kept.
set -eu
cd "$(dirname "$0")"
new=questkeep_restoring
old=questkeep_before_$(date -u +%Y%m%d_%H%M%S)

db() { docker compose exec -T postgres "$@"; }
sql() { db psql -U questkeep -d "$1" -v ON_ERROR_STOP=1 -qAt -c "$2" </dev/null; }
job() { docker compose run --rm -T --no-deps -e QUESTKEEP_DB_NAME="$new" migrate "$@" </dev/null; }
clean_up() {
  code=$?
  [ "$code" -eq 0 ] || echo "The restore did not finish. The current data was not replaced." >&2
  db dropdb -U questkeep --if-exists "$new" </dev/null >/dev/null 2>&1 || true
  docker compose start web </dev/null >/dev/null 2>&1 || true
  exit "$code"
}
trap clean_up EXIT

db dropdb -U questkeep --if-exists "$new" </dev/null
db createdb -U questkeep "$new" </dev/null
db pg_restore -U questkeep -d "$new" --no-owner --no-acl --exit-on-error --single-transaction
sql "$new" "SELECT 'The backup is a Questkeep database.' FROM household_serverstate"
job
job python manage.py after_restore

docker compose stop web </dev/null
sql postgres "BEGIN; ALTER DATABASE questkeep RENAME TO $old; ALTER DATABASE $new RENAME TO questkeep; COMMIT;"
docker compose start web </dev/null
trap - EXIT
echo "Restored. The data from before is still there, as $old. When you are sure, remove it with:"
echo "  docker compose exec postgres dropdb -U questkeep $old"
