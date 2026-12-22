import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict

from app.schemas.participant import ParticipantOut, PresenceEntry
from app.schemas.contest import ContestProblemOut
from app.schemas.problem import ProblemOut


class SetLanguageRequest(BaseModel):
    language: str


class RoomLanguage(BaseModel):
    """What the room switched to, echoed back so the caller can confirm it.

    The normalised name, which may differ from what was asked for: `py` and
    `python3` both land on `python`.
    """

    language: str


class RoomOut(BaseModel):
    id: uuid.UUID
    code: str
    created_at: datetime
    current_problem_id: int | None
    current_contest_slug: str | None = None
    current_language: str = "python"

    model_config = ConfigDict(from_attributes=True)


class RoomDetail(BaseModel):
    """Everything the frontend needs to render a room in one request.

    Without this the client would have to chain three calls (room, then
    problem, then roster) before it could paint anything.
    """

    id: uuid.UUID
    code: str
    created_at: datetime
    current_problem_id: int | None
    current_language: str = "python"
    current_problem: ProblemOut | None = None

    # A room is on one problem, of one of two kinds. Exactly one of these two
    # is set; both are null in a room where nobody has picked anything yet.
    current_contest_slug: str | None = None
    current_contest: ContestProblemOut | None = None

    participants: list[ParticipantOut] = []
    online: list[PresenceEntry] = []


class SetProblemRequest(BaseModel):
    frontend_id: int
