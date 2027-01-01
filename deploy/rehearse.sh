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
[ "$(names)" = nobody ] || fail "this install has people in it, or is not running."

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
"$kept/bin/age" --version >/dev/null || fail "programs cannot run from $kept. Set TMPDIR to a folder that allows it."
PATH="$kept/bin:$PATH"
docker run --rm --entrypoint age-keygen questkeep-age >"$kept/key.txt" 2>/dev/null
sed -n 's/^# public key: //p' "$kept/key.txt" >"$kept/backups/recipients.txt"
restore() { age -d -i "$kept/key.txt" "$1" | sh ./restore.sh; }

add before
# Signed in on the day of the backup, with a link still open.
sql "INSERT INTO django_session (session_key, session_data, expire_date) VALUES ('made-up', '', now() + interval '60 days')"
sql "INSERT INTO household_signin (id, session_id, person_id, device, created_at, last_seen_at) SELECT gen_random_uuid(), 'made-up', id, 'Phone', now(), now() FROM household_person"
docker compose exec -T web python manage.py recovery_link before </dev/null >/dev/null
# A repeating task, a character, a hat, and a companion with a name, a coat, and a collar, all by the app itself, so a restore has something to bring back.
docker compose exec -T web python manage.py shell >/dev/null <<'PYTHON'
from uuid import uuid4
from household import belongings, clock, tasks
from household.models import Membership, Person, ServerState, Space
from household.writing import Asked, once
from rules.contracts import RULES
from rules.shapes import TaskDraft
me = Person.objects.get(username="before")
home = Space.objects.create(name="Mine", kind="personal", personal_for=me)
Membership.objects.create(space=home, person=me, role="owner")
day = {"kind": "calendar", "freq": "day", "interval": 1, "shortMonth": "last-day", "start": "2027-01-05", "end": {"type": "never"}}
draft = TaskDraft.model_validate({"title": "Walk", "notes": "", "listId": None, "dueDate": "2027-01-05", "dueTime": None, "timezone": "UTC",
    "reminder": {"type": "at-due"}, "priority": 0, "tags": [], "assigneeId": None, "effort": "large", "subtasks": [], "recurrence": day})
tasks.create(me.pk, home.pk, uuid4(), draft, tasks.Shown("2027-01-05", None))
date = Space.objects.get().task_set.get().dates.get().pk
press = Asked("rehearsal", ServerState.objects.get().epoch, clock.to_ms(clock.now()))
once(me.pk, press, {"finish": 1}, lambda: tasks.finish(me.pk, date, 1), space=lambda: home.pk)
for _ in range(11):
    tasks.finish(me.pk, Space.objects.get().task_set.get().dates.get(status="open").pk, 1)
belongings.save_character(me.pk, "Wren", "", {part: choices[0] for part, choices in RULES["appearance"].items()})
belongings.buy(me.pk, "knit-cap", True, "rehearsal")
# Companions are not in the shop until their art is, so this process pretends that it is.
for item in belongings.ITEMS.values(): item["upcoming"] = False
belongings.buy(me.pk, "pet-doodle", True, "rehearsal-2")
belongings.buy(me.pk, "companion-collar", True, "rehearsal-3")
belongings.name_pet(me.pk, "pet-doodle", "Waffles")
belongings.choose_coat(me.pk, "pet-doodle", "cocoa")
belongings.save_look(me.pk, "Winter", {"head": "knit-cap"})
PYTHON
# The same press, sent again by a phone that got no answer. Says what the server made of it.
again() {
  docker compose exec -T -e "EPOCH=$epoch" web python manage.py shell --verbosity 0 <<'PYTHON'
import os
from uuid import UUID
from household import clock
from household.models import Person
from household.writing import Asked, once
from rules.errors import Refused
def work(): raise SystemExit("it was done again")
press = Asked("rehearsal", UUID(os.environ["EPOCH"]), clock.to_ms(clock.now()))
try: print("answered" if once(Person.objects.get(username="before").pk, press, {"finish": 1}, work) else "empty")
except Refused as e: print(e.code)
PYTHON
}
# Every row of every table, except what a restore is meant to change: who is signed in, open links, and the epoch.
rows() { sql "SELECT md5(string_agg(table_name || query_to_xml(format('SELECT * FROM %I t ORDER BY t::text', table_name), true, true, '')::text, '' ORDER BY table_name)) FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE 'household_%' AND table_name NOT IN ('household_serverstate', 'household_signin', 'household_link')"; }
work() { sql "SELECT (SELECT string_agg(status || ' ' || due_date, ', ' ORDER BY position) FROM household_occurrence), (SELECT count(*) FROM household_reminder), (SELECT sum(coins) FROM household_ledgerentry), (SELECT string_agg(concat_ws(' ', i.item_id, 'on', e.slot, i.nickname, i.coat), ', ' ORDER BY e.slot) FROM household_inventoryitem i JOIN household_equipment e USING (person_id, item_id)), (SELECT string_agg(c.name || ' ' || l.name, ', ') FROM household_character c JOIN household_savedlook l ON l.character_id = c.person_id)"; }
agrees() { docker compose exec -T web python manage.py check_records </dev/null || true; }
done_so_far=$(work)
same "a task was finished and paid, and things were bought" "$(echo "$done_so_far" | cut -c1-15)$(echo "$done_so_far" | grep -o '|1|10|.*$')" "done 2027-01-05|1|10|knit-cap on head, pet-doodle on pet Waffles cocoa, companion-collar on petWear|Wren Winter"
ways_in() { sql "SELECT (SELECT count(*) FROM django_session), (SELECT count(*) FROM household_signin), (SELECT count(*) FROM household_link)"; }
same "someone is signed in and has a link" "$(ways_in)" "1|1|1"
epoch=$(sql "SELECT epoch FROM household_serverstate")
same "a press sent twice is answered and not done again" "$(again)" "answered"
first_key=$(secret web secret-key) first_app=$(secret web app-password) first_owner=$(secret postgres owner-password)
every_row=$(rows)
saved=$(bash ./nightly-backup.sh "$kept/backups")
sh ./signing-key.sh save | age -R "$kept/backups/recipients.txt" >"$kept/signing-key.age"
for file in "$saved" "$kept/signing-key.age"; do same "$(basename "$file" | cut -c1-9) is encrypted" "$(head -c 21 "$file")" "age-encryption.org/v1"; done

add after
age -d -i "$kept/key.txt" "$saved" >"$kept/whole.dump"
web_since() { docker inspect -f '{{.State.StartedAt}}' "$(docker compose ps -q web)"; }
since=$(web_since)
refused() { # what is wrong with it, a file
  if sh ./restore.sh <"$2" >"$kept/said.txt" 2>&1; then fail "$1 was accepted."; fi
  grep -q "not a whole Questkeep backup" "$kept/said.txt" || fail "$1 was refused for another reason: $(cat "$kept/said.txt")"
  same "$1 changes nothing" "$(names)" "after,before"
}
head -c 3000 "$kept/whole.dump" >"$kept/cut.dump"
refused "a backup cut short" "$kept/cut.dump"
head -c -1 "$kept/whole.dump" >"$kept/cut.dump"
refused "a backup without its last byte" "$kept/cut.dump"
: >"$kept/cut.dump"
refused "an empty backup, as from a wrong key" "$kept/cut.dump"
same "none of them stopped the server" "$(web_since)" "$since"

clean() { docker compose exec -T postgres sh -c "ls /tmp/questkeep-restore 2>/dev/null; psql -U questkeep -qAtc \"SELECT datname FROM pg_database WHERE datname = 'questkeep_restoring'\"; echo end" </dev/null | tr '\n' ' '; }
same "no private copy is left behind" "$(clean)" "end "

# A stand-in for Docker that spoils one step. SPOIL names the step.
#   cut     the step passes on the start of what it writes, then fails
#   signal  everyone in the script's group is told to stop just before the step, as Ctrl+C does
real=$(command -v docker)
mkdir "$kept/spoil"
cat >"$kept/spoil/docker" <<SPOIL
#!/bin/bash
[ "\$HOW" != signal ] || echo "\$(cut -d' ' -f5 /proc/self/stat) \$*" | tr '\n' ' ' | sed 's/\$/\n/' >>"$kept/steps"
case "\$*" in *"\$SPOIL"*)
  case "\$HOW" in
    cut) "$real" "\$@" | head -c 3000; exit 1 ;;
    signal) kill -INT -- "-\$(cat "$kept/group")" ;;
  esac ;;
esac
exec "$real" "\$@"
SPOIL
chmod +x "$kept/spoil/docker"

status=0
SPOIL=pg_dump HOW=cut PATH="$kept/spoil:$PATH" sh ./backup.sh >"$kept/cut.dump" || status=$?
differ "a backup that fails says so" "$status" "0"
same "a backup that fails is not marked whole" "$(tail -c 26 "$kept/cut.dump" | grep -ac questkeep-backup-complete)" "0"
if SPOIL=pg_dump HOW=cut PATH="$kept/spoil:$PATH" bash ./nightly-backup.sh "$kept/backups" >/dev/null 2>&1; then fail "the nightly script hid a failed backup."; fi
same "a failed night leaves no file" "$(ls "$kept/backups" | grep -c questkeep-)" "1"

# Told to stop at three moments: while loading, while the server is going down, and while it is coming back.
interrupt() { # step
  rm -f "$kept/group" "$kept/steps"
  SPOIL="$1" HOW=signal PATH="$kept/spoil:$PATH" setsid bash -c 'echo $$ >"$1/group"; exec sh ./restore.sh <"$1/whole.dump"' - "$kept" >"$kept/said.txt" 2>&1 || true
  same "stopped at '$1': the way is clear" "$([ -e .maintenance ] && echo taken || echo clear)" "clear"
  same "stopped at '$1': no private copy is left" "$(clean)" "end "
  docker compose exec -T web python -c "import urllib.request as r; r.urlopen('http://127.0.0.1:8080/readyz')" </dev/null || fail "stopped at '$1': the server is down."
  local truth=no
  [ "$(names)" = "after,before" ] || truth=yes
  same "stopped at '$1': it says truly whether the data was replaced" "$(grep -q '^Restored' "$kept/said.txt" && echo yes || echo no)" "$truth"
  [ "$1" = pg_restore ] || same "stopped at '$1': it was too late to stop" "$truth" "yes"
  # Ctrl+C reaches the script's whole group, so every step that must finish runs outside it.
  same "stopped at '$1': the steps that must finish are out of reach" "$(awk -v group="$(cat "$kept/group")" -v step="$1" '/stop web/ { on = 1 } on { all++ } on && $1 == group { within++ } step == "pg_restore" && /pg_restore/ { on = 1 } END { print (all > 1 ? "checked" : "too few"), within + 0 }' "$kept/steps")" "checked 0"
  [ "$truth" = no ] || add after
}
if command -v setsid >/dev/null; then for step in pg_restore "stop web" "start web"; do interrupt "$step"; done; else echo "skipped: interruptions, because this machine has no setsid"; fi

# One restore waits for the rest of its backup while everything else tries to start.
{ head -c 3000 "$kept/whole.dump"; sleep 12; } | sh ./restore.sh >/dev/null 2>&1 &
first=$!
until [ -e .maintenance/what ]; do sleep 0.1; done
for other in "backup.sh" "restore.sh" "new-secrets.sh" "signing-key.sh save" "signing-key.sh put-back"; do
  status=0
  # shellcheck disable=SC2086
  sh ./$other <"$kept/whole.dump" 2>"$kept/said.txt" | cat >/dev/null || status=$?
  same "$other waits its turn" "$status $(grep -c 'a restore, since' "$kept/said.txt")" "75 1"
done
if wait "$first"; then fail "half a backup was accepted."; fi
same "the way is clear again" "$([ -e .maintenance ] && echo taken || echo clear)" "clear"
same "nothing changed meanwhile" "$(names) $(secret web secret-key)" "after,before $first_key"

sql "INSERT INTO django_migrations (app, name, applied) VALUES ('household', '9999_future', now())"
sh ./backup.sh >"$kept/newer.dump"
sql "DELETE FROM django_migrations WHERE name = '9999_future'"
if sh ./restore.sh <"$kept/newer.dump" >"$kept/newer.txt" 2>&1; then fail "a backup from a newer version was accepted."; fi
grep -q "newer version of Questkeep" "$kept/newer.txt" || fail "a backup from a newer version was refused for another reason."
ready
same "a backup from a newer version changes nothing" "$(names)" "after,before"

# The connection drops at the worst moment. This reader leaves as soon as it hears that the server is stopping.
heard=$(restore "$saved" 2>&1 | grep -m1 -o "Stopping" || true)
same "the reader left while the server was stopping" "$heard" "Stopping"
same "the restore let go" "$([ -e .maintenance ] && echo taken || echo clear)" "clear"
ready
same "a restore nobody watches leaves the server running" "$(names | grep -c before)" "1"
sql "SELECT 'DROP DATABASE ' || datname FROM pg_database WHERE datname LIKE 'questkeep_before_%'" | while read -r drop; do sql "$drop"; done
[ "$(names)" = "after,before" ] || add after

# Someone tidied up stopped containers since the last start.
prune() { docker compose rm -f secrets migrate >/dev/null 2>&1; }
prune
restore "$saved"
ready
same "a restore brings back the day of the backup" "$(names)" "before"
same "tasks, coins, and belongings come back" "$(work)" "$done_so_far"
same "everything restored agrees" "$(agrees)" "Everything stored agrees."
same "every row comes back as it was" "$(rows)" "$every_row"
same "a press from before the restore is refused" "$(again)" "restored"
same "and it changed nothing" "$(rows)" "$every_row"
same "a restore ends every session and link" "$(ways_in)" "0|0|0"
differ "devices notice the restore" "$(sql "SELECT epoch FROM household_serverstate")" "$epoch"
old=$(sql "SELECT datname FROM pg_database WHERE datname LIKE 'questkeep_before_%'")
same "the data from before the restore is kept" "$(docker compose exec -T postgres psql -U questkeep -d "$old" -qAtc "SELECT count(*) FROM household_person" </dev/null)" "2"
same "the app cannot open the data from before" "$(sql "SELECT has_database_privilege('questkeep_app', '$old', 'CONNECT')")" "f"

since=$(web_since)
if sh ./new-secrets.sh app-pasword >/dev/null 2>&1; then fail "a mistyped name was accepted."; fi
same "a mistyped name does not stop the server" "$(web_since)" "$since"
prune
sh ./new-secrets.sh
ready
differ "the signing key is new" "$(secret web secret-key)" "$first_key"
same "the old app password is refused" "$(login questkeep_app "$first_app")" "refused"
same "the new app password works" "$(login questkeep_app "$(secret web app-password)")" "in"
same "the old owner password is refused" "$(login questkeep "$first_owner")" "refused"
same "the new owner password works" "$(login questkeep "$(secret postgres owner-password)")" "in"
same "new secrets keep the data" "$(names)" "before"

second_key=$(secret web secret-key)
if printf %s "${first_key%?}" | sh ./signing-key.sh put-back >/dev/null 2>&1; then fail "half a signing key was accepted."; fi
same "half a signing key changes nothing" "$(secret web secret-key)" "$second_key"
age -d -i "$kept/key.txt" "$kept/signing-key.age" | sh ./signing-key.sh put-back
ready
same "the copy of the signing key is back" "$(secret web secret-key)" "$first_key"

docker compose down
docker compose run --rm -T --no-deps secrets rm /secrets/web/secret-key
if docker compose up -d --wait --wait-timeout 180 >/dev/null 2>&1; then fail "a missing key went unnoticed."; fi
age -d -i "$kept/key.txt" "$kept/signing-key.age" | sh ./signing-key.sh put-back
same "a lost signing key goes back into a server that would not start" "$(secret web secret-key) $(names)" "$first_key before"

docker compose down
docker compose run --rm -T --no-deps secrets rm /secrets/migrate/owner-password /secrets/web/app-password
if docker compose up -d --wait --wait-timeout 180 >/dev/null 2>&1; then fail "a missing password went unnoticed."; fi
sh ./new-secrets.sh owner-password
ready
same "two lost passwords are replaced" "$(names)" "before"

# The machine is gone. All that is left is the encrypted copy of the database.
docker compose down -v
docker compose up -d --wait --wait-timeout 180
same "a new machine starts empty" "$(names)" "nobody"
restore "$saved"
ready
same "a new machine with only the database backup" "$(names)" "before"
same "tasks, coins, and belongings are on it" "$(work) $(agrees)" "$done_so_far Everything stored agrees."
same "every row is on it" "$(rows)" "$every_row"
same "nobody is signed in on it" "$(ways_in)" "0|0|0"
same "the app still cannot change tables" "$(sql "SELECT has_schema_privilege('questkeep_app', 'public', 'CREATE')")" "f"

# Backups that older versions made. 0005 is the one before backups of the browser version could be brought over, and
# 0001 is the first server, which knew only people and spaces. Each steps the database back, saves it, and restores that.
tables() { docker compose run --rm -T --no-deps migrate python manage.py migrate household "$1" </dev/null >/dev/null; }
from_older() {
  docker compose stop web </dev/null
  tables "$1"
  sh ./backup.sh >"$kept/older.dump"
  tables "$(ls ../server/household/migrations | grep -E '^[0-9]{4}_' | tail -1 | cut -d. -f1)"
  add after
  docker compose start web </dev/null
  sh ./restore.sh <"$kept/older.dump"
  ready
  same "a backup from version $1 is brought up to date" "$(names) $(agrees)" "before Everything stored agrees."
  same "nobody is signed in after version $1" "$(ways_in)" "0|0|0"
}
from_older 0005
same "tasks, coins, and belongings are in it" "$(work)" "$done_so_far"
from_older 0001
echo "Every recovery worked."
