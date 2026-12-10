"""Fan-out of room messages across websockets and across workers.

Every message a room sends goes through Redis pub/sub rather than straight to
the local sockets. That means it reaches clients attached to *other* uvicorn
workers too, and it gives us one place where all of a room's traffic is
ordered.

That single ordered stream is also where collaborative document updates get
applied. If each worker applied only the updates arriving on its own sockets,
the server-side copies of the editor and whiteboard would silently drift apart
once there was more than one worker. Applying in the subscriber instead means
every worker sees every update, in the same order.
"""

import asyncio
import base64
import json
import logging

from fastapi import WebSocket
from redis.asyncio.client import PubSub

from app.core.redis_client import redis_client

logger = logging.getLogger(__name__)

# Message types whose payload carries a CRDT update we need to fold into the
# server-side document. Maps the message type to the manager that owns it.
DOCUMENT_MESSAGE_TYPES = {"editor_update": "editor", "whiteboard_update": "board"}


def _channel(room_code: str) -> str:
    return f"room:{room_code}:broadcast"


class ConnectionManager:
    def __init__(self) -> None:
        self.active_connections: dict[str, set[WebSocket]] = {}
        self._listen_tasks: dict[str, asyncio.Task] = {}
        self._pubsubs: dict[str, PubSub] = {}

    async def register(self, room_code: str, websocket: WebSocket) -> None:
        """Start fanning out to an already-accepted socket.

        The route accepts the handshake itself, so that it can be accepted
        before the slow validation work and so that rejections can carry a real
        close code. This method only takes over the fan-out bookkeeping.
        """
        is_new_room = room_code not in self.active_connections
        self.active_connections.setdefault(room_code, set()).add(websocket)

        if is_new_room:
            # Subscribe before returning, so a broadcast sent immediately after
            # connect() (the join notice, for instance) isn't published into a
            # channel nobody is listening on yet.
            pubsub = redis_client.pubsub()
            await pubsub.subscribe(_channel(room_code))
            self._pubsubs[room_code] = pubsub
            self._listen_tasks[room_code] = asyncio.create_task(self._listen(room_code, pubsub))

    async def unregister(self, room_code: str, websocket: WebSocket) -> None:
        connections = self.active_connections.get(room_code)
        if not connections:
            return

        connections.discard(websocket)
        if connections:
            return

        del self.active_connections[room_code]

        task = self._listen_tasks.pop(room_code, None)
        if task is not None:
            task.cancel()

        pubsub = self._pubsubs.pop(room_code, None)
        if pubsub is not None:
            try:
                await pubsub.unsubscribe(_channel(room_code))
                await pubsub.aclose()
            except Exception:
                logger.debug("Failed to tear down pubsub for room %s", room_code, exc_info=True)

    async def broadcast(self, room_code: str, message: dict) -> None:
        """Publish a message to everyone in the room, on every worker."""
        await redis_client.publish(_channel(room_code), json.dumps(message))

    async def send_personal(self, websocket: WebSocket, message: dict) -> None:
        """Reply to one socket only. Never goes through Redis."""
        try:
            await websocket.send_json(message)
        except Exception:
            logger.debug("Dropped a personal message to a closed socket", exc_info=True)

    async def _listen(self, room_code: str, pubsub: PubSub) -> None:
        try:
            async for raw_message in pubsub.listen():
                if raw_message["type"] != "message":
                    continue

                try:
                    message = json.loads(raw_message["data"])
                except (ValueError, TypeError):
                    logger.warning("Unparseable message on %s", _channel(room_code))
                    continue

                await self._apply_document_update(room_code, message)
                await self._fan_out(room_code, message)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Listener for room %s stopped unexpectedly", room_code)

    async def _apply_document_update(self, room_code: str, message: dict) -> None:
        """Fold an editor/whiteboard update into this worker's copy of the doc."""
        doc_type = DOCUMENT_MESSAGE_TYPES.get(message.get("type"))
        if doc_type is None:
            return

        # Imported here rather than at module scope: the document managers sit
        # alongside this module and importing them eagerly would couple the
        # transport layer to them at import time.
        from app.core.board_manager import board_manager
        from app.core.document_manager import document_manager

        try:
            update_bytes = base64.b64decode(message["payload"]["update"])
        except (KeyError, TypeError, ValueError):
            logger.warning("Document update on %s had no usable payload", room_code)
            return

        manager = document_manager if doc_type == "editor" else board_manager
        try:
            doc = await manager.get_or_create(room_code)
            doc.apply_update(update_bytes)
            await manager.save(room_code)
        except Exception:
            logger.exception("Could not apply %s update for room %s", doc_type, room_code)

    async def _fan_out(self, room_code: str, message: dict) -> None:
        """Send to every local socket, dropping the ones that have died.

        A single broken socket used to raise and kill the listener, taking
        broadcast down for the whole room. Now failures are collected and the
        offending sockets are pruned.
        """
        connections = list(self.active_connections.get(room_code, ()))
        if not connections:
            return

        results = await asyncio.gather(
            *(connection.send_json(message) for connection in connections),
            return_exceptions=True,
        )

        for connection, result in zip(connections, results):
            if isinstance(result, Exception):
                logger.debug("Pruning a socket that failed to receive", exc_info=result)
                await self.unregister(room_code, connection)


manager = ConnectionManager()
