#!/bin/bash
# Save one encrypted backup in a folder and remove the ones older than 14 days: bash nightly-backup.sh /path/to/backups
# The folder holds recipients.txt, with the public half of the backup key. docs/BACKUP.md explains it.
set -euo pipefail
umask 077
here=$(cd "$(dirname "$0")" && pwd)
backups=$(cd "${1:?Name the folder for backups.}" && pwd)
file="$backups/questkeep-$(date -u +%Y-%m-%d-%H%M%S).dump.age"
trap 'rm -f "$file.part"' EXIT
sh "$here/backup.sh" | age -R "$backups/recipients.txt" >"$file.part"
mv "$file.part" "$file"
find "$backups" -name 'questkeep-*.dump.age' -mtime +14 -delete
echo "$file"
