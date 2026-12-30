#!/bin/bash
# Practice the recoveries in docs/BACKUP.md. It DELETES the install it runs against, more than once.
# Only for a throwaway one, which you confirm with QUESTKEEP_REHEARSE=delete-everything. It refuses an install with people in it.
set -euo pipefail
cd "$(dirname "$0")"
fail() { echo "FAILED: $1" >&2; exit 1; }
[ "${QUESTKEEP_REHEARSE:-}" = delete-everything ] || fail "this deletes the install. Read the top of the file."

sql() { docker compose exec -T postgres psql -U questkeep -v ON_ERROR_STOP=1 -qAt -c "$1" </dev/null; }
names() { sql "SELECT coalesce(string_agg(username, ',' ORDER BY username), 'nobody') FROM household_person"; }
add() { sql "INSERT INTO household_person (id, password, username, name, timezone, settings, is_admin, is_active, rev, created_at) VALUES (gen_random_uuid(), '', '$1', '$1', 'UTC', '{}', false, true, 1, now())"; }
same() { [ -n "$2" ] && [ "$2" = "$3" ] || fail "$1. Wanted '$3', got '$2'."; echo "ok: $1"; }
differ() { [ -n "$2" ] && [ -n "$3" ] && [ "$2" != "$3" ] || fail "$1."; echo "ok: $1"; }
secret() { docker compose exec -T "$1" cat "/secrets/$2" </dev/null; }
# Over the network, where PostgreSQL asks for the password.
login() { docker compose exec -T -e PGPASSWORD="$2" postgres psql -h postgres -U "$1" -d questkeep -qAtc "SELECT 'in'" </dev/null 2>/dev/null || echo refused; }
ready() {
  for _ in $(seq 30); do
    docker compose exec -T web python -c "import urllib.request as r; r.urlopen('http://127.0.0.1:8080/readyz')" </dev/null >/dev/null 2>&1 && return
    sleep 1
  done
  fail "the server did not come back."
}
[ "$(names)" = nobody ] || fail "there are people in this install."

# The tool in the guide, from a container, so the machine needs nothing installed.
kept=$(mktemp -d)
trap 'rm -rf "$kept"' EXIT
mkdir "$kept/bin" "$kept/backups"
docker build -q -t questkeep-age - >/dev/null <<'DOCKER'
FROM alpine:3.23
RUN apk add --no-cache age
ENTRYPOINT ["age"]
DOCKER
cat >"$kept/bin/age" <<AGE
#!/bin/sh
exec docker run --rm -i --label dev.disposable=1 --label dev.project=questkeep --label dev.run=${QUESTKEEP_RUN:-rehearsal} -v "$(cygpath -m "$kept" 2>/dev/null || echo "$kept"):$kept" questkeep-age "\$@"
AGE
chmod +x "$kept/bin/age"
PATH="$kept/bin:$PATH"
docker run --rm --entrypoint age-keygen questkeep-age >"$kept/key.txt" 2>/dev/null
sed -n 's/^# public key: //p' "$kept/key.txt" >"$kept/backups/recipients.txt"
restore() { age -d -i "$kept/key.txt" "$1" | sh ./restore.sh; }

add before
epoch=$(sql "SELECT epoch FROM household_serverstate")
first_key=$(secret web secret-key) first_app=$(secret web app-password) first_owner=$(secret postgres owner-password)
saved=$(bash ./nightly-backup.sh "$kept/backups")
docker compose run --rm -T --no-deps --cap-add DAC_READ_SEARCH secrets tar -C /secrets -cf - postgres migrate web </dev/null | age -R "$kept/backups/recipients.txt" >"$kept/secrets.tar.age"
for file in "$saved" "$kept/secrets.tar.age"; do same "$(basename "$file" | cut -c1-9) is encrypted" "$(head -c 21 "$file")" "age-encryption.org/v1"; done

add after
if age -d -i "$kept/key.txt" "$saved" | head -c 3000 | sh ./restore.sh >/dev/null 2>&1; then fail "a damaged backup was accepted."; fi
ready
same "a damaged backup changes nothing" "$(names)" "after,before"

sql "INSERT INTO django_migrations (app, name, applied) VALUES ('household', '9999_future', now())"
sh ./backup.sh >"$kept/newer.dump"
sql "DELETE FROM django_migrations WHERE name = '9999_future'"
if sh ./restore.sh <"$kept/newer.dump" >"$kept/newer.txt" 2>&1; then fail "a backup from a newer version was accepted."; fi
grep -q "newer version of Questkeep" "$kept/newer.txt" || fail "a backup from a newer version was refused for another reason."
ready
same "a backup from a newer version changes nothing" "$(names)" "after,before"

restore "$saved"
ready
same "a restore brings back the day of the backup" "$(names)" "before"
differ "devices notice the restore" "$(sql "SELECT epoch FROM household_serverstate")" "$epoch"
old=$(sql "SELECT datname FROM pg_database WHERE datname LIKE 'questkeep_before_%'")
same "the data from before the restore is kept" "$(docker compose exec -T postgres psql -U questkeep -d "$old" -qAtc "SELECT count(*) FROM household_person" </dev/null)" "2"
same "the app cannot open the data from before" "$(sql "SELECT has_database_privilege('questkeep_app', '$old', 'CONNECT')")" "f"

sh ./new-secrets.sh
ready
differ "the signing key is new" "$(secret web secret-key)" "$first_key"
same "the old app password is refused" "$(login questkeep_app "$first_app")" "refused"
same "the new app password works" "$(login questkeep_app "$(secret web app-password)")" "in"
same "the old owner password is refused" "$(login questkeep "$first_owner")" "refused"
same "the new owner password works" "$(login questkeep "$(secret postgres owner-password)")" "in"
same "new secrets keep the data" "$(names)" "before"

age -d -i "$kept/key.txt" "$kept/secrets.tar.age" | docker compose run --rm -T --no-deps --cap-add FOWNER secrets tar -C /secrets -xpf - migrate/secret-key web/secret-key
docker compose restart web
ready
same "the copy of the signing key is back" "$(secret web secret-key)" "$first_key"

docker compose down
docker compose run --rm -T --no-deps secrets rm /secrets/migrate/owner-password
if docker compose up -d --wait --wait-timeout 180 >/dev/null 2>&1; then fail "a missing password went unnoticed."; fi
sh ./new-secrets.sh owner-password
ready
same "a lost password is replaced" "$(names)" "before"

# The machine is gone. All that is left is the encrypted copy of the database.
docker compose down -v
docker compose up -d --wait --wait-timeout 180
same "a new machine starts empty" "$(names)" "nobody"
restore "$saved"
ready
same "a new machine with only the database backup" "$(names)" "before"

# The same, with the secrets put back first, so nobody has to sign in again.
docker compose down -v
age -d -i "$kept/key.txt" "$kept/secrets.tar.age" | docker compose run --rm -T --no-deps --cap-add FOWNER secrets tar -C /secrets -xpf -
docker compose up -d --wait --wait-timeout 180
same "the old signing key is back" "$(secret web secret-key)" "$first_key"
restore "$saved"
ready
same "a new machine with both backups" "$(names)" "before"
same "the app still cannot change tables" "$(sql "SELECT has_schema_privilege('questkeep_app', 'public', 'CREATE')")" "f"
echo "Every recovery worked."
