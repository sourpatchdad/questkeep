# A trial on your own phones

An install to try Questkeep on real devices with made-up tasks. It has its own name, its own database, and a notice on every page. At the end you delete all of it. Nothing moves from a trial to the install you keep.

It runs on any computer with Docker, which has to stay on while you test. Phones reach it over [Tailscale](https://tailscale.com), a private network between your own devices. Nothing is open to the internet or to your home network.

## Before you start

1. In the Tailscale admin console, under DNS, turn on MagicDNS and HTTPS certificates. Tailscale publishes the names of machines that use HTTPS in a public list, so choose a name that says nothing private.
2. Under Settings and then Keys, make an auth key. Leave Reusable off, turn on Ephemeral, and choose one day. With Ephemeral, Tailscale forgets the machine soon after the trial stops.
3. Save the key, and nothing else, in a file outside this repository. Nobody else should be able to read it.
4. Install Tailscale on each phone and sign in to the same network.

## Start it

The address is the name you choose and the name of your network, which the DNS page shows. Run these in `bash`, from the `deploy` folder:

```
export COMPOSE_PROJECT_NAME=questkeep-trial
export COMPOSE_PATH_SEPARATOR=:
export COMPOSE_FILE=compose.yml:tailscale/compose.yml
export QUESTKEEP_TRIAL=yes
export QUESTKEEP_TAILSCALE_NAME=questkeep-trial
export QUESTKEEP_TAILSCALE_KEY_FILE=/path/to/the/key
export QUESTKEEP_PUBLIC_URL=https://questkeep-trial.your-network.ts.net

docker compose up -d --build --wait
docker compose exec web python manage.py invite --admin
```

The last command prints a link that works once. Open it on your own phone to make the first account. Then invite everyone else in the app, under Settings and then People on this server.

The first page can take a minute, while Tailscale gets a certificate. If it does not open, look at `docker compose logs tailscale`, and check that Tailscale is on in the phone.

## What to try

Write down the phone, its system version, and what happened.

| Try | What should happen |
| --- | --- |
| Open the address, sign in, close the browser, open it again | You are still signed in, and the trial notice shows on every page |
| Add Questkeep to the home screen and open it from there | It opens without the browser's bars. On an iPhone you sign in once more |
| Add ten tasks, some that repeat. Finish, undo, skip, and edit them | Lists, dates, and coins agree, also after a reload |
| Open the app on two devices and change a task on one | The other shows it within 10 seconds, while it is open |
| Turn on airplane mode, add a task, and turn it off again | The app says that it is not connected, and keeps what you typed |
| Turn Tailscale off and on again | The same |
| Make the text larger, turn the phone sideways, and use the dark theme | Nothing is cut off or hidden |
| Type a long note, then lock the phone for a few minutes | The note is still there |
| Use VoiceOver or TalkBack to add a task and finish it | Each step is read out. Two questions are not announced yet, see [Accessibility](ACCESSIBILITY.md) |
| Save a backup under Settings. Open the browser version, and restore the file there | The same tasks and the same coins |
| Ask for a recovery link for someone, and use it | They choose a new password, and their other devices are signed out |

There are no shared spaces yet and no notifications while the app is closed.

## End it

Check the name first, because this deletes the trial's database, its secrets, and its place on the network:

```
echo "$COMPOSE_PROJECT_NAME"
docker compose down -v
```

Delete the key file. If the machine still shows in the Tailscale console, remove it there. On each phone, remove the icon from the home screen.
