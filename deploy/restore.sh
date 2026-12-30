#!/bin/sh
# Replace the database with a backup read from standard input. docs/BACKUP.md has the full command.
#
# Nothing starts until the whole backup has arrived, because a pipe cannot tell this script that the step before it
# failed. The backup is then loaded and upgraded beside the current data. Only when that has worked do the two trade
# places, so a wrong key, a damaged file, or a failed upgrade leaves everything as it was. The old data is kept.
set -eu
cd "$(dirname "$0")"
. ./one-at-a-time.sh
new=questkeep_restoring
old=questkeep_before_$(date -u +%Y%m%d_%H%M%S)
arrived=/tmp/questkeep-restore
stopped=
trading=

db() { docker compose exec -T postgres "$@"; }
sql() { db psql -U questkeep -d "$1" -v ON_ERROR_STOP=1 -qAt -c "$2" </dev/null; }
job() { docker compose run --rm -T --no-deps -e QUESTKEEP_DB_NAME="$new" migrate "$@" </dev/null; }
web_answers() {
  if [ -n "$(docker compose ps -aq web </dev/null)" ]; then docker compose start web </dev/null; else docker compose up -d </dev/null; fi
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30; do
    docker compose exec -T web python -c "import urllib.request as r; r.urlopen('http://127.0.0.1:8080/readyz', timeout=3)" </dev/null && return
    sleep 1
  done
  return 1
}
finish() {
  code=$?
  wind_down
  # Without this database the trade can no longer happen, so the answer below stays true.
  db dropdb -U questkeep --if-exists --force "$new" </dev/null >/dev/null 2>&1
  db rm -f "$arrived" </dev/null >/dev/null 2>&1
  replaced=no
  [ -z "$trading" ] || replaced=$(sql postgres "SELECT CASE WHEN EXISTS (SELECT FROM pg_database WHERE datname = '$old') THEN 'yes' ELSE 'no' END" 2>/dev/null)
  # Before any message, because whoever would read it may have been cut off.
  running=yes
  [ -z "$stopped" ] || web_answers >/dev/null 2>&1 || running=no
  done_here
  case "$replaced" in
    yes)
      echo "Restored. The data from before is still there, as $old. When you are sure, remove it with:"
      echo "  docker compose exec postgres dropdb -U questkeep $old"
      ;;
    no)
      echo "The restore did not finish. The current data was not replaced." >&2
      [ "$code" -ne 0 ] || code=1
      ;;
    *)
      echo "The database stopped answering, so it is not known whether the data was replaced. Once it runs, look for $old in:" >&2
      echo "  docker compose exec postgres psql -U questkeep -l" >&2
      code=1
      ;;
  esac
  if [ "$running" = no ]; then
    echo "The server is not running. Find out why, then start it with: docker compose up -d" >&2
    [ "$code" -ne 0 ] || code=1
  fi
  exit "$code"
}
begin "a restore"

db sh -c "umask 077; cat >$arrived"
if [ "$(db tail -c 26 "$arrived" </dev/null | tr -d '\0')" != questkeep-backup-complete ]; then
  echo "This is not a whole Questkeep backup. Check the key, the file, and any message above." >&2
  exit 1
fi
db dropdb -U questkeep --if-exists --force "$new" </dev/null
db createdb -U questkeep "$new" </dev/null
db pg_restore -U questkeep -d "$new" --no-owner --no-acl --exit-on-error --single-transaction "$arrived" </dev/null
sql "$new" "SELECT 'The backup is a Questkeep database.' FROM household_serverstate"
job
job python manage.py after_restore

stopped=yes
docker compose stop web </dev/null
trading=yes
sql postgres "BEGIN; ALTER DATABASE questkeep RENAME TO $old; ALTER DATABASE $new RENAME TO questkeep; REVOKE CONNECT ON DATABASE $old FROM PUBLIC, questkeep_app; COMMIT;"
