# Backups, secrets, and recovery

For whoever looks after a household server. Unless a step says otherwise, run the commands on the server, in the `deploy` folder, in `bash`, with the same settings you start the server with. Keep those in the [settings file](DEPLOY.md#settings), not in one terminal. A script may have to create the server's containers again, and it uses the settings it finds. The scripts need Docker Compose and one encryption tool, [age](https://age-encryption.org).

`deploy/rehearse.sh` practices these recoveries on a throwaway install, and GitHub runs it for each change.

## What there is to lose

| What | Where it lives | If it is lost |
| --- | --- | --- |
| Everyone's data | The `database` volume | Restore a backup. You lose what was saved since |
| `owner-password` | The `postgres-secrets` and `migrate-secrets` volumes | Make a new one. Nobody notices |
| `app-password` | The `migrate-secrets` and `web-secrets` volumes | Make a new one. Nobody notices |
| `secret-key`, which signs what the server hands out | The `migrate-secrets` and `web-secrets` volumes | Put your copy back, or make a new one. With a new one, everybody signs in again |
| The key that opens your backups | With you, not on the server | The backups cannot be opened. Keep two copies |

## Where secrets live

The first start makes three random secrets. Each service gets a folder with only the ones it uses, and only its own user can read them. They are not in the image, the environment, `docker inspect`, the logs, or this repository.

They are also not in the database backup, and they never go into a file that a person exports from the app. The two kinds of copy stay apart, so one leaked file does not open the other.

Anyone who controls Docker on the machine can read the secrets and the data. Limit who that is, and turn on the machine's disk encryption.

## Set up encrypted backups

On your own computer, not on the server, make a key:

```
age-keygen -o questkeep-backup-key.txt
```

Keep that file in your password manager and on paper in a safe place. It prints a public key that starts with `age1`. On the server, make a folder for backups and put only the public key in it, in a file named `recipients.txt`. The server can then lock backups and cannot open them.

Have the server's own scheduler run this every night:

```
bash /path/to/questkeep/deploy/nightly-backup.sh /path/to/backups
```

It writes one encrypted file with the date and time in its name. A backup that stops halfway never looks like a finished one. Files older than 14 days go only after a new one is complete. The script leaves subfolders alone, so move a backup you want to keep into one.

Copy the folder to another machine or a storage service every day. The files are already encrypted, so the other place never sees anyone's tasks. A copy on the same disk does not count. Have the scheduler tell you when the script fails, and look at the newest file's date now and then.

Run the same command by hand before every [upgrade](DEPLOY.md#upgrade), and write down which version of Questkeep was running.

## Keep a copy of the signing key, if you want one

You can recover without it. A copy only spares people from signing in again, and only when the key is lost and the database is not. A database password needs no copy, because you can always make a new one.

```
set -o pipefail
sh signing-key.sh save | age -R /path/to/backups/recipients.txt > /path/to/signing-key.age && echo saved
```

Trust the file only if it says `saved`. Keep it somewhere other than the database backups. Make a new copy after you change the key, and delete the old one.

## Restore a backup

Use the version of Questkeep that made the backup, or a newer one. An older one refuses it. A newer one upgrades it, so to go back to an old version, follow [Go back](DEPLOY.md#go-back) and check that `docker compose config --images` names the old version before you restore. The database must be running, with free disk space for a second copy of the data.

The backup key can stay on your own computer. Open the backup there and send it to the server:

```
set -o pipefail
age -d -i questkeep-backup-key.txt questkeep-2027-01-05-031000.dump.age | ssh server 'sh /path/to/questkeep/deploy/restore.sh'
```

Without `ssh`, copy the key to the server, run the same thing there, and delete the key afterward.

The script waits for the whole backup before it does anything, so a wrong key, a damaged file, or a connection that drops halfway changes nothing. It loads and upgrades the backup beside the current data. Only when that has worked does the server stop for a few seconds while the two trade places. The last lines say whether the data was replaced. If your connection drops and you miss them, the server comes back either way, and `docker compose exec postgres psql -U questkeep -l` lists the data from before if there was a trade.

The data from before stays in the database under another name, and the script prints the command that removes it. It takes as much space as it did, so remove it when you are sure.

Every device notices the restore and loads everything again. Everybody signs in again, because an old backup can hold a session that somebody has ended since. A restore also brings back who was a member, and their passwords, as of that day. Repeat any removal or password reset made since. Invitations to spaces are not brought back, so send those again.

## One at a time

A backup, a restore, and a change of secrets never run at the same time. The second one stops and says what is running. Do not upgrade Questkeep while one of them runs.

After a power cut in the middle of one, run `docker compose up -d`, then the script again, even if the first command fails. If the script says that another is running, remove the folder it names. In the middle of an upgrade or of going back, that command could start the wrong version. Start only the database instead, with `docker compose up -d --no-deps postgres`, and go on from the step you were in.

The few seconds in which a restore stops the server cannot be interrupted with Ctrl+C.

## Recover from a loss

**The machine is gone.** Install Questkeep on a new one, with the same address and settings, and start it. It makes new secrets and an empty database. Then restore the newest backup.

**A database password is lost or leaked.** Make new ones. The old ones stop working at once. This also works when the server no longer starts.

```
sh new-secrets.sh owner-password app-password
```

**The signing key leaked, or is lost and you have no copy.** Make a new one. Everybody signs in again.

```
sh new-secrets.sh secret-key
```

**The signing key is lost and you have a copy.** Put it back, before you make any other new secret. This also works when the server no longer starts. Never do it after a leak. If a password is missing too, the key goes back but the server cannot start yet. Then run `sh new-secrets.sh owner-password app-password`, which leaves the key alone.

```
set -o pipefail
age -d -i questkeep-backup-key.txt signing-key.age | sh signing-key.sh put-back
```

**The backup key is lost.** Make a new one, change `recipients.txt`, and run a backup right away. Older backups cannot be opened.

**The backup key leaked.** Do the same, then delete the older backups everywhere, because whoever has the key can read them.

## Practice

Restore the newest real backup before the household starts using the server, and every three months after that. Use a second copy of Questkeep on another machine, so the practice cannot touch the real one. Take the backup and the key from where they would be if the server had burned down. It counts when someone has opened the restored copy and found last week's tasks. Write down how long it took. The goal is under an hour.
