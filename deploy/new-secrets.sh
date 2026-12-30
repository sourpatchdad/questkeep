#!/bin/sh
# Make new secrets and put them to use, after a leak or a loss. No task is touched.
#   sh deploy/new-secrets.sh                                 all three
#   sh deploy/new-secrets.sh owner-password app-password     only the database passwords
#   sh deploy/new-secrets.sh secret-key                      only the signing key
# Running it again after a failure is safe.
set -eu
cd "$(dirname "$0")"
[ "$#" -gt 0 ] || set -- owner-password app-password secret-key

docker compose stop web
docker compose run --rm -T --no-deps secrets python make_secrets.py /secrets --replace "$@"
# Inside its own container PostgreSQL trusts its owner, so the old password is not needed.
docker compose exec -T postgres psql -U questkeep -v ON_ERROR_STOP=1 -q <<'SQL'
\set password `cat /secrets/owner-password`
ALTER ROLE questkeep PASSWORD :'password';
SQL
docker compose run --rm -T --no-deps migrate
docker compose start web
echo "The new secrets are in use."
