"""Look after shared spaces when nobody in the app can: list them, give one a new owner, or bring back a deleted one."""

from typing import Any
from uuid import UUID

from django.core.management.base import BaseCommand, CommandError, CommandParser

from household import sharing
from household.models import Membership, Space
from rules.errors import Refused


class Command(BaseCommand):
    help = __doc__

    def add_arguments(self, parser: CommandParser) -> None:
        what = parser.add_subparsers(dest="what", required=True)
        what.add_parser("list", help="Each shared space with its owner. It shows nothing that is inside.")
        over = what.add_parser("hand-over", help="Make a member the owner.")
        over.add_argument("space", type=UUID)
        over.add_argument("username")
        what.add_parser("bring-back", help="Undo deleting a space.").add_argument("space", type=UUID)

    def handle(self, *args: Any, **options: Any) -> None:
        try:
            if options["what"] == "hand-over":
                space = sharing.hand_over_from_the_command_line(options["space"], options["username"])
                self.stdout.write(f"{options['username']} owns {space.name} now.")
            elif options["what"] == "bring-back":
                space = sharing.bring_back(options["space"])
                self.stdout.write(f"{space.name} is back.")
                if Membership.objects.filter(space=space, role="owner", person__is_active=False).exists():
                    self.stdout.write("The account of its owner is off. Give it a new one: manage.py spaces hand-over <space> <username>")
            else:
                owners = Membership.objects.filter(role="owner").select_related("person")
                named = {m.space_id: m.person.username for m in owners}
                for x in Space.objects.filter(kind__in=sharing.KINDS).order_by("created_at"):
                    gone = f", deleted {x.deleted_at:%Y-%m-%d}" if x.deleted_at else ""
                    self.stdout.write(f"{x.pk}  {x.name}, owned by {named.get(x.pk, 'nobody')}{gone}")
        except Refused as e:
            raise CommandError(e.message) from None
