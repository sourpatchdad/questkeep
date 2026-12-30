from .contracts import RULES

STATUS: dict[str, int] = RULES["errors"]


class Refused(Exception):
    """A rule was broken. `message` is written for the person using the app. `details` go beside it in the answer."""

    def __init__(self, code: str, message: str, **details: object) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = STATUS[code]
        self.details = details
