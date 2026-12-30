#!/bin/sh
# Make new secrets and put them to use, after a leak or a loss. No task is touched.
#   sh new-secrets.sh                                 all three
#   sh new-secrets.sh owner-password app-password     only the database passwords
#   sh new-secrets.sh secret-key                      only the signing key
# Running it again after a failure is safe, and finishes the job.
set -eu
cd "$(dirname "$0")"
[ "$#" -gt 0 ] || set -- owner-password app-password secret-key
again="sh new-secrets.sh $*"
finish() {
  code=$?
  trap - EXIT
  [ "$code" -eq 0 ] || echo "This did not finish, and the server is stopped. Run it again: $again" >&2
  exit "$code"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

docker compose stop web
docker compose run --rm -T --no-deps secrets python make_secrets.py /secrets --replace "$@"
docker compose up -d --no-deps --wait postgres
# Inside its own container PostgreSQL trusts its owner, so the old password is not needed.
docker compose exec -T postgres psql -U questkeep -v ON_ERROR_STOP=1 -q <<'SQL'
\set password `cat /secrets/owner-password`
ALTER ROLE questkeep PASSWORD :'password';
SQL
docker compose run --rm -T --no-deps migrate
if [ -n "$(docker compose ps -aq web)" ]; then docker compose start web; else docker compose up -d; fi
echo "The new secrets are in use."
