import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class ParticipantJoin(BaseModel):
    display_name: str = Field(min_length=1, max_length=50)


class ParticipantOut(BaseModel):
    id: uuid.UUID
    display_name: str
    joined_at: datetime

    model_config = ConfigDict(from_attributes=True)


class JoinResponse(BaseModel):
    """What you get back when you join a room.

    Tandem has no accounts. The token is your identity for this room: hold on
    to it and send it as the `token` query parameter when opening the
    websocket. It is signed by the server and scoped to this one room.
    """

    participant: ParticipantOut
    token: str
    room_code: str


class PresenceEntry(BaseModel):
    """Someone with at least one socket currently open on the room."""

    participant_id: str
    display_name: str
    connections: int
