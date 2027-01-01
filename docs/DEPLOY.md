# Run a server for your household

For the owner, which here means whoever looks after the server. To try Questkeep on phones with made-up tasks first, use [A trial on your own phones](TRIAL.md). Do not use an install for real tasks before you have done such a trial and [practiced a restore](BACKUP.md).

Run the commands in `bash`, in the `deploy` folder.

## Settings

Every command here, and every script, reads the settings from one file in the `deploy` folder. [The household server](../server/README.md#run-it) says what it is called and lists every setting. Git ignores it, and no secret belongs in it. With Tailscale it holds these lines:

```
COMPOSE_PATH_SEPARATOR=:
COMPOSE_FILE=compose.yml:tailscale/compose.yml
QUESTKEEP_PUBLIC_URL=https://questkeep.your-network.ts.net
QUESTKEEP_TAILSCALE_KEY_FILE=/home/you/questkeep-tailscale-key
QUESTKEEP_VERSION=the-version
```

- **Write it before the first start.** Without the first two lines, `docker compose up` leaves Tailscale out, fails halfway, and can leave the server down.
- **This is the one place for the version.** Do not `export` it or any other setting. An exported value wins over the file, and the next terminal does not have it.
- On Windows, write the path to the key as `C:/Users/you/questkeep-tailscale-key`.
- To use `compose.override.yml` as well, add `:compose.override.yml` to the second line. Once that line is there, Compose no longer finds the file by itself.

This shows what the settings add up to. It must name the version you expect and, with Tailscale, `tailscale/tailscale`:

```
docker compose config --images
```

## What needs the owner

No script does these for you, and nobody should do them without asking you.

| Step | When | Why |
| --- | --- | --- |
| Approve the trial, and later the install you keep | Before each | Each one is a separate decision |
| Choose the machine. It needs Docker with Compose, an encrypted disk, and to stay on | Before the trial | If it is off, Questkeep is off |
| Choose the name people open | Before anyone installs the app | It becomes public in a list of certificates. Changing it later means everyone installs and signs in again |
| Turn on MagicDNS and HTTPS certificates in the Tailscale console | Once | Secure sign-in and the home screen app need HTTPS |
| Make a Tailscale auth key and save it in a file | For each new install | It lets one machine join your network |
| Choose who gets an account, and who else can look after the server | Before inviting anyone | Two people can then help each other back in |
| Make the backup key, and keep two copies away from the server | Before real tasks | Without it nobody can open a backup |
| Choose where backups go, including one place off the machine | Before real tasks | A copy on the same disk does not count |
| Restore one backup on another machine and open last week's tasks | Before real tasks, then every three months | Until then you only hope that it works |
| Start each upgrade | When you have time to go back | It stops the server for a moment |

## HTTPS

Questkeep speaks plain HTTP and needs something in front of it. Anything but `localhost` must use `https`, and the server refuses to start otherwise.

With Tailscale, `deploy/tailscale/compose.yml` adds a container that joins your network, gets a certificate, and passes requests on. No port opens on your machine, and nothing is open to the internet.

- **Names are public.** Every certificate goes into a public list, with the name of the machine and of your network. Choose a name that says nothing private. People outside your network can read the name and cannot open it.
- **Certificates last 90 days.** Tailscale Serve renews them by itself while the container runs.
- **The machine's own sign-in to Tailscale ends after 180 days,** unless your network has another setting. For an install you keep, open the machine in the Tailscale console and turn off key expiry. Otherwise the address stops working one day, with the data unharmed.
- **The auth key is needed once.** After the first start the machine knows itself from the `tailscale-state` volume. A key that works once is then used up. Leave its file where it is, because Compose looks for it.

With another proxy, leave that file out. Give the proxy a fixed address, name only that address in `QUESTKEEP_TRUSTED_PROXIES`, and have it set `X-Forwarded-For` itself instead of passing on what it was told.

## Versions

A version is a commit, or a tag once there are releases. Name the image after it, so you can always tell what runs and go back to it. This prints the name for the files you have:

```
git describe --tags --always --dirty
```

Put it after `QUESTKEEP_VERSION=` in the settings file. `-dirty` at the end means that the folder holds changes of your own. Do not run such an image for the household. Then build, and ask the image which version it holds:

```
docker compose build
docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.version"}}' questkeep-server:the-version
```

`docker compose images web` shows what runs now. Keep the image before the current one until you are sure.

The same files build for Intel and AMD machines and for 64-bit ARM, such as a Raspberry Pi. Docker builds for the machine it is on. To build for the other kind, name it:

```
docker buildx build --platform linux/arm64 --build-arg QUESTKEEP_VERSION=the-version -f ../server/Dockerfile -t questkeep-server:the-version-arm64 --load ..
```

### Ready-made images: a proposal

Today each owner builds the image. Nothing publishes one, and no workflow for it exists. This is what publishing would look like. It needs its own review and the project owner's approval, like any other release:

1. Someone with write access pushes a version tag on a commit of `main` that passed every check.
2. A workflow that runs only for such tags builds both kinds, and runs both rehearsals against the Intel one.
3. A GitHub environment holds it there until the project owner approves.
4. It publishes one image for both kinds to GitHub's registry, with a signed record of which commit and workflow made it. Only this last job may write packages.
5. The release notes give the image's digest, and an owner pins that. There is no `latest`, so nothing moves by itself.

## Upgrade

Build the new version while the old one still runs, then stop, back up, and switch. People cannot use Questkeep from the stop until the new version answers. Read what changed first.

1. Write down the version that runs now. You need it to go back. Then get the new files, and print the new version.

   ```
   docker compose images web
   git fetch
   git checkout the-new-version
   git describe --tags --always --dirty
   ```

   Change `QUESTKEEP_VERSION` in the [settings file](#settings) to what the last command printed, and check that this names it:

   ```
   docker compose config --images
   ```

2. Build it. The old version keeps running. If the build fails, check out the old version and change the settings file back.

   ```
   docker compose build
   ```

3. Stop the server, and only then take the backup, so that it holds everything people saved. [Backups](BACKUP.md) explains the folder.

   ```
   docker compose stop web
   bash nightly-backup.sh /path/to/backups
   ```

   Write down the file it names, and move it into a subfolder, so the nightly script does not remove it after 14 days. If the backup fails, do not go on. `docker compose start web` starts the old version again. Then check out the old version and change the settings file back.

4. Start the new version.

   ```
   docker compose up -d --wait
   ```

   If this fails, [go back](#go-back).

5. Check it. The last line should be `Everything stored agrees.` Then open Questkeep, sign in, and finish one task.

   ```
   docker compose ps
   docker compose exec web python manage.py check_records
   ```

## Go back

Going back means the old version with the backup from the upgrade. An upgrade can change the database in ways the old version does not know. The old version would start on it anyway, so never switch the image alone. What people saved since the upgrade is set aside, not merged. Go back soon or not at all. Keep this page open, because the old files may not have it.

1. Return to the old files.

   ```
   git checkout the-old-version
   ```

   Change `QUESTKEEP_VERSION` in the settings file back to the old version, and check it:

   ```
   docker compose config --images
   ```

   Do not go on until this names the old version. With the new one, the restore would succeed and upgrade the backup again.

2. Remove the new version's containers. The data stays.

   ```
   docker compose rm -sf web migrate
   ```

3. Restore the backup from the upgrade, as [Restore a backup](BACKUP.md#restore-a-backup) describes. The server stays off until then. The script starts the old version when the data is back, which can take half a minute. Do not start the server yourself, even if it fails. Fix what it names and run it again.

4. Check it in the same way as after an upgrade. Everybody signs in again.

The data from after the upgrade stays in the database under another name, and the script prints that name. Keep it until you know that nobody misses anything.

`bash rehearse-upgrade.sh an-older-version` practices this on a throwaway install with a name of its own, from an older commit to the current one and back. It uses a port on your machine instead of Tailscale, and backups without encryption.
