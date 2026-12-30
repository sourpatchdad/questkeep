#!/bin/sh
# Keep a copy of the signing key, or put it back. docs/BACKUP.md says when that helps.
#   sh signing-key.sh save | age -R recipients.txt > signing-key.age
#   age -d -i key.txt signing-key.age | sh signing-key.sh put-back
set -eu
cd "$(dirname "$0")"
. ./one-at-a-time.sh
finish() {
  code=$?
  wind_down
  done_here
  [ "$code" -eq 0 ] || echo "This did not finish. It is safe to run again." >&2
  exit "$code"
}
case "${1:-}" in
  save)
    [ ! -t 1 ] || { echo "This writes the key itself. Send it into an encryption tool." >&2; exit 1; }
    begin "a copy of the signing key"
    docker compose run --rm -T --no-deps --user 10001:10001 secrets cat /secrets/web/secret-key </dev/null
    ;;
  put-back)
    begin "putting back the signing key"
    docker compose run --rm -T --no-deps secrets python make_secrets.py /secrets --put-back secret-key
    docker compose restart web </dev/null
    ;;
  *)
    echo "Say save or put-back." >&2
    exit 1
    ;;
esac
