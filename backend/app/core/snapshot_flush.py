"""Periodically persist in-memory documents to Postgres.

Redis holds the hot copy and is written on every update, but Redis is a cache.
This loop is what makes a room survive the cache being cleared or the whole
stack being restarted.
"""

import asyncio
import logging

from app.core.board_manager import board_manager
from app.core.document_manager import document_manager
from app.db.session import AsyncSessionLocal
from app.services.snapshot_service import upsert_snapshot

FLUSH_INTERVAL_SECONDS = 30

logger = logging.getLogger(__name__)

MANAGERS = (document_manager, board_manager)


async def flush_once() -> None:
    async with AsyncSessionLocal() as db:
        for manager in MANAGERS:
            # Snapshot the dict first: the loop awaits, and a socket closing
            # mid-flush would otherwise mutate it while we iterate.
            for room_code, doc in list(manager.docs.items()):
                await upsert_snapshot(db, room_code, manager.doc_type, doc.get_update())


async def flush_loop() -> None:
    while True:
        await asyncio.sleep(FLUSH_INTERVAL_SECONDS)
        try:
            await flush_once()
        except asyncio.CancelledError:
            raise
        except Exception:
            # A failed flush must not kill the loop. Redis still holds the hot
            # copy, so we simply try again next interval.
            logger.exception("Snapshot flush failed; will retry")
