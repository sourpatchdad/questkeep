"""Tasks, their dates, and reminders over HTTP. The rules are in household/tasks.py and household/reminders.py."""

from collections.abc import Callable
from typing import Annotated, Any, Literal
from uuid import UUID

from django.http import HttpRequest
from ninja import Header, Router
from pydantic import Field

from household import reminders, tasks
from household.writing import Asked, once
from rules.shapes import Shape, Step, TaskDraft, Text

from .accounts import Done

router = Router()
Version = Annotated[int, Field(ge=1, le=2**31 - 1)]

# Every change says which request it is, which data the app had loaded, and the server's time when it was first sent.
Key = Annotated[str, Header(alias="Idempotency-Key", max_length=80, pattern=r"^[!-~]+$")]
Epoch = Annotated[UUID, Header(alias="Questkeep-Epoch")]
Sent = Annotated[int, Header(alias="Questkeep-First-Sent", ge=0, le=10**15)]


class Here(Shape):
    date: Text
    time: Text


class ShownForm(Shape):
    """What the preview showed: the date that would open, and that moment for the viewer when it differs."""

    date: Text | None
    here: Here | None


class NewTask(Shape):
    id: Annotated[UUID, Field(strict=False)]
    draft: TaskDraft
    shown: ShownForm


class ExpectedDate(Shape):
    id: Annotated[UUID, Field(strict=False)]
    version: Version


class ExpectedVersions(Shape):
    task: Version
    occurrence: ExpectedDate | None = Field(description="The open date the form was showing, or null when there was none.")


class TaskChange(Shape):
    draft: TaskDraft
    scope: Literal["one", "series"]
    expect: ExpectedVersions
    shown: ShownForm | None = None


class StateChange(Shape):
    state: tasks.State


class Seen(Shape):
    """The version of the date the person was looking at."""

    version: Version


class Move(Seen):
    date: Text | None
    time: Text | None


class StepChange(Shape):
    done: bool


class Snooze(Shape):
    how: reminders.How


class TaskAnswer(TaskDraft):
    id: str
    workspace_id: str
    version: int
    revision: int
    created_by: str
    created_at: int
    updated_at: int
    archived_at: int | None
    deleted_at: int | None


class Override(Shape):
    """What was changed for one date. Only the changed ones are here."""

    title: str = ""
    notes: str = ""
    priority: int = 0
    tags: list[str] = Field(default_factory=list)
    effort: str = ""
    assignee_id: str | None = None
    subtasks: list[Step] = Field(default_factory=list)


class Record(Shape):
    """The task as it was when the date was settled."""

    title: str
    notes: str
    priority: int
    tags: list[str]
    effort: str
    assignee_id: str | None
    subtasks: list[Step]
    list_id: str | None
    list_name: str | None
    timezone: str
    settled_by_name: str


class DateAnswer(Shape):
    id: str
    task_id: str
    workspace_id: str
    revision: int
    position: int
    version: int
    scheduled_date: str | None
    due_date: str | None
    due_time: str | None
    status: Literal["open", "done", "skipped"]
    override: Override | None
    done_subtasks: list[str]
    settled_at: int | None
    settled_by: str | None
    completions: int
    successor_id: str | None
    record: Record | None
    due_at: int | None = Field(description="The moment an open date with a time is due.")
    here: Here | None = Field(description="That moment on the viewer's own calendar, when their zone is another one.")


class Saved(Shape):
    task: TaskAnswer
    open: DateAnswer | None


class WholeTask(Shape):
    task: TaskAnswer
    dates: list[DateAnswer]


class Amount(Shape):
    coins: int
    xp: int


class Finished(Shape):
    changed: bool
    reward: Amount
    next: DateAnswer | None


class Skipped(Shape):
    next: DateAnswer | None


class Reopened(Shape):
    returned: Amount


class StepsDone(Shape):
    done_subtasks: list[str]


def write(
    request: HttpRequest, asked: tuple[str, UUID, int], space: Callable[[], UUID] | None, body: Shape | None, work: Callable[[], Any]
) -> Any:
    key, epoch, sent = asked
    said = [request.method, request.path, body.model_dump(mode="json", by_alias=True, exclude_unset=True) if body else None]
    return once(me_of(request), Asked(key, epoch, sent), said, work, space=space)


def me_of(request: HttpRequest) -> UUID:
    found: UUID = request.auth.person_id  # type: ignore[attr-defined]
    return found


def _shown(form: ShownForm) -> tasks.Shown:
    return tasks.Shown(form.date, form.here and (form.here.date, form.here.time))


@router.post("/spaces/{space_id}/tasks", response=Saved, by_alias=True, exclude_unset=True)
def add(request: HttpRequest, space_id: UUID, form: NewTask, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me, shown = me_of(request), _shown(form.shown)
    return write(request, (key, epoch, sent), lambda: space_id, form, lambda: tasks.create(me, space_id, form.id, form.draft, shown))


@router.get("/tasks/{task_id}", response=WholeTask, by_alias=True, exclude_unset=True)
def look(request: HttpRequest, task_id: UUID) -> Any:
    return tasks.one(me_of(request), task_id)


@router.patch("/tasks/{task_id}", response=Saved, by_alias=True, exclude_unset=True)
def change(request: HttpRequest, task_id: UUID, form: TaskChange, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me, at = me_of(request), form.expect.occurrence
    expect = tasks.Expected(form.expect.task, at and (at.id, at.version))
    return write(
        request, (key, epoch, sent), lambda: tasks.space_of_task(me, task_id), form,
        lambda: tasks.update(me, task_id, form.draft, form.scope, expect, form.shown and _shown(form.shown)),
    )  # fmt: skip


@router.put("/tasks/{task_id}/state", response=Saved, by_alias=True, exclude_unset=True)
def set_state(request: HttpRequest, task_id: UUID, form: StateChange, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(
        request, (key, epoch, sent), lambda: tasks.space_of_task(me, task_id), form, lambda: tasks.set_state(me, task_id, form.state)
    )


@router.post("/tasks/{task_id}/duplicate", response=Saved, by_alias=True, exclude_unset=True)
def duplicate(request: HttpRequest, task_id: UUID, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(request, (key, epoch, sent), lambda: tasks.space_of_task(me, task_id), None, lambda: tasks.duplicate(me, task_id))


@router.post("/dates/{date_id}/finish", response=Finished, by_alias=True, exclude_unset=True)
def finish(request: HttpRequest, date_id: UUID, form: Seen, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(
        request, (key, epoch, sent), lambda: tasks.space_of_date(me, date_id), form, lambda: tasks.finish(me, date_id, form.version)
    )


@router.post("/dates/{date_id}/skip", response=Skipped, by_alias=True, exclude_unset=True)
def skip(request: HttpRequest, date_id: UUID, form: Seen, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(request, (key, epoch, sent), lambda: tasks.space_of_date(me, date_id), form, lambda: tasks.skip(me, date_id, form.version))


@router.post("/dates/{date_id}/reopen", response=Reopened, by_alias=True)
def reopen(request: HttpRequest, date_id: UUID, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(request, (key, epoch, sent), lambda: tasks.space_of_date(me, date_id), None, lambda: tasks.reopen(me, date_id))


@router.put("/dates/{date_id}/due", response=Saved, by_alias=True, exclude_unset=True)
def move(request: HttpRequest, date_id: UUID, form: Move, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(
        request, (key, epoch, sent), lambda: tasks.space_of_date(me, date_id), form,
        lambda: tasks.move(me, date_id, form.date, form.time, form.version),
    )  # fmt: skip


@router.put("/dates/{date_id}/claim", response=Saved, by_alias=True, exclude_unset=True)
def claim(request: HttpRequest, date_id: UUID, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(request, (key, epoch, sent), lambda: tasks.space_of_date(me, date_id), None, lambda: tasks.claim(me, date_id, True))


@router.delete("/dates/{date_id}/claim", response=Saved, by_alias=True, exclude_unset=True)
def hand_back(request: HttpRequest, date_id: UUID, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(request, (key, epoch, sent), lambda: tasks.space_of_date(me, date_id), None, lambda: tasks.claim(me, date_id, False))


@router.put("/dates/{date_id}/steps/{step_id}", response=StepsDone, by_alias=True)
def set_step(request: HttpRequest, date_id: UUID, step_id: str, form: StepChange, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)
    return write(
        request, (key, epoch, sent), lambda: tasks.space_of_date(me, date_id), form, lambda: tasks.set_step(me, date_id, step_id, form.done)
    )


@router.post("/reminders/{date_id}/snooze", response=Done, by_alias=True)
def snooze(request: HttpRequest, date_id: UUID, form: Snooze, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)

    def work() -> dict[str, bool]:
        reminders.snooze(me, date_id, form.how)
        return {"ok": True}

    return write(request, (key, epoch, sent), lambda: reminders.space_of(me, date_id), form, work)


@router.post("/reminders/{date_id}/dismiss", response=Done, by_alias=True)
def dismiss(request: HttpRequest, date_id: UUID, key: Key, epoch: Epoch, sent: Sent) -> Any:
    me = me_of(request)

    def work() -> dict[str, bool]:
        reminders.dismiss(me, date_id)
        return {"ok": True}

    return write(request, (key, epoch, sent), lambda: reminders.space_of(me, date_id), None, work)
