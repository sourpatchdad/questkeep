#!/bin/bash
# Practice every recovery in docs/BACKUP.md. It DELETES the install it runs against, more than once.
# Only for a throwaway one, which you confirm with QUESTKEEP_REHEARSE=delete-everything.
set -euo pipefail
cd "$(dirname "$0")"
[ "${QUESTKEEP_REHEARSE:-}" = delete-everything ] || { echo "This deletes the install. Read the top of the file." >&2; exit 1; }
kept=$(mktemp -d)
trap 'rm -rf "$kept"' EXIT

sql() { docker compose exec -T postgres psql -U questkeep -v ON_ERROR_STOP=1 -qAt -c "$1" </dev/null; }
add() { sql "INSERT INTO household_person (id, password, username, name, timezone, settings, is_admin, is_active, rev, created_at) VALUES (gen_random_uuid(), '', '$1', '$1', 'UTC', '{}', false, true, 1, now())"; }
names() { sql "SELECT string_agg(username, ',' ORDER BY username) FROM household_person"; }
ready() {
  for _ in $(seq 30); do
    docker compose exec -T web python -c "import urllib.request as r; r.urlopen('http://127.0.0.1:8080/readyz')" </dev/null >/dev/null 2>&1 && return
    sleep 1
  done
  echo "The server did not come back." >&2
  return 1
}
expect() { [ "$2" = "$3" ] || { echo "FAILED: $1. Wanted '$3', got '$2'." >&2; exit 1; }; echo "ok: $1"; }

# Any tool that encrypts to a key kept elsewhere will do. This is the one in the guide.
age() { docker run --rm -i --label dev.disposable=1 --label dev.project=questkeep --label dev.run="${QUESTKEEP_RUN:-rehearsal}" -v "$kept_mount:/k" questkeep-age "$@"; }
kept_mount=$(cygpath -m "$kept" 2>/dev/null || echo "$kept")
docker build -q -t questkeep-age - >/dev/null <<'DOCKER'
FROM alpine:3.23
RUN apk add --no-cache age
ENTRYPOINT ["age"]
DOCKER
docker run --rm --entrypoint age-keygen questkeep-age >"$kept/identity.txt" 2>/dev/null
sed -n 's/^# public key: //p' "$kept/identity.txt" >"$kept/recipients.txt"

add before
epoch=$(sql "SELECT epoch FROM household_serverstate")
sh ./backup.sh | age -R /k/recipients.txt >"$kept/questkeep.dump.age"
docker compose run --rm -T --no-deps --cap-add DAC_READ_SEARCH secrets tar -C /secrets -cf - postgres migrate web </dev/null | age -R /k/recipients.txt >"$kept/secrets.tar.age"
if grep -aq before "$kept/questkeep.dump.age"; then echo "FAILED: the backup is readable." >&2; exit 1; fi
key() { docker compose exec -T web sha256sum /secrets/secret-key </dev/null; }
first_key=$(key)

add after
if age -d -i /k/identity.txt /k/questkeep.dump.age | head -c 3000 | sh ./restore.sh >/dev/null 2>&1; then echo "FAILED: a damaged backup was accepted." >&2; exit 1; fi
ready
expect "a damaged backup changes nothing" "$(names)" "after,before"

age -d -i /k/identity.txt /k/questkeep.dump.age | sh ./restore.sh
ready
expect "a restore brings back the day of the backup" "$(names)" "before"
[ "$(sql "SELECT epoch FROM household_serverstate")" != "$epoch" ] || { echo "FAILED: devices would not notice the restore." >&2; exit 1; }
expect "the data from before the restore is kept" "$(sql "SELECT count(*) FROM pg_database WHERE datname LIKE 'questkeep_before_%'")" "1"

sh ./new-secrets.sh
ready
[ "$(key)" != "$first_key" ] || { echo "FAILED: the signing key is the same." >&2; exit 1; }
expect "new secrets keep the data" "$(names)" "before"

# The machine is gone. All that is left is the encrypted copy of the database.
docker compose down -v
docker compose up -d --wait --wait-timeout 180
expect "a new machine starts empty" "$(names)" ""
age -d -i /k/identity.txt /k/questkeep.dump.age | sh ./restore.sh
ready
expect "a new machine with only the database backup" "$(names)" "before"

# The same, with the secrets put back first, so nobody has to sign in again.
docker compose down -v
age -d -i /k/identity.txt /k/secrets.tar.age | docker compose run --rm -T --no-deps --cap-add FOWNER secrets tar -C /secrets -xpf -
docker compose up -d --wait --wait-timeout 180
expect "the old signing key is back" "$(key)" "$first_key"
age -d -i /k/identity.txt /k/questkeep.dump.age | sh ./restore.sh
ready
expect "a new machine with both backups" "$(names)" "before"
expect "the app still cannot change tables" "$(sql "SELECT has_schema_privilege('questkeep_app', 'public', 'CREATE')")" "f"
echo "Every recovery worked."
