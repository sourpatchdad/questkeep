# A trial on your own phones

An install to try Questkeep on real devices with made-up tasks. It has its own name, its own database, and a notice on every page. At the end you delete all of it. Nothing moves from a trial to the install you keep.

It runs on any computer with Docker. Phones reach it over [Tailscale](https://tailscale.com), a private network between your own devices. Nothing is open to the internet or to your home network.

## The plan

| | |
| --- | --- |
| Who | The owner, who runs it, and one or two people who will use Questkeep later |
| Devices | At least one iPhone or iPad, one Android phone, and one computer. Use the phones people carry |
| Data | Made-up tasks only. The notice on every page says so |
| How long | Three to seven days, so that repeating tasks come around and someone uses it half asleep |
| It passes when | Every row under [What to try](#what-to-try) did what it should on an iPhone and an Android phone, nothing anyone saved went missing, and `check_records` agrees at the end |
| It stops early when | Someone sees another person's tasks, or something saved is lost or paid twice. Keep the install and write down what happened before you end it |

A trial that passes does not start real use. That waits for a practiced restore.

## Before you start

The owner does these:

1. In the Tailscale admin console, under DNS, turn on MagicDNS and HTTPS certificates. Tailscale's names end up in a public list, so choose one that says nothing private. These steps use `questkeep-trial`.
2. Under Settings and then Keys, make an auth key. Leave Reusable and Ephemeral off, and choose one day. Tailscale forgets an ephemeral machine within an hour of it going to sleep, and the key works only once.
3. Save the key, and nothing else, in a file outside this repository. Nobody else should be able to read it.
4. Set the computer so that it does not sleep while you test.

Everyone installs Tailscale on their phone and signs in to the same network.

## Start it

Make a file that holds the trial's settings. Change the last three lines inside it first: the folder of this repository, the key file, and the address. The address is the name from step 1 and the name of your network, which the DNS page shows. Keep the quotes, because a folder name can hold a space. The two paths are written for Git Bash on Windows, where `/c/Users` means `C:\Users`. On Linux they look like `/home/you/questkeep`, and on a Mac like `/Users/you/questkeep`. Then paste all of it into `bash`:

```
cat > ~/questkeep-trial.sh <<'END'
trial() (
  export COMPOSE_PROJECT_NAME=questkeep-trial COMPOSE_PATH_SEPARATOR=:
  export COMPOSE_FILE=compose.yml:tailscale/compose.yml
  export QUESTKEEP_TRIAL=yes QUESTKEEP_VERSION=trial QUESTKEEP_TAILSCALE_NAME=questkeep-trial
  export QUESTKEEP_TAILSCALE_KEY_FILE="$trial_key" QUESTKEEP_PUBLIC_URL="$trial_address"
  export QUESTKEEP_FRONT=172.30.92.0/24 QUESTKEEP_FRONT_OTHERS=172.30.92.128/25 QUESTKEEP_TAILSCALE_AT=172.30.92.2
  cd "$trial_folder/deploy" && docker compose "$@"
)
trial_folder="/c/Users/you/questkeep"
trial_key="/c/Users/you/questkeep-trial-key"
trial_address="https://questkeep-trial.your-network.ts.net"
END
```

Read that file in each new terminal. It adds a command named `trial`, which touches only the trial, also on a computer that runs another Questkeep:

```
source ~/questkeep-trial.sh
```

Then start it, and make a link for the first account:

```
trial up -d --build --wait
trial exec web python manage.py invite --admin
```

The link works once. Open it on your own phone. Then invite everyone else in the app, under Settings and then People on this server.

The first page can take a minute, while Tailscale gets a certificate. If it does not open, look at `trial logs tailscale`, and check that Tailscale is on in the phone.

### When the computer slept or restarted

Start Docker if it does not start by itself, and wait a minute. The address comes back with everything in it. If it does not, run `trial up -d --wait`.

If `trial logs tailscale` says that it needs a login, the machine lost its place on your network. Remove it in the Tailscale console, so the new one can have the same name. Make a new key, save it in the same file, and let the machine join again:

```
trial rm -sf tailscale
docker volume rm questkeep-trial_tailscale-state
trial up -d --wait
```

Tasks and accounts are not in that volume and stay. If the address now ends in `-1`, the old machine was still in the console. Remove both there and do this again.

## What to try

Write down the phone, its system version, what happened, and what `git rev-parse --short HEAD` says on the computer.

| Try | What should happen |
| --- | --- |
| Open the address, sign in, close the browser, open it again | You are still signed in, and the trial notice shows on every page |
| Add Questkeep to the home screen and open it from there | It opens without the browser's bars. On an iPhone you sign in once more |
| Add ten tasks, some that repeat. Finish, undo, skip, and edit them | Lists, dates, and coins agree, also after a reload |
| Leave it open past midnight | Today turns to the new day, and yesterday's unfinished tasks show as overdue |
| Open the app on two devices and change a task on one | The other shows it within 10 seconds, while it is open |
| Turn on airplane mode, add a task, and turn it off again | The app says that it is not connected, and keeps what you typed |
| Turn Tailscale off and on again | The same |
| Make the text larger, turn the phone sideways, and use the dark theme | Nothing is cut off or hidden |
| Type a long note, then lock the phone for a few minutes | The note is still there |
| Use VoiceOver or TalkBack to add a task and finish it | Each step is read out. Two questions are not announced yet, see [Accessibility](ACCESSIBILITY.md) |
| Save a backup under Settings. Open the browser version, and restore the file there | The same tasks and the same coins |
| Ask for a recovery link for someone, and use it | They choose a new password, and their other devices are signed out |
| Make a shared space under Settings and then Spaces, and invite the other person by username | Their app shows the invitation, and you see them in the space once they join |
| Give them a task there, and have them finish it | You see that it is done, and the coins go to them |
| Change the same task on both phones at about the same time | Nobody's change goes missing without a word |
| Remove the other person from the space | The space leaves their app, and its open tasks belong to everyone again |
| Look for someone else's personal tasks in your account | You find none |

There are no notifications while the app is closed.

## End it

First ask the server whether everything it holds agrees, and write the answer down with your notes:

```
trial exec web python manage.py check_records
```

Then delete the trial's database, its secrets, and its image. This cannot be undone. It reaches nothing but the trial:

```
trial down -v
docker image rm questkeep-server:trial
```

Three things are left:

1. Remove the machine in the Tailscale console. Until you do, it stays on the list of your network.
2. Delete the key file and `~/questkeep-trial.sh`.
3. On each phone, remove the icon from the home screen.
