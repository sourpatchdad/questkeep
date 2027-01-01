# The household server

This is the start of the server described in [Household alpha](../docs/HOUSEHOLD-ALPHA.md). It has accounts, tasks, characters, the shop, the app that uses them, and a way to bring your personal space over from the browser version and to take it out again. People can share a space, such as a household, by inviting each other. It has no notifications once the app is closed. Do not keep anything in it that you need, and do not put it where other people can reach it.

## Run it

You need Docker with Compose. From the top of the repository:

```
cd deploy
docker compose up -d --build --wait
```

The first start makes the passwords and prepares the database.

There is no open setup page. The first person to look after the server gets a link from the command line, opens it, and makes an account. That person invites everyone else in the app, under Settings and then People on this server:

```
docker compose exec web python manage.py invite --admin
```

If nobody who looks after the server can sign in, this makes a link to choose a new password. It works once, for an hour:

```
docker compose exec web python manage.py recovery_link their-username
```

When the owner of a shared space is gone for good, or a space was deleted by mistake, this lists the spaces and mends them. It shows names and owners, and nothing that is inside:

```
docker compose exec web python manage.py spaces list
docker compose exec web python manage.py spaces hand-over the-id-of-the-space their-username
docker compose exec web python manage.py spaces bring-back the-id-of-the-space
```

```
docker compose logs
docker compose down
```

`down` keeps the database and the secrets. `down -v` deletes both for good. [Backups, secrets, and recovery](../docs/BACKUP.md) covers the rest of looking after a server.

| Setting | Default | What it does |
| --- | --- | --- |
| `QUESTKEEP_PUBLIC_URL` | `http://localhost:8080` | The one address people open. Anything but localhost must use `https` |
| `QUESTKEEP_BIND` | `127.0.0.1` | The address on this machine that accepts connections |
| `QUESTKEEP_PORT` | `8080` | The port on this machine. If you change it for local use, change the public address to match |
| `QUESTKEEP_TRUSTED_PROXIES` | None | The address of your proxy, such as `172.18.0.5`. Give the proxy a fixed address and name only that one. A whole Docker network includes its gateway, and then anyone who reaches the server past the proxy can claim any address. Sign-in slows down after many wrong tries from one address. Without this, everyone behind the proxy counts as one address |
| `QUESTKEEP_VERSION` | `local` | The image tag, and the version written inside the image. See [Versions](../docs/DEPLOY.md#versions) |
| `QUESTKEEP_TRIAL` | `no` | `yes` says on every page that this is a trial and that everything in it will be deleted. [A trial on your own phones](../docs/TRIAL.md) uses it |

Put them in `deploy/.env`, one `NAME=value` per line. Compose and the scripts read it wherever they are started from, and Git ignores it. None of these is a secret, and no secret belongs in that file. Put anything else that belongs to one machine in `deploy/compose.override.yml`, which Git ignores and Compose reads by itself. The server speaks plain HTTP and expects a proxy in front of it for HTTPS.

| Service | What it does |
| --- | --- |
| `secrets` | Makes two database passwords and a signing key on the first start. Each service gets only the ones it uses |
| `postgres` | Holds the data. It has no port on your machine and no way out to the internet |
| `migrate` | Upgrades the database, then stops |
| `web` | Answers requests, as a database user who cannot change tables. It will not start on a database that still needs an upgrade |

`/healthz` answers while the process is up. `/readyz` answers when the database is there and matches this version.

## Work on it

You need [uv](https://docs.astral.sh/uv/) 0.10 or newer, which fetches Python 3.14, and a throwaway PostgreSQL:

```
docker run -d --name questkeep-test-db -p 127.0.0.1:5432:5432 -e POSTGRES_PASSWORD=made-up postgres:18
cd server
uv sync
uv run ruff check .
uv run ruff format --check .
uv run mypy
uv run pytest
```

`QUESTKEEP_DB_PORT` points the tests at another port. Parts of the suite can run at the same time when each has its own `QUESTKEEP_TEST_PART`, such as `_a`. `QUESTKEEP_ROUNDS=200` runs the two-at-once tests as often as CI does.

To work on the app against a server, build it with `npm run build:server` at the top of the repository. The server hands out what it finds in `dist-server`.

The browser tests can run against that build and a real server. `tests/serve.py` starts one with a database of its own, called `questkeep_browser`, which it empties each time. It has controls for tests, such as a way in without a password, and it is not in the image:

```
E2E_BUILD=server npm run test:e2e
```

`manage.py check_records` reads the whole database and lists anything that does not agree with [What must always be true](../docs/INVARIANTS.md). It changes nothing.

```
rules/       Dates, repeats, permissions, and checks as plain functions. No Django, no database
household/   Tables, accounts, tasks, reminders, coins, and writing.py, which every change to a space goes through
questkeep/   Settings, the API, and health
tests/       Run against a real PostgreSQL, because the locks and constraints are the point
```

- Every read starts from `Space.objects.visible_to(person)`. Every write goes through `changing()`, which locks, checks that the person is active and in every space named, and saves all of it or none.
- A request that would act twice goes through `once()` with the key the app sent and the spaces it is about.
- Refuse with `Refused(code, message)`. The message is for the person using the app.
- An endpoint needs someone signed in unless it says `auth=None`. `request.auth` is their `SignIn`. Add a row for every kind of person to the table in `tests/test_accounts.py` or `tests/test_tasks.py`, or the tests fail.
- Never log what someone typed.
- After a change to the models: `uv run python manage.py makemigrations --settings=tests.settings`. After a change to the API: `uv run python manage.py contract --settings=tests.settings`.
