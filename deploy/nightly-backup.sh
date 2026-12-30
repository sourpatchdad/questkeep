#!/bin/bash
# Save one encrypted backup in a folder and remove the ones older than 14 days: bash nightly-backup.sh /path/to/backups
# The folder holds recipients.txt, with the public half of the backup key. docs/BACKUP.md explains it.
set -euo pipefail
umask 077
here=$(cd "$(dirname "$0")" && pwd)
backups=$(cd "${1:?Name the folder for backups.}" && pwd)
file="$backups/questkeep-$(date -u +%Y-%m-%d-%H%M%S).dump.age"
part="$file.$$.part"
trap 'rm -f "$part"' EXIT
sh "$here/backup.sh" | age -R "$backups/recipients.txt" >"$part"
mv "$part" "$file"
find "$backups" -maxdepth 1 -name 'questkeep-*.dump.age' -mtime +14 -delete
# Left by a power cut.
find "$backups" -maxdepth 1 -name 'questkeep-*.part' -mtime +1 -delete
echo "$file"
