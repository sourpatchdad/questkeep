"""People, the spaces they share, and the records that keep writes honest.

One server can hold several households. Everything someone may see is reached
through their memberships, so households cannot see each other.
"""

import uuid
from typing import ClassVar

from django.contrib.auth.models import AbstractBaseUser, BaseUserManager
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


class RepeatRequest(models.Model):
    """The answer already given to a request that would otherwise act twice."""

    KEY_LENGTH = 80

    person = models.ForeignKey(Person, on_delete=models.CASCADE)
    key = models.CharField(max_length=KEY_LENGTH)
    fingerprint = models.CharField(max_length=64)
    answer = models.JSONField(null=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        constraints: ClassVar = [models.UniqueConstraint(fields=["person", "key"], name="repeat_request_once")]


class ServerState(models.Model):
    """One row. `epoch` changes only when a backup is restored, which tells every device to load again."""

    id = models.PositiveSmallIntegerField(primary_key=True, default=1)
    epoch = models.UUIDField(default=uuid.uuid4)

    class Meta:
        constraints: ClassVar = [models.CheckConstraint(condition=Q(id=1), name="server_state_one_row")]
