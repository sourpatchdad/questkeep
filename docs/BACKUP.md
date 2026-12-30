# Backups, secrets, and recovery

For whoever looks after a household server. Run the commands in the `deploy` folder, with the same settings in the environment that you start the server with. The scripts need Docker Compose and nothing else. Encrypting needs one tool of your choice. The examples use [age](https://age-encryption.org).

`deploy/rehearse.sh` follows every step below on a throwaway install, and GitHub runs it for each change.

## What there is to lose

| What | Where it lives | If it is lost |
| --- | --- | --- |
| Everyone's data | The `database` volume | Restore a backup. You lose what was saved since |
| `owner-password` | The `postgres-secrets` and `migrate-secrets` volumes | Make a new one. Nobody notices |
| `app-password` | The `migrate-secrets` and `web-secrets` volumes | Make a new one. Nobody notices |
| `secret-key`, which signs what the server hands out | The `migrate-secrets` and `web-secrets` volumes | Put your copy back, or make a new one. With a new one, everybody signs in again |
| The key that opens your backups | With you, never on the server | The backups cannot be opened. Keep two copies |

## Where secrets live

The first start makes three random secrets. Each service gets a folder with only the ones it uses, and only its own user can read them. They are not in the image, the environment, `docker inspect`, the logs, or this repository.

They are also not in the database backup, and they never go into a file that a person exports from the app. The two kinds of copy stay apart, so one leaked file does not open the other.

Anyone who controls Docker on the machine can read the secrets and the data. Limit who that is, and turn on the machine's disk encryption.

## Set up encrypted backups

On your own computer, not on the server, make a key:

```
age-keygen -o questkeep-backup-key.txt
```

Keep that file in your password manager and on paper in a safe place. It prints a public key that starts with `age1`. Put only the public key on the server, in a file such as `recipients.txt`. The server can then lock backups and cannot open them.

Save this on the server as a script and run it every night with the machine's own scheduler. Change the two folders first.

```bash
#!/bin/bash
set -euo pipefail
umask 077
backups=/path/to/backups
questkeep=/path/to/questkeep
file="$backups/questkeep-$(date -u +%Y-%m-%d).dump.age"
sh "$questkeep/deploy/backup.sh" | age -R "$backups/recipients.txt" > "$file.part"
mv "$file.part" "$file"
find "$backups" -name 'questkeep-*.dump.age' -mtime +14 -delete
```

`pipefail` matters. Without it a backup that stops halfway looks finished. Old files go only after a new one is complete.

Copy the folder to another machine or a storage service every day. The files are already encrypted, so the other place never sees anyone's tasks. A copy on the same disk does not count. Have the scheduler tell you when the script fails, and look at the newest file's date now and then.

Run the script by hand before every upgrade. Write down which version of Questkeep was running.

## Keep a copy of the secrets, if you want one

You can recover without it. A copy only spares people from signing in again.

```
docker compose run --rm -T --no-deps --cap-add DAC_READ_SEARCH secrets tar -C /secrets -cf - postgres migrate web | age -R recipients.txt > secrets.tar.age
```

Keep it somewhere other than the database backups. Make a new copy after you change a secret.

## Restore a backup

Use the version of Questkeep that made the backup, or a newer one. With the server running, copy the key to the machine, then:

```
set -o pipefail
age -d -i questkeep-backup-key.txt questkeep-2027-01-05.dump.age | sh restore.sh
```

Delete the key from the server afterward.

The backup is loaded and upgraded beside the current data. Only when that has worked does the server stop for a few seconds while the two trade places. A wrong key, a damaged file, or a failed upgrade changes nothing. The data from before stays in the database under another name, and the script prints the command that removes it.

Every device notices the restore and loads everything again. A restore also brings back who was a member, and their passwords, as of that day. Repeat any removal or password reset made since.

## Recover from a loss

**The machine is gone.** Install Questkeep on a new one, with the same address and settings, and start it. It makes new secrets and an empty database. Then restore the newest backup. To keep people signed in, put the secrets back before the first start:

```
age -d -i questkeep-backup-key.txt secrets.tar.age | docker compose run --rm -T --no-deps --cap-add FOWNER secrets tar -C /secrets -xpf -
docker compose up -d --wait
```

**A database password is lost or leaked.** Make new ones. The old ones stop working at once.

```
sh new-secrets.sh owner-password app-password
```

**The signing key is lost or leaked.** Put your copy back only if it was lost. If it leaked, make a new one, and everybody signs in again.

```
sh new-secrets.sh secret-key
```

**The backup key is lost.** Make a new one, change `recipients.txt`, and run a backup right away. Older backups cannot be opened.

**The backup key leaked.** Do the same, then delete the older backups everywhere, because whoever has the key can read them.

## Practice

Restore the newest real backup before the household starts using the server, and every three months after that. Use a second copy of Questkeep on another machine, so the practice cannot touch the real one. Take the backup and the key from where they would be if the server had burned down. It counts when someone has opened the restored copy and found last week's tasks. Write down how long it took. The goal is under an hour.
