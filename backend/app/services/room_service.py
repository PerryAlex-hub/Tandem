import secrets

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.room import Room

# No vowels and no 0/O/1/I: room codes get read aloud and typed by hand, so
# they should not contain characters people confuse or accidental words.
CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXYZ23456789"
CODE_LENGTH = 6
MAX_CODE_ATTEMPTS = 10


def _generate_code(length: int = CODE_LENGTH) -> str:
    # secrets rather than random: a guessable code is a way into someone else's
    # room, since the code is the only thing protecting it.
    return "".join(secrets.choice(CODE_ALPHABET) for _ in range(length))


async def create_room(db: AsyncSession) -> Room:
    for _ in range(MAX_CODE_ATTEMPTS):
        code = _generate_code()
        existing = await db.execute(select(Room).where(Room.code == code))
        if existing.scalar_one_or_none() is None:
            new_room = Room(code=code)
            db.add(new_room)
            await db.commit()
            await db.refresh(new_room)
            return new_room

    # Bounded, unlike the original `while True`, so a bug or an exhausted code
    # space surfaces as an error instead of hanging the request forever.
    raise RuntimeError("Could not allocate a free room code")


async def get_room_by_code(db: AsyncSession, code: str) -> Room | None:
    result = await db.execute(select(Room).where(Room.code == code.strip().upper()))
    return result.scalar_one_or_none()


async def set_current_problem(db: AsyncSession, room: Room, frontend_id: int) -> None:
    """Point the room at a LeetCode problem.

    Clearing the other kind is not tidying-up, it is the invariant: a room is
    on one problem. Leaving a stale contest slug behind would make the grader's
    choice of path depend on which column it happened to look at first.
    """
    room.current_problem_id = frontend_id
    room.current_contest_slug = None
    await db.commit()


async def set_current_contest(db: AsyncSession, room: Room, slug: str) -> None:
    """Point the room at a contest problem, clearing the LeetCode one."""
    room.current_contest_slug = slug
    room.current_problem_id = None
    await db.commit()


async def set_current_language(db: AsyncSession, room: Room, language: str) -> None:
    room.current_language = language
    await db.commit()
