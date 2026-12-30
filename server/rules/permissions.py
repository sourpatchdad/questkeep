"""Who may do what to a task. The answers come from contracts/rules.json, which the app writes from its own rules."""

from typing import Literal

from .contracts import RULES

type Action = Literal["finish", "claim", "release", "edit", "reopen"]
type Role = Literal["member", "admin", "owner"]

RANK: dict[Role, int] = {"member": 0, "admin": 1, "owner": 2}

_ANSWERS: dict[tuple[str, str, str, bool, bool], str | None] = {
    (r["action"], r["role"], r["holder"], r["created"], r["settled"]): r["refusal"] for r in RULES["permissions"]
}


def refusal(
    action: Action, *, me: object, role: Role, assignee: object | None, created_by: object | None, settled_by: object | None = None
) -> str | None:
    """None when allowed, otherwise the reason. A combination the table does not know raises, so nothing is allowed by accident."""
    holder = "nobody" if assignee is None else "me" if assignee == me else "other"
    return _ANSWERS[action, role, holder, created_by == me, settled_by == me]


def holder_of(series_assignee: object | None, open_assignee: object | None) -> object | None:
    """Whose permission counts for changing a whole task. A series assigned to nobody goes by who holds its open date."""
    return open_assignee if series_assignee is None else series_assignee
