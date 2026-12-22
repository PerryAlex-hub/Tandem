"""The room websocket.

One socket per browser tab. Everything real-time flows through here: the
collaborative editor, the whiteboard, cursors, chat and presence.

Two rules shape this file.

First, the client authenticates with the signed token it got from
POST /rooms/{code}/join. The token names both the participant and the room, so
a token cannot be replayed against a different room, and we additionally check
that the participant row really belongs to this room.

Second, the server never relays a message it did not understand. An earlier
version rebroadcast any unrecognised JSON, which let any connected client forge
a `set_problem` or `submission_result` and lie to the whole room. Now only the
types in CLIENT_MESSAGE_TYPES are accepted, and the sender's identity is
stamped on by the server rather than taken from the payload.
"""

import base64
import json
import logging

from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.board_manager import board_manager
from app.core.connection_manager import manager
from app.core.document_manager import document_manager
from app.core import presence
from app.core.security import InvalidToken, read_participant_token
from app.db.session import AsyncSessionLocal, get_db
from app.models.participant import Participant
from app.models.room import Room

logger = logging.getLogger(__name__)

router = APIRouter(tags=["websocket"])

# Close codes the client can tell apart.
CLOSE_BAD_TOKEN = 4401
CLOSE_UNKNOWN_ROOM = 4404
CLOSE_NOT_A_MEMBER = 4403

# Message types a client is allowed to send. Anything else is answered with an
# error on that socket alone and is never relayed.
CLIENT_MESSAGE_TYPES = {"editor_update", "whiteboard_update", "cursor", "chat", "ping", "voice"}

# Types carrying a base64 CRDT update that must decode before we relay it.
CRDT_MESSAGE_TYPES = {"editor_update", "whiteboard_update"}

MAX_CHAT_LENGTH = 2000

# Voice is a peer-to-peer mesh: the audio never touches this server, only the
# handshake does. These are the handshake steps a client may ask us to pass on.
#
# "join" and "leave" are announcements to the whole room, and "hello" is the
# reply someone already in voice sends back so the newcomer learns they are
# there. The other three are
# addressed to one peer, but they still go out over the room broadcast with a
# "to" field that the clients filter on, because connections live on whichever
# worker accepted them and there is no participant -> socket registry to route
# through. Nothing is leaked by that: an SDP offer only describes how to reach
# a browser that every member of the mesh is already connecting to anyway.
VOICE_ANNOUNCEMENTS = {"join", "hello", "leave"}
VOICE_SIGNALS = {"offer", "answer", "ice"}

# An SDP body is a few kilobytes. This is loose enough never to reject a real
# one and tight enough that nobody can push the room around with it.
MAX_VOICE_SIGNAL_LENGTH = 64_000


@router.websocket("/ws/{room_code}")
async def room_websocket(
    websocket: WebSocket,
    room_code: str,
    token: str,
    db: AsyncSession = Depends(get_db),
):
    room_code = room_code.upper()

    # Accept first, before anything slow and before anything that can fail.
    #
    # Two separate problems came from accepting late. The handshake used to sit
    # behind two round trips to a remote Postgres, so several seconds passed
    # between clicking "join" and the room appearing. And a close() issued
    # *before* accept() is delivered to the browser as a plain HTTP 403, which
    # discards the application close code: the client saw a generic 1006 and
    # retried forever instead of reporting a bad token. After accept(), the
    # code arrives intact and the client can tell the cases apart.
    await websocket.accept()

    try:
        participant_id = read_participant_token(token, room_code)
    except InvalidToken as exc:
        logger.info("Rejected a socket on room %s: %s", room_code, exc)
        await websocket.close(code=CLOSE_BAD_TOKEN)
        return

    # One round trip rather than two. The join also enforces the membership
    # rule directly: a valid signature is not enough on its own, the
    # participant row has to belong to the room being opened.
    row = (
        await db.execute(
            select(Participant)
            .join(Room, Room.id == Participant.room_id)
            .where(Participant.id == participant_id, Room.code == room_code)
        )
    ).scalar_one_or_none()

    if row is None:
        # Tell "no such room" apart from "not your room" only on this cold
        # path, where the extra query costs nothing that matters.
        room_exists = await db.scalar(select(Room.id).where(Room.code == room_code))
        await websocket.close(
            code=CLOSE_UNKNOWN_ROOM if room_exists is None else CLOSE_NOT_A_MEMBER
        )
        return

    participant = row
    display_name = participant.display_name

    await manager.register(room_code, websocket)
    try:
        # Register before sending the initial state, so the roster this client
        # receives includes this client. The other order left the first person
        # in a room looking at an empty participant list.
        sockets_open = await presence.add_connection(room_code, participant_id, display_name)

        await _send_initial_state(websocket, room_code, participant_id, display_name, db)

        if sockets_open == 1:
            # Only announce the first tab, so reconnects do not spam the room.
            await _broadcast_presence(room_code, "join", participant_id, display_name)

        await _receive_loop(websocket, room_code, participant_id, display_name)
    except WebSocketDisconnect:
        pass
    except Exception:
        logger.exception("Socket for room %s failed", room_code)
    finally:
        # Runs however the socket ended, so neither the connection nor its
        # Redis listener nor its presence entry can leak.
        await manager.unregister(room_code, websocket)
        remaining = await presence.remove_connection(room_code, participant_id)
        if remaining == 0:
            await _broadcast_presence(room_code, "leave", participant_id, display_name)

        # disconnect() drops the room entirely once its last local socket has
        # gone, so this is the signal that nobody on this worker is in the room
        # any more and its documents can be flushed and released.
        if room_code not in manager.active_connections:
            await _release_documents(room_code)


async def _release_documents(room_code: str) -> None:
    """Persist and free a room's documents once the last socket here closes.

    Without this, every room a worker has ever served stays in memory for the
    life of the process. A fresh session is used rather than the websocket's,
    which may have been open for hours by this point.
    """
    try:
        async with AsyncSessionLocal() as db:
            await document_manager.release(room_code, db)
            await board_manager.release(room_code, db)
    except Exception:
        logger.exception("Could not release documents for room %s", room_code)


async def _send_initial_state(
    websocket: WebSocket,
    room_code: str,
    participant_id,
    display_name: str,
    db: AsyncSession,
) -> None:
    """Bring a freshly connected client up to date before it sends anything."""
    await manager.send_personal(websocket, {
        "type": "connected",
        "payload": {
            "room_code": room_code,
            "participant_id": str(participant_id),
            "display_name": display_name,
        },
    })

    doc = await document_manager.get_or_create(room_code, db)
    await manager.send_personal(websocket, {
        "type": "editor_sync",
        "payload": {"update": base64.b64encode(doc.get_update()).decode("ascii")},
    })

    board = await board_manager.get_or_create(room_code, db)
    await manager.send_personal(websocket, {
        "type": "whiteboard_sync",
        "payload": {"update": base64.b64encode(board.get_update()).decode("ascii")},
    })

    await manager.send_personal(websocket, {
        "type": "presence_state",
        "payload": {"participants": await presence.roster(room_code)},
    })


async def _receive_loop(
    websocket: WebSocket,
    room_code: str,
    participant_id,
    display_name: str,
) -> None:
    while True:
        try:
            data = await websocket.receive_json()
        except WebSocketDisconnect:
            raise
        except RuntimeError as exc:
            # Starlette raises a bare RuntimeError, not WebSocketDisconnect,
            # when the peer has already gone away before this read. Treating it
            # as anything other than a normal disconnect logged a full
            # traceback every single time a tab was closed.
            if "disconnect" in str(exc).lower() or "not connected" in str(exc).lower():
                raise WebSocketDisconnect(code=1006) from exc
            raise
        except ValueError:
            await manager.send_personal(websocket, _error("Message was not valid JSON"))
            continue

        if not isinstance(data, dict):
            await manager.send_personal(websocket, _error("Message must be a JSON object"))
            continue

        message_type = data.get("type")

        if message_type not in CLIENT_MESSAGE_TYPES:
            await manager.send_personal(
                websocket, _error(f"Unsupported message type: {message_type!r}")
            )
            continue

        if message_type == "ping":
            await manager.send_personal(websocket, {"type": "pong", "payload": {}})
            continue

        payload = data.get("payload")
        if not isinstance(payload, dict):
            await manager.send_personal(websocket, _error("Message payload must be an object"))
            continue

        if message_type in CRDT_MESSAGE_TYPES:
            update = payload.get("update")
            if not isinstance(update, str):
                await manager.send_personal(
                    websocket, _error("CRDT update must be a base64 string")
                )
                continue
            try:
                base64.b64decode(update, validate=True)
            except (ValueError, TypeError):
                await manager.send_personal(websocket, _error("CRDT update was not valid base64"))
                continue

            # Published only. The Redis subscriber is what folds it into the
            # server-side document, so every worker applies it exactly once.
            await manager.broadcast(room_code, {
                "type": message_type,
                "payload": {"update": update, "from": str(participant_id)},
            })
            continue

        if message_type == "cursor":
            await manager.broadcast(room_code, {
                "type": "cursor",
                "payload": {
                    "participant_id": str(participant_id),
                    "display_name": display_name,
                    "anchor": payload.get("anchor"),
                    "head": payload.get("head"),
                },
            })
            continue

        if message_type == "voice":
            kind = payload.get("kind")

            if kind in VOICE_ANNOUNCEMENTS:
                await manager.broadcast(room_code, {
                    "type": f"voice_{kind}",
                    "payload": {
                        "participant_id": str(participant_id),
                        "display_name": display_name,
                    },
                })
                continue

            if kind not in VOICE_SIGNALS:
                await manager.send_personal(
                    websocket, _error(f"Unsupported voice step: {kind!r}")
                )
                continue

            to = payload.get("to")
            if not isinstance(to, str) or not to:
                await manager.send_personal(
                    websocket, _error("A voice signal must name the peer it is for")
                )
                continue

            data = payload.get("data")
            if not isinstance(data, dict):
                await manager.send_personal(
                    websocket, _error("A voice signal must carry an object")
                )
                continue

            if len(json.dumps(data)) > MAX_VOICE_SIGNAL_LENGTH:
                await manager.send_personal(websocket, _error("Voice signal too large"))
                continue

            await manager.broadcast(room_code, {
                "type": "voice_signal",
                "payload": {
                    "kind": kind,
                    "from": str(participant_id),
                    "display_name": display_name,
                    "to": to,
                    "data": data,
                },
            })
            continue

        if message_type == "chat":
            text = payload.get("text")
            if not isinstance(text, str) or not text.strip():
                await manager.send_personal(websocket, _error("Chat message cannot be empty"))
                continue

            await manager.broadcast(room_code, {
                "type": "chat",
                "payload": {
                    "participant_id": str(participant_id),
                    "display_name": display_name,
                    "text": text[:MAX_CHAT_LENGTH],
                },
            })


async def _broadcast_presence(room_code: str, event: str, participant_id, display_name: str) -> None:
    await manager.broadcast(room_code, {
        "type": "presence",
        "payload": {
            "event": event,
            "participant_id": str(participant_id),
            "display_name": display_name,
            "participants": await presence.roster(room_code),
        },
    })


def _error(detail: str) -> dict:
    return {"type": "error", "payload": {"detail": detail}}
