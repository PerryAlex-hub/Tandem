import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.participant import Participant


async def create_participant(db: AsyncSession, room_id: uuid.UUID, display_name: str) -> Participant:
    participant = Participant(room_id=room_id, display_name=display_name.strip())
    db.add(participant)
    await db.commit()
    await db.refresh(participant)
    return participant


async def list_participants(db: AsyncSession, room_id: uuid.UUID) -> list[Participant]:
    """Everyone who has ever joined this room, oldest first.

    This is the historical record. For who is connected right now, use
    app.core.presence.roster, which is backed by Redis.
    """
    result = await db.execute(
        select(Participant)
        .where(Participant.room_id == room_id)
        .order_by(Participant.joined_at)
    )
    return list(result.scalars().all())


async def get_participant(db: AsyncSession, participant_id: uuid.UUID) -> Participant | None:
    result = await db.execute(select(Participant).where(Participant.id == participant_id))
    return result.scalar_one_or_none()
