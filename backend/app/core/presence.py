"""Who is in a room right now.

The Postgres `participants` table records everyone who has *ever* joined a
room. Live presence is a different question, and it lives in Redis for two
reasons: it has to be shared across uvicorn workers, and it should disappear on
its own if a worker dies mid-session.

Two hashes per room:
  room:{code}:names  participant_id -> display_name
  room:{code}:conns  participant_id -> number of open sockets

A participant is present while their socket count is above zero. Counting
sockets rather than storing a boolean means opening a second tab and closing it
again doesn't wrongly mark you as gone.
"""

import uuid

from app.core.redis_client import redis_client

# Long enough to outlive any real session, short enough that abandoned rooms
# clean themselves up.
PRESENCE_TTL_SECONDS = 60 * 60 * 12


def _names_key(room_code: str) -> str:
    return f"room:{room_code}:names"


def _conns_key(room_code: str) -> str:
    return f"room:{room_code}:conns"


async def add_connection(room_code: str, participant_id: uuid.UUID, display_name: str) -> int:
    """Register an open socket. Returns that participant's new socket count."""
    pid = str(participant_id)
    pipe = redis_client.pipeline()
    pipe.hset(_names_key(room_code), pid, display_name)
    pipe.hincrby(_conns_key(room_code), pid, 1)
    pipe.expire(_names_key(room_code), PRESENCE_TTL_SECONDS)
    pipe.expire(_conns_key(room_code), PRESENCE_TTL_SECONDS)
    results = await pipe.execute()
    return int(results[1])


async def remove_connection(room_code: str, participant_id: uuid.UUID) -> int:
    """Deregister a closed socket. Returns that participant's new socket count."""
    pid = str(participant_id)
    remaining = int(await redis_client.hincrby(_conns_key(room_code), pid, -1))

    if remaining <= 0:
        pipe = redis_client.pipeline()
        pipe.hdel(_conns_key(room_code), pid)
        pipe.hdel(_names_key(room_code), pid)
        await pipe.execute()
        return 0

    return remaining


async def roster(room_code: str) -> list[dict]:
    """Everyone currently connected to the room."""
    names, conns = await (
        redis_client.pipeline().hgetall(_names_key(room_code)).hgetall(_conns_key(room_code)).execute()
    )

    people = []
    for raw_pid, raw_name in names.items():
        pid = raw_pid.decode() if isinstance(raw_pid, bytes) else raw_pid
        name = raw_name.decode() if isinstance(raw_name, bytes) else raw_name
        count = conns.get(raw_pid, b"0")
        count = int(count.decode() if isinstance(count, bytes) else count)
        if count > 0:
            people.append({"participant_id": pid, "display_name": name, "connections": count})

    return sorted(people, key=lambda p: p["display_name"].lower())


async def clear(room_code: str) -> None:
    """Drop all presence for a room. Only used in tests and manual cleanup."""
    await redis_client.delete(_names_key(room_code), _conns_key(room_code))
