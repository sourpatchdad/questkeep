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
was_up=

db() { docker compose exec -T postgres "$@"; }
sql() { apart docker compose exec -T postgres psql -U questkeep -d "$1" -v ON_ERROR_STOP=1 -qAt -c "$2" </dev/null; }
job() { docker compose run --rm -T --no-deps -e QUESTKEEP_DB_NAME="$new" migrate "$@" </dev/null; }
finish() {
  code=$?
  wind_down
  # Without this database the trade can no longer happen, so a no below stays true.
  cleaned=
  apart docker compose exec -T postgres dropdb -U questkeep --if-exists --force "$new" </dev/null >/dev/null 2>&1 && cleaned=yes
  replaced=no
  [ -z "$trading" ] || replaced=$(sql postgres "SELECT CASE WHEN EXISTS (SELECT FROM pg_database WHERE datname = '$old') THEN 'yes' ELSE 'no' END" 2>/dev/null)
  [ -z "$trading" ] || [ "$replaced" != no ] || [ -n "$cleaned" ] || replaced=unknown
  apart docker compose exec -T postgres rm -f "$arrived" </dev/null >/dev/null 2>&1 || cleaned=
  # Before any message, because whoever would read it may have been cut off.
  # Data that was not replaced may be newer than this version, so a server that was down before stays down.
  running=yes
  if [ -n "$stopped" ] && { [ "$replaced" = yes ] || [ -n "$was_up" ]; }; then
    web_answers >/dev/null 2>&1 || running=no
  elif [ "$replaced" != yes ]; then
    web_is_up || running=no
  fi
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
  if [ -z "$cleaned" ]; then
    echo "A private copy of the backup may still be in the database container. The next restore removes it, or do it now with:" >&2
    echo "  docker compose exec postgres sh -c 'rm -f $arrived; dropdb -U questkeep --if-exists $new'" >&2
  fi
  if [ "$running" = no ]; then
    if [ "$replaced" = yes ]; then
      echo "The server is not running. Find out why, then start it with: docker compose up -d" >&2
    else
      echo "The server is not running. Once the cause above is fixed, run this restore again. It starts the server." >&2
      echo "If you are going back to an older version, do not run docker compose up or start before that." >&2
      echo "The older version would then run on data that it does not know." >&2
      echo "If you are not going back, this starts the server as it was: docker compose up -d" >&2
    fi
    [ "$code" -ne 0 ] || code=1
  fi
  exit "$code"
}
begin "a restore"
echo "This restore uses $(docker compose config --images migrate </dev/null | grep questkeep-server)."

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
# A backup is worth having even when something in it disagrees, so this says so and goes on.
job python manage.py check_records || echo "The check of this backup did not pass. What it said is above. The backup is restored as it is." >&2

no_way_back
[ -z "$(docker compose ps -q --status running web </dev/null)" ] || was_up=yes
stopped=yes
apart docker compose stop web </dev/null
trading=yes
sql postgres "BEGIN; ALTER DATABASE questkeep RENAME TO $old; ALTER DATABASE $new RENAME TO questkeep; REVOKE CONNECT ON DATABASE $old FROM PUBLIC, questkeep_app; COMMIT;"
