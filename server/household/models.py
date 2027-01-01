"""People, the spaces they share, and the records that keep writes honest.

One server can hold several households. Everything someone may see is reached
through their memberships, so households cannot see each other.
"""

import uuid
from typing import ClassVar

from django.contrib.auth.models import AbstractBaseUser, BaseUserManager
from django.contrib.sessions.models import Session
from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower


class PersonManager(BaseUserManager["Person"]):
    def get_by_natural_key(self, username: str | None) -> Person:
        return self.get(username=(username or "").lower())


class Person(AbstractBaseUser):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    username = models.CharField(max_length=40, unique=True, help_text="Kept in lower case, so Sam and sam are one account.")
    name = models.CharField(max_length=40)
    timezone = models.CharField(max_length=64)
    settings = models.JSONField(default=dict)
    is_admin = models.BooleanField(default=False, help_text="May invite people and reset passwords. Gives no rights inside a space.")
    is_active = models.BooleanField(default=True)
    rev = models.PositiveBigIntegerField(default=1, help_text="Goes up with every change to this person's own data.")
    created_at = models.DateTimeField(auto_now_add=True)

    objects: ClassVar[PersonManager] = PersonManager()
    USERNAME_FIELD = "username"

    class Meta:
        constraints: ClassVar = [
            models.CheckConstraint(condition=Q(username=Lower("username")) & ~Q(username="") & ~Q(name=""), name="person_is_named"),
        ]


class SpaceQuerySet(models.QuerySet["Space"]):
    def visible_to(self, person_id: uuid.UUID) -> SpaceQuerySet:
        """Where every read starts. A space someone is not in does not exist for them."""
        return self.filter(deleted_at=None, membership__person_id=person_id)


class Space(models.Model):
    class Kind(models.TextChoices):
        PERSONAL = "personal"
        HOUSEHOLD = "household"
        TEAM = "team"
        GROUP = "group"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=60)
    kind = models.CharField(max_length=10, choices=Kind)
    plain = models.BooleanField(default=False, help_text="Shows tasks only: no characters, coins, or scene.")
    personal_for = models.OneToOneField(Person, null=True, on_delete=models.PROTECT, related_name="personal_space")
    rev = models.PositiveBigIntegerField(
        default=1, help_text="Goes up with every change in the space, so a device can ask whether anything is new."
    )
    created_at = models.DateTimeField(auto_now_add=True)
    deleted_at = models.DateTimeField(null=True)

    objects: ClassVar = SpaceQuerySet.as_manager()

    class Meta:
        constraints: ClassVar = [
            models.CheckConstraint(condition=Q(kind__in=["personal", "household", "team", "group"]), name="space_kind_known"),
            models.CheckConstraint(
                condition=Q(kind="personal", personal_for__isnull=False) | (~Q(kind="personal") & Q(personal_for=None)),
                name="space_personal_has_person",
            ),
        ]


class Membership(models.Model):
    class Role(models.TextChoices):
        OWNER = "owner"
        ADMIN = "admin"
        MEMBER = "member"

    space = models.ForeignKey(Space, on_delete=models.PROTECT)
    person = models.ForeignKey(Person, on_delete=models.PROTECT)
    role = models.CharField(max_length=6, choices=Role)
    share_character = models.BooleanField(default=False)
    share_progress = models.BooleanField(default=False)

    class Meta:
        constraints: ClassVar = [
            # Later tables point at this pair, so a task can only be assigned to someone in its own space.
            models.UniqueConstraint(fields=["space", "person"], name="membership_once"),
            models.UniqueConstraint(fields=["space"], condition=Q(role="owner"), name="membership_one_owner"),
            models.CheckConstraint(condition=Q(role__in=["owner", "admin", "member"]), name="membership_role_known"),
        ]


class SpaceInvitation(models.Model):
    """Someone asked into a space. A name that belongs to no account is kept too, so that the answer gives nothing away."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    space = models.ForeignKey(Space, on_delete=models.CASCADE)
    username = models.CharField(max_length=40, help_text="As it was typed, in lower case.")
    person = models.ForeignKey(Person, null=True, on_delete=models.CASCADE, related_name="+")
    invited_by = models.ForeignKey(Person, on_delete=models.CASCADE, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()

    class Meta:
        constraints: ClassVar = [models.UniqueConstraint(fields=["space", "username"], name="invitation_once")]


class TaskList(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    space = models.ForeignKey(Space, on_delete=models.PROTECT)
    name = models.CharField(max_length=40)
    color = models.CharField(max_length=10)
    icon = models.CharField(max_length=10)
    position = models.PositiveIntegerField(default=0)

    class Meta:
        # Each "in_space" pair here is what a foreign key on two columns points at. The migration adds those keys in SQL.
        constraints: ClassVar = [models.UniqueConstraint(fields=["space", "id"], name="tasklist_in_space")]


class Task(models.Model):
    """What a person wrote down. Its dates are kept apart, because a repeating task has many."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    space = models.ForeignKey(Space, on_delete=models.PROTECT)
    title = models.TextField()
    notes = models.TextField(blank=True)
    due_date = models.CharField(max_length=10, null=True, help_text="A calendar date. For a repeating task, its rule's start.")
    due_time = models.CharField(max_length=5, null=True, help_text="A time on the wall in `timezone`, never a moment.")
    timezone = models.CharField(max_length=64)
    reminder = models.JSONField(null=True)
    priority = models.PositiveSmallIntegerField(default=0)
    tags = models.JSONField(default=list)
    assignee = models.ForeignKey(Person, null=True, on_delete=models.PROTECT, related_name="+")
    effort = models.CharField(max_length=10)
    subtasks = models.JSONField(default=list)
    recurrence = models.JSONField(null=True)
    # Below the fields that use Python's own `list`, which this name hides from here on.
    list = models.ForeignKey(TaskList, null=True, on_delete=models.PROTECT)
    version = models.PositiveIntegerField(default=1, help_text="Goes up with every saved edit, so an old form cannot undo a new one.")
    revision = models.PositiveIntegerField(default=1, help_text="Goes up when the schedule changes.")
    created_by = models.ForeignKey(Person, on_delete=models.PROTECT, related_name="+")
    created_at = models.DateTimeField()
    updated_at = models.DateTimeField()
    archived_at = models.DateTimeField(null=True)
    deleted_at = models.DateTimeField(null=True)

    class Meta:
        constraints: ClassVar = [
            models.UniqueConstraint(fields=["space", "id"], name="task_in_space"),
            models.CheckConstraint(condition=~Q(title=""), name="task_has_title"),
        ]


class Occurrence(models.Model):
    """One date of a task: still open, finished, or skipped. A settled one keeps a copy of the task as it was."""

    class Status(models.TextChoices):
        OPEN = "open"
        DONE = "done"
        SKIPPED = "skipped"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    task = models.ForeignKey(Task, on_delete=models.PROTECT, related_name="dates")
    space = models.ForeignKey(Space, on_delete=models.PROTECT)
    key = models.CharField(max_length=40, help_text="Such as `2027-01-19` or `r2:#4`. One per date per schedule.")
    revision = models.PositiveIntegerField(help_text="The schedule that opened it. Zero for imported history that did not say.")
    position = models.PositiveIntegerField()
    version = models.PositiveIntegerField(default=1)
    scheduled_date = models.CharField(max_length=10, null=True, help_text="The date the schedule named. Moving it never changes this.")
    due_date = models.CharField(max_length=10, null=True)
    due_time = models.CharField(max_length=5, null=True)
    status = models.CharField(max_length=7, choices=Status, default=Status.OPEN)
    override = models.JSONField(null=True, help_text="What was changed for this one date.")
    done_steps = models.JSONField(default=list)
    settled_at = models.DateTimeField(null=True)
    settled_by = models.ForeignKey(Person, null=True, on_delete=models.PROTECT, related_name="+")
    completions = models.PositiveIntegerField(default=0, help_text="How many times it was finished. Numbers its payments.")
    successor_id = models.UUIDField(null=True, help_text="The date that followed. A new schedule may have replaced it since.")
    record = models.JSONField(null=True)

    class Meta:
        constraints: ClassVar = [
            models.UniqueConstraint(fields=["space", "id"], name="occurrence_in_space"),
            models.UniqueConstraint(fields=["task"], condition=Q(status="open"), name="occurrence_one_open"),
            models.UniqueConstraint(fields=["task", "key"], name="occurrence_key_once"),
            models.UniqueConstraint(fields=["task", "revision", "position"], condition=Q(revision__gt=0), name="occurrence_place_once"),
            models.CheckConstraint(
                condition=Q(status="open", settled_at=None, settled_by=None, record__isnull=True, successor_id=None)
                | Q(status__in=["done", "skipped"], settled_at__isnull=False, settled_by__isnull=False, record__isnull=False),
                name="occurrence_settled_whole",
            ),
        ]
        indexes: ClassVar = [models.Index(fields=["space", "settled_at"], name="occurrence_history")]


class Reminder(models.Model):
    class Status(models.TextChoices):
        SCHEDULED = "scheduled"
        DISMISSED = "dismissed"

    occurrence = models.OneToOneField(Occurrence, primary_key=True, on_delete=models.CASCADE)
    space = models.ForeignKey(Space, on_delete=models.PROTECT)
    person = models.ForeignKey(Person, on_delete=models.PROTECT)
    due_at = models.DateTimeField(help_text="The moment the task names.")
    fire_at = models.DateTimeField(help_text="When it should appear next. Later than `due_at` after a snooze.")
    status = models.CharField(max_length=9, choices=Status, default=Status.SCHEDULED)
    delivered_at = models.DateTimeField(null=True)

    class Meta:
        constraints: ClassVar = [models.CheckConstraint(condition=Q(status__in=["scheduled", "dismissed"]), name="reminder_status_known")]
        indexes: ClassVar = [models.Index(fields=["person", "fire_at"], name="reminder_waiting")]


class LedgerEntry(models.Model):
    """Coins and XP that came or went. Rows are only ever added, and a balance is their sum.

    `prepare` takes away the app's right to change or delete them.
    """

    class Kind(models.TextChoices):
        REWARD = "task-reward"
        REVERSAL = "task-reversal"
        PURCHASE = "purchase"
        BROUGHT = "brought"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    person = models.ForeignKey(Person, on_delete=models.PROTECT)
    kind = models.CharField(max_length=13, choices=Kind)
    coins = models.IntegerField()
    xp = models.IntegerField()
    key = models.CharField(max_length=100)
    occurrence_id = models.UUIDField(null=True, db_index=True, help_text="Not a foreign key, because a date can go while its entries stay.")
    item_id = models.CharField(max_length=40, null=True)
    request_id = models.CharField(max_length=80, null=True)
    use = models.BooleanField(null=True)
    reverses = models.OneToOneField("self", null=True, on_delete=models.PROTECT, related_name="reversed_by")
    created_at = models.DateTimeField()

    class Meta:
        constraints: ClassVar = [
            models.UniqueConstraint(fields=["person", "key"], name="ledger_key_once"),
            models.UniqueConstraint(fields=["id", "person"], name="ledger_entry_of_person"),
            models.CheckConstraint(
                condition=Q(kind="task-reward", occurrence_id__isnull=False, reverses=None, coins__gte=0, xp__gte=0)
                | Q(kind="task-reversal", occurrence_id__isnull=False, reverses__isnull=False, coins__lte=0, xp__lte=0)
                | Q(kind="purchase", occurrence_id=None, reverses=None, item_id__isnull=False, coins__lte=0, xp=0)
                # What someone had earned in the browser version, in spaces that stayed there.
                | Q(kind="brought", occurrence_id=None, reverses=None, item_id=None, coins__gte=0, xp__gte=0),
                name="ledger_kind_fits",
            ),
        ]


class Character(models.Model):
    """How someone looks. The choices are in contracts/rules.json."""

    person = models.OneToOneField(Person, primary_key=True, on_delete=models.PROTECT)
    name = models.CharField(max_length=24)
    pronouns = models.CharField(max_length=24, blank=True)
    appearance = models.JSONField()
    created_at = models.DateTimeField()

    class Meta:
        constraints: ClassVar = [models.CheckConstraint(condition=~Q(name=""), name="character_is_named")]


class SavedLook(models.Model):
    """An outfit to change into. It names what it uses, and all of it was owned when it was saved."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    character = models.ForeignKey(Character, on_delete=models.PROTECT, related_name="looks")
    name = models.CharField(max_length=24)
    items = models.JSONField()
    created_at = models.DateTimeField()


class InventoryItem(models.Model):
    """Something someone bought. Nothing ever takes it away."""

    person = models.ForeignKey(Person, on_delete=models.PROTECT)
    item_id = models.CharField(max_length=40)
    acquired_at = models.DateTimeField()
    nickname = models.CharField(max_length=24, null=True, help_text="A pet's name.")
    coat = models.CharField(max_length=20, null=True, help_text="The coat a companion wears now, for one that comes in several.")

    class Meta:
        # What is worn or placed points at this pair, so nobody can wear what they do not own. The migration adds those keys in SQL.
        constraints: ClassVar = [models.UniqueConstraint(fields=["person", "item_id"], name="inventory_owned_once")]


class Equipment(models.Model):
    person = models.ForeignKey(Person, on_delete=models.PROTECT)
    slot = models.CharField(max_length=10)
    item_id = models.CharField(max_length=40)

    class Meta:
        constraints: ClassVar = [
            models.UniqueConstraint(fields=["person", "slot"], name="equipment_one_per_slot"),
            models.UniqueConstraint(fields=["person", "item_id"], name="equipment_worn_once"),
        ]


class Decoration(models.Model):
    person = models.ForeignKey(Person, on_delete=models.PROTECT)
    item_id = models.CharField(max_length=40)

    class Meta:
        constraints: ClassVar = [models.UniqueConstraint(fields=["person", "item_id"], name="decoration_placed_once")]


class SignIn(models.Model):
    """One device where someone is signed in. It lives and dies with its session, so ending one is deleting that session."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    session = models.OneToOneField(Session, on_delete=models.CASCADE)
    person = models.ForeignKey(Person, on_delete=models.CASCADE)
    device = models.CharField(max_length=60)
    created_at = models.DateTimeField(auto_now_add=True)
    last_seen_at = models.DateTimeField(auto_now_add=True)


class Link(models.Model):
    """A link that works once, to join or to choose a new password. Using or cancelling it deletes it.

    Only a hash is kept, so the database cannot be used to open one.
    """

    class Kind(models.TextChoices):
        JOIN = "join"
        RECOVER = "recover"

    kind = models.CharField(max_length=7, choices=Kind)
    token_hash = models.CharField(max_length=64, unique=True)
    person = models.OneToOneField(Person, null=True, on_delete=models.CASCADE, related_name="recovery_link")
    makes_admin = models.BooleanField(default=False)
    made_by = models.ForeignKey(
        Person, null=True, on_delete=models.CASCADE, related_name="links_made", help_text="Empty from the command line."
    )
    expires_at = models.DateTimeField(db_index=True)

    class Meta:
        constraints: ClassVar = [
            models.CheckConstraint(
                condition=Q(kind="join", person=None) | Q(kind="recover", person__isnull=False, makes_admin=False), name="link_kind_fits"
            ),
        ]


class SecurityEvent(models.Model):
    """What happened to accounts, for 180 days. Never a name, a token, a password, or anything typed."""

    class Kind(models.TextChoices):
        JOINED = "joined"
        SIGNED_IN = "signed-in"
        REFUSED = "sign-in-refused"
        PASSWORD_CHANGED = "password-changed"  # noqa: S105
        RECOVERED = "recovered"
        INVITED = "invited"
        RECOVERY_LINK = "recovery-link-made"
        TURNED_OFF = "turned-off"
        TURNED_ON = "turned-on"
        MADE_ADMIN = "made-admin"
        NO_LONGER_ADMIN = "no-longer-admin"
        CAME_IN = "came-into-space"
        LEFT = "left-space"
        REMOVED = "removed-from-space"
        ROLE_CHANGED = "role-changed"
        HANDED_OVER = "space-handed-over"
        SPACE_DELETED = "space-deleted"
        SPACE_BACK = "space-brought-back"

    at = models.DateTimeField(auto_now_add=True, db_index=True)
    kind = models.CharField(max_length=20, choices=Kind)
    person = models.ForeignKey(Person, null=True, on_delete=models.SET_NULL, related_name="+", help_text="Whose account it is about.")
    actor = models.ForeignKey(Person, null=True, on_delete=models.SET_NULL, related_name="+", help_text="Empty from the command line.")


class Tries(models.Model):
    """Failed tries for one username or one address. The key is a hash, because people type passwords into the wrong box."""

    key = models.CharField(primary_key=True, max_length=64)
    count = models.PositiveIntegerField()
    until = models.DateTimeField(db_index=True)


class RepeatRequest(models.Model):
    """The answer already given to a request that would otherwise act twice."""

    KEY_LENGTH = 80

    person = models.ForeignKey(Person, on_delete=models.CASCADE)
    key = models.CharField(max_length=KEY_LENGTH)
    space = models.ForeignKey(Space, null=True, on_delete=models.CASCADE)
    fingerprint = models.CharField(max_length=64)
    answer = models.JSONField(null=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        constraints: ClassVar = [models.UniqueConstraint(fields=["person", "key"], name="repeat_request_once")]


class ServerState(models.Model):
    """One row. `epoch` changes only when a backup is restored, which tells every device to load again."""

    id = models.PositiveSmallIntegerField(primary_key=True, default=1)
    epoch = models.UUIDField(default=uuid.uuid4)
    clock_rules = models.CharField(max_length=20, default="", help_text="The clock rules that waiting reminders were last worked out with.")

    class Meta:
        constraints: ClassVar = [models.CheckConstraint(condition=Q(id=1), name="server_state_one_row")]
