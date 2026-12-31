"""How the server answers, what it writes in its log, and what its database user may do."""

import json
import logging
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import psycopg
import pytest
from django.conf import settings
from django.core.management import CommandError, call_command
from django.db import connection
from django.db.migrations.recorder import MigrationRecorder
from django.http import Http404
from django.test import Client, RequestFactory
from ninja import NinjaAPI
from ninja.errors import AuthenticationError, HttpError

import make_secrets
from household.management.commands import contract
from household.models import ServerState
from questkeep.api import api, broken
from rules.errors import STATUS, Refused
from rules.shapes import TaskDraft

ROOT = Path(__file__).resolve().parents[1]
ask = Client()


def test_the_api_contract_is_up_to_date() -> None:
    assert contract.FILE.read_text(encoding="utf-8") == contract.text(), "Run: uv run python manage.py contract --settings=tests.settings"


def test_version() -> None:
    assert ask.get("/api/version").json() == {"version": settings.VERSION}


@pytest.mark.parametrize("path", ["/api/nothing", "/nothing", "/admin/", "/api/docs", "/api/openapi.json"])
def test_an_unknown_address_answers_in_the_same_shape(path: str) -> None:
    answer = ask.get(path)
    assert (answer.status_code, answer.json()["code"]) == (404, "not-found")


def test_an_app_from_before_an_upgrade_is_told_to_reload() -> None:
    tell = lambda **h: ask.get("/api/version", headers=h).status_code  # noqa: E731
    assert (tell(), tell(**{"Questkeep-App": str(settings.OLDEST_APP)}), tell(**{"Questkeep-App": "x"})) == (200, 200, 200)
    old = ask.get("/api/version", headers={"Questkeep-App": str(settings.OLDEST_APP - 1)})
    assert (old.status_code, old.json()["code"]) == (426, "update-needed")


@pytest.fixture
def built(tmp_path: Path, settings: Any) -> Client:
    """A server that has the app: one page and the files it needs."""
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("<title>Questkeep</title>", encoding="utf-8")
    (tmp_path / "assets/index-AbCd_12-.js").write_text("1", encoding="utf-8")
    (tmp_path / "icon.png").write_bytes(b"1")
    settings.APP_DIR = settings.WHITENOISE_ROOT = tmp_path
    return Client()


def test_the_server_serves_the_app(built: Client) -> None:
    for place in ("/", "/join", "/recover"):
        page = built.get(place)
        assert (page.status_code, page["Cache-Control"]) == (200, "no-store")
        assert b"<title>Questkeep" in page.content
        policy = page["Content-Security-Policy"]
        assert "script-src 'self';" in policy and "default-src 'none'" in policy and "unsafe" not in policy
    assert "immutable" in built.get("/assets/index-AbCd_12-.js")["Cache-Control"]
    assert built.get("/icon.png")["Cache-Control"] == "max-age=0, public"
    assert built.get("/assets/gone.js").json()["code"] == "not-found"


def test_a_server_without_the_app_says_so(settings: Any) -> None:
    settings.APP_DIR = Path("nowhere")
    assert ask.get("/").content == b"The Questkeep server is running. The app is not built.\n"


@pytest.mark.parametrize("code", STATUS)
def test_every_refusal_has_a_status_and_words(code: str) -> None:
    answer = api.on_exception(RequestFactory().get("/"), Refused(code, "Because."))
    assert (answer.status_code, json.loads(answer.content)) == (STATUS[code], {"code": code, "message": "Because."})


def _try_an_endpoint(body: object) -> tuple[int, dict[str, str]]:
    """A task endpoint of the kind the next phase adds, using the real handlers."""
    trial = NinjaAPI(urls_namespace="trial")
    trial._exception_handlers = api._exception_handlers

    @trial.post("/tasks")
    def add(request, draft: TaskDraft) -> dict[str, str]:
        return {"title": draft.title}

    pattern = next(p for p in trial.urls[0] if str(p.pattern) == "tasks")
    request = RequestFactory().post("/tasks", body if isinstance(body, str) else json.dumps(body), content_type="application/json")
    answer = pattern.callback(request)
    return answer.status_code, json.loads(answer.content)


DRAFT = {
    "title": "Private birthday plans", "notes": "", "listId": None, "dueDate": None, "dueTime": None, "timezone": "UTC", "reminder": None,
    "priority": 0, "tags": [], "assigneeId": None, "effort": "small", "subtasks": [], "recurrence": None,
}  # fmt: skip


@pytest.mark.parametrize(
    "body",
    [
        {**DRAFT, "coins": 500},
        {**DRAFT, "actor": "someone else"},
        {**DRAFT, "priority": "0"},
        {**DRAFT, "priority": True},
        {**DRAFT, "title": None},
        {**DRAFT, "notes": "a\0b"},
        {**DRAFT, "title": "half an emoji \ud83d"},
        {**DRAFT, "recurrence": {"kind": "sometimes"}},
        {k: v for k, v in DRAFT.items() if k != "title"},
        [],
        "not json",
    ],
)
def test_a_request_of_the_wrong_shape_is_refused_and_not_logged(body: object, caplog: pytest.LogCaptureFixture) -> None:
    status, answer = _try_an_endpoint(body)
    assert (status, answer["code"]) == (422, "invalid")
    assert "birthday" not in caplog.text + json.dumps(answer)


def test_a_field_nobody_knows_does_not_reach_the_log(caplog: pytest.LogCaptureFixture) -> None:
    assert _try_an_endpoint({**DRAFT, "birthday\nforged line": 1})[0] == 422
    assert "extra_forbidden" in caplog.text
    assert "birthday" not in caplog.text
    assert "forged" not in caplog.text


@pytest.mark.parametrize("name", ["django.request", "django.security.csrf", "django.security.DisallowedHost"])
def test_django_does_not_log_the_address_of_a_refused_request(name: str) -> None:
    assert not logging.getLogger(name).isEnabledFor(logging.ERROR)


@pytest.mark.parametrize(
    ("error", "code"),
    [(AuthenticationError(), "signed-out"), (Http404(), "not-found"), (HttpError(400, "x"), "invalid"), (HttpError(429, "x"), "slow-down")],
)
def test_what_the_framework_refuses_has_the_same_shape(error: Exception, code: str) -> None:
    answer = api.on_exception(RequestFactory().get("/"), error)
    assert (answer.status_code, json.loads(answer.content)["code"]) == (STATUS[code], code)


def test_a_request_of_the_right_shape_is_read() -> None:
    assert _try_an_endpoint(DRAFT) == (200, {"title": DRAFT["title"]})
    assert _try_an_endpoint({**DRAFT, "title": "A whole emoji 🐟"})[0] == 200


def test_a_crash_says_nothing_private(caplog: pytest.LogCaptureFixture) -> None:
    try:
        raise ValueError("Private birthday plans")
    except ValueError as e:
        with caplog.at_level(logging.DEBUG):
            answer = broken(RequestFactory().get("/"), e)
    assert (answer.status_code, json.loads(answer.content)["code"]) == (500, "server-error")
    assert "ValueError at test_server.py" in caplog.text
    assert "birthday" not in caplog.text + answer.content.decode()


def test_alive_needs_no_database() -> None:
    assert ask.get("/healthz").status_code == 200


@pytest.mark.django_db
def test_ready_only_with_the_schema_this_version_needs() -> None:
    assert ask.get("/readyz").status_code == 200
    call_command("ready")
    MigrationRecorder(connection).migration_qs.filter(app="household").delete()
    assert ask.get("/readyz").status_code == 503
    with pytest.raises(CommandError):
        call_command("ready")


FORBIDDEN = [
    "CREATE TABLE x (a int)",
    "DROP TABLE household_space",
    "ALTER TABLE household_space ADD y int",
    "DELETE FROM django_migrations",
    "DELETE FROM household_ledgerentry",
    "UPDATE household_ledgerentry SET coins = 1",
    "TRUNCATE household_ledgerentry",
    "CREATE ROLE z",
]


@pytest.mark.django_db
def test_after_a_restore_every_device_loads_again() -> None:
    call_command("after_restore", verbosity=0)
    first = ServerState.objects.get().epoch
    call_command("after_restore", verbosity=0)
    second = ServerState.objects.get().epoch
    assert second != first
    MigrationRecorder(connection).record_applied("household", "9999_future")
    with pytest.raises(CommandError, match="newer version"):
        call_command("after_restore", verbosity=0)
    assert ServerState.objects.get().epoch == second


@pytest.mark.django_db(transaction=True)
def test_the_app_cannot_change_the_schema(tmp_path: Path) -> None:
    (tmp_path / "password").write_text("made-up-app")
    for _ in range(2):
        call_command("prepare", app_user="questkeep_app_test", app_password_file=tmp_path / "password", verbosity=0)
    at = connection.settings_dict
    login = {"host": at["HOST"], "port": at["PORT"], "dbname": at["NAME"], "user": "questkeep_app_test", "password": "made-up-app"}
    try:
        with psycopg.connect(**login, autocommit=True) as app:
            assert app.execute("SELECT count(*) FROM household_serverstate").fetchone() == (1,)
            app.execute("UPDATE household_space SET rev = rev + 1")
            for statement in FORBIDDEN:
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    app.execute(statement)
    finally:
        with connection.cursor() as cursor:
            cursor.execute("DROP OWNED BY questkeep_app_test; DROP ROLE questkeep_app_test")


@pytest.mark.django_db
def test_no_migration_is_missing() -> None:
    call_command("makemigrations", check=True, dry_run=True, verbosity=0)


@pytest.mark.parametrize(
    ("change", "says"),
    [
        ({"QUESTKEEP_PUBLIC_URL": "http://questkeep.example"}, "Only localhost may use http"),
        ({"QUESTKEEP_PUBLIC_URL": "questkeep.example"}, "must look like"),
        ({"QUESTKEEP_PUBLIC_URL": "https://questkeep.example/app"}, "must look like"),
        ({"QUESTKEEP_PUBLIC_URL": "https://Questkeep.example"}, "must look like"),
        ({"QUESTKEEP_PUBLIC_URL": "https://questkeep.example:443"}, "must look like"),
        ({"QUESTKEEP_PUBLIC_URL": "https://questkeep.example?x=1"}, "must look like"),
        ({"QUESTKEEP_PUBLIC_URL": "https://me:pw@questkeep.example"}, "must look like"),
        ({"QUESTKEEP_PUBLIC_URL": "https://questkeep.example:x"}, "must look like"),
        ({"QUESTKEEP_PUBLIC_URL": "https://questkeep.example:8443/"}, None),
        ({"QUESTKEEP_TRUSTED_PROXIES": "my-proxy"}, "QUESTKEEP_TRUSTED_PROXIES must list"),
        ({"QUESTKEEP_SECRET_KEY_FILE": "nowhere"}, "QUESTKEEP_SECRET_KEY_FILE must name"),
        ({"QUESTKEEP_PUBLIC_URL": "https://questkeep.example"}, None),
    ],
)
def test_a_bad_setting_stops_the_server_and_says_why(change: dict[str, str], says: str | None) -> None:
    code = "from questkeep import settings as s; print(s.SESSION_COOKIE_NAME, s.SESSION_COOKIE_SECURE, s.CSRF_COOKIE_SECURE)"
    done = subprocess.run([sys.executable, "-c", code], cwd=ROOT, env={**os.environ, **change}, capture_output=True, text=True, check=False)
    if says:
        assert says in done.stderr
    else:
        assert done.stdout.split() == ["__Host-questkeep", "True", "True"]


def test_django_finds_nothing_unsafe_in_the_settings_for_a_real_address() -> None:
    env = {**os.environ, "QUESTKEEP_PUBLIC_URL": "https://questkeep.example", "DJANGO_SETTINGS_MODULE": "tests.settings"}
    command = [sys.executable, "manage.py", "check", "--deploy", "--fail-level", "WARNING"]
    done = subprocess.run(command, cwd=ROOT, env=env, capture_output=True, text=True, check=False)
    assert done.returncode == 0, done.stderr


def test_a_wrong_host_name_is_refused_quietly(caplog: pytest.LogCaptureFixture) -> None:
    answer = ask.get("/api/version", headers={"host": "elsewhere.example"})
    assert (answer.status_code, answer.json()["code"]) == (422, "invalid")
    assert "elsewhere" not in caplog.text


def test_secrets_are_made_once_and_only_where_needed(tmp_path: Path) -> None:
    # What a first start leaves when it is cut short.
    (tmp_path / "web").mkdir()
    (tmp_path / "web" / "app-password.new").write_text("half")
    make_secrets.main(tmp_path)
    made = {str(p.relative_to(tmp_path).as_posix()): p.read_text() for p in tmp_path.rglob("*") if p.is_file()}
    assert set(made) == {
        "postgres/owner-password",
        "migrate/owner-password",
        "migrate/app-password",
        "migrate/secret-key",
        "web/app-password",
        "web/secret-key",
    }
    assert len(set(made.values())) == 3
    assert all(len(v) >= 60 for v in made.values())
    make_secrets.main(tmp_path)
    assert made == {str(p.relative_to(tmp_path).as_posix()): p.read_text() for p in tmp_path.rglob("*") if p.is_file()}
    for p in tmp_path.rglob("*"):
        p.chmod(0o700)  # Windows will not replace a read-only file. Linux, where this runs, does.
    make_secrets.main(tmp_path, ["secret-key"])
    now = {str(p.relative_to(tmp_path).as_posix()): p.read_text() for p in tmp_path.rglob("*") if p.is_file()}
    assert {name for name in made if made[name] != now[name]} == {"migrate/secret-key", "web/secret-key"}
    assert now["migrate/secret-key"] == now["web/secret-key"]
    (tmp_path / "web" / "app-password").unlink()
    with pytest.raises(SystemExit):
        make_secrets.main(tmp_path)
    make_secrets.main(tmp_path, ["app-password"])
    make_secrets.main(tmp_path)
    for p in tmp_path.rglob("*"):
        p.chmod(0o700)
    (tmp_path / "web" / "app-password").unlink()
    (tmp_path / "migrate" / "owner-password").unlink()
    with pytest.raises(SystemExit, match=r"new-secrets\.sh owner-password app-password"):
        make_secrets.main(tmp_path)
    key = (tmp_path / "web" / "secret-key").read_text()
    make_secrets.main(tmp_path, ["owner-password"])
    for name, places in make_secrets.FILES.items():
        assert len({(tmp_path / folder / name).read_text() for folder, _ in places}) == 1
    assert (tmp_path / "web" / "secret-key").read_text() == key


def test_a_saved_signing_key_goes_back_whole_or_not_at_all(tmp_path: Path) -> None:
    make_secrets.main(tmp_path)
    before = (tmp_path / "web" / "secret-key").read_text()
    for p in tmp_path.rglob("*"):
        p.chmod(0o700)

    def put_back(copy: str) -> int:
        command = [sys.executable, make_secrets.__file__, str(tmp_path), "--put-back", "secret-key"]
        return subprocess.run(command, input=copy, text=True, capture_output=True, check=False).returncode

    for wrong in ("", before[:-1], before + "x", before[:-1] + " ", f"{before}\n{before}"):
        assert put_back(wrong) != 0
        assert (tmp_path / "web" / "secret-key").read_text() == before
    saved = "k" * 64
    assert put_back(saved + "\n") == 0
    assert (tmp_path / "web" / "secret-key").read_text() == (tmp_path / "migrate" / "secret-key").read_text() == saved
    assert (tmp_path / "web" / "app-password").read_text() != saved


def test_a_broken_request_leaves_its_kind_in_the_log_and_not_its_content(caplog: pytest.LogCaptureFixture) -> None:
    """gunicorn itself writes these, before the app sees the request. Its own messages repeat what was sent."""
    import runpy

    log = logging.getLogger("gunicorn.error")
    before = list(log.filters)
    runpy.run_path(str(Path(__file__).parents[1] / "gunicorn.conf.py"))
    try:
        raise ValueError("Invalid HTTP request line: 'marsh lantern 42'")
    except ValueError as e:
        log.warning(f"Invalid request from ip=2001:db8::1: {e}")
        log.exception("Error handling request %s %s", "GET", "/marsh lantern 42")
        log.warning("Something else entirely")
    finally:
        log.filters = before
    assert "marsh lantern" not in caplog.text
    assert "Invalid request from ip=2001:db8::1: ValueError" in caplog.text
    assert "Error handling request: ValueError at test_server.py:" in caplog.text
    assert "Something else entirely" in caplog.text
