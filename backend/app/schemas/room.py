import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict

from app.schemas.participant import ParticipantOut, PresenceEntry
from app.schemas.problem import ProblemOut


class RoomOut(BaseModel):
    id: uuid.UUID
    code: str
    created_at: datetime
    current_problem_id: int | None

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
    current_problem: ProblemOut | None = None
    participants: list[ParticipantOut] = []
    online: list[PresenceEntry] = []


class SetProblemRequest(BaseModel):
    frontend_id: int
