"""Bring the database up to date and let the app use it. Runs as the database's owner, before the app starts."""

from pathlib import Path
from typing import Any

from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandParser
from django.db import connection, transaction
from psycopg import sql

from household import reminders
from household.models import ServerState


def allow_app(role: str, password: str) -> None:
    """The app may read and write rows. It may not change tables, or mark an upgrade as done."""
    who, database = sql.Identifier(role), sql.Identifier(connection.settings_dict["NAME"])
    with transaction.atomic(), connection.cursor() as cursor:
        cursor.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", [role])
        verb = sql.SQL("ALTER" if cursor.fetchone() else "CREATE")
        for statement in (
            sql.SQL("{} ROLE {} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD {}").format(verb, who, sql.Literal(password)),
            sql.SQL("GRANT CONNECT ON DATABASE {} TO {}").format(database, who),
            sql.SQL("REVOKE CREATE ON SCHEMA public FROM PUBLIC"),
            sql.SQL("GRANT USAGE ON SCHEMA public TO {}").format(who),
            sql.SQL("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO {}").format(who),
            sql.SQL("GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO {}").format(who),
            sql.SQL("REVOKE INSERT, UPDATE, DELETE ON django_migrations FROM {}").format(who),
            sql.SQL("REVOKE UPDATE, DELETE, TRUNCATE ON household_ledgerentry FROM {}").format(who),
        ):
            cursor.execute(statement)


class Command(BaseCommand):
    help = __doc__

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--app-user", default="questkeep_app")
        parser.add_argument("--app-password-file", type=Path, required=True)

    def handle(self, *args: Any, **options: Any) -> None:
        password = options["app_password_file"].read_text(encoding="utf-8").strip()
        if not password:
            self.stderr.write("The app's password file is empty.")
            raise SystemExit(1)
        call_command("migrate", interactive=False, verbosity=options["verbosity"])
        ServerState.objects.get_or_create(pk=1)
        allow_app(options["app_user"], password)
        if moved := reminders.follow_clock_rules():
            self.stdout.write(f"New clock rules moved {moved} waiting reminders. No date or time changed.")
        self.stdout.write("The database is ready.")
