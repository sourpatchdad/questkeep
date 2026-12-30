#!/bin/sh
# Write a copy of the whole database to standard output. docs/BACKUP.md shows how to encrypt and keep it.
set -eu
if [ -t 1 ]; then
  echo "This writes the backup itself. Send it into a file or an encryption tool: sh deploy/backup.sh | age -R recipients.txt > file" >&2
  exit 1
fi
cd "$(dirname "$0")"
exec docker compose exec -T postgres pg_dump -U questkeep --format=custom --no-owner --no-acl questkeep </dev/null
