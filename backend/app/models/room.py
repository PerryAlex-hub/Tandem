import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import String, DateTime, func, ForeignKey
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base

if TYPE_CHECKING:
    from app.models.participant import Participant


class Room(Base):
    __tablename__ = "rooms"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    code: Mapped[str] = mapped_column(String(8), unique=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    current_problem_id: Mapped[int | None] = mapped_column(ForeignKey("problems.frontend_id"), nullable=True)

    # The language the room is working in. Room state rather than each
    # client's own setting: the editor holds one shared document, so two
    # people cannot meaningfully be in different languages at once -- one of
    # them would be looking at the other's Java through a Python lexer, and
    # Run would execute whichever language the person who pressed it had
    # selected.
    current_language: Mapped[str] = mapped_column(String(20), nullable=False, server_default="python")

    # The room's problem, which is one of two kinds. A LeetCode problem is a
    # method to fill in; a contest problem is a whole program reading stdin.
    # They are mutually exclusive -- setting either clears the other -- rather
    # than one nullable "kind" column plus a loose reference, so the database
    # can keep its foreign keys and neither id can point at nothing.
    current_contest_slug: Mapped[str | None] = mapped_column(
        ForeignKey("contest_problems.slug"), nullable=True
    )

    participants: Mapped[list["Participant"]] = relationship(back_populates="room", cascade="all, delete-orphan")
