#!/bin/sh
# Make new secrets and put them to use, after a leak or a loss. No task is touched.
#   sh new-secrets.sh                                 all three
#   sh new-secrets.sh owner-password app-password     only the database passwords
#   sh new-secrets.sh secret-key                      only the signing key
# Running it again after a failure is safe, and finishes the job. A secret that one service has lost is replaced too.
set -eu
cd "$(dirname "$0")"
. ./one-at-a-time.sh
[ "$#" -gt 0 ] || set -- owner-password app-password secret-key
for name; do
  case "$name" in owner-password | app-password | secret-key) ;; *)
    echo "There is no secret named $name. Say owner-password, app-password, or secret-key. Nothing was changed." >&2
    exit 1
    ;;
  esac
done
again="sh new-secrets.sh $*"
finish() {
  code=$?
  wind_down
  done_here
  if [ "$code" -eq 0 ]; then echo "The new secrets are in use."; else echo "This did not finish, and the server may be stopped. Run it again: $again" >&2; fi
  exit "$code"
}
begin "a change of secrets"

docker compose stop web
docker compose run --rm -T --no-deps secrets python make_secrets.py /secrets --replace "$@"
docker compose up -d --no-deps --wait postgres
# Inside its own container PostgreSQL trusts its owner, so the old password is not needed.
docker compose exec -T postgres psql -U questkeep -v ON_ERROR_STOP=1 -q <<'SQL'
\set password `cat /secrets/owner-password`
ALTER ROLE questkeep PASSWORD :'password';
SQL
docker compose run --rm -T --no-deps migrate
web_answers
