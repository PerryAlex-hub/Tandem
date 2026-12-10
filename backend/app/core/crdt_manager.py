"""Shared machinery for the room's collaborative documents.

The editor and the whiteboard are the same problem twice over: a CRDT document
per room, cached in memory, backed by Redis for speed and Postgres for
durability. The only differences are the Redis key prefix, the snapshot type
and the shape of the document root. So the behaviour lives here once.

Three tiers, fastest first:

  memory   the live pycrdt Doc this worker is applying updates to
  Redis    the hot copy, shared across workers, written on every update
  Postgres a snapshot flushed every 30 seconds and on shutdown

A room that has been idle is released from memory, which is what keeps a
long-running server from holding every room it has ever seen. Releasing is
safe: the next connection rebuilds the document from Redis or Postgres.
"""

import logging

from pycrdt import Doc
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.redis_client import redis_client
from app.services.snapshot_service import load_snapshot, upsert_snapshot

logger = logging.getLogger(__name__)


class CRDTManager:
    """One of these per document kind. `doc_type` is also the snapshot type."""

    def __init__(self, doc_type: str, root_name: str, root_type: type) -> None:
        self.doc_type = doc_type
        self.root_name = root_name
        self.root_type = root_type
        self.docs: dict[str, Doc] = {}

    def _redis_key(self, room_code: str) -> str:
        return f"doc:{self.doc_type}:{room_code}"

    async def get_or_create(self, room_code: str, db: AsyncSession | None = None) -> Doc:
        if room_code in self.docs:
            return self.docs[room_code]

        doc = Doc()
        doc.get(self.root_name, type=self.root_type)

        snapshot = await redis_client.get(self._redis_key(room_code))

        if snapshot is None and db is not None:
            snapshot = await load_snapshot(db, room_code, self.doc_type)
            if snapshot is not None:
                # Repopulate the hot cache so we do not hit Postgres again.
                await redis_client.set(self._redis_key(room_code), snapshot)

        if snapshot is not None:
            try:
                doc.apply_update(snapshot)
            except Exception:
                # A corrupt snapshot should cost the room its history, not its
                # ability to open. Starting empty is the lesser failure.
                logger.exception("Discarding unreadable %s snapshot for %s", self.doc_type, room_code)

        self.docs[room_code] = doc
        return doc

    async def save(self, room_code: str) -> None:
        doc = self.docs.get(room_code)
        if doc is None:
            return
        await redis_client.set(self._redis_key(room_code), doc.get_update())

    async def release(self, room_code: str, db: AsyncSession) -> None:
        """Flush a room to Postgres and drop it from memory.

        Called when the last socket for a room closes on this worker.
        """
        doc = self.docs.pop(room_code, None)
        if doc is None:
            return

        try:
            await upsert_snapshot(db, room_code, self.doc_type, doc.get_update())
        except Exception:
            logger.exception("Could not flush %s for room %s on release", self.doc_type, room_code)
            # Redis still holds the hot copy, so nothing is lost yet; the
            # periodic flush will try again for rooms still in memory.
