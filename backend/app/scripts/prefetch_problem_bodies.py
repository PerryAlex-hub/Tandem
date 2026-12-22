"""Cache problem bodies into Postgres ahead of time.

Normally a problem's body -- description, examples, starter code -- is fetched
the first time somebody opens it and stored in `problems` forever
(app/services/problem_service.py). That lazy path assumes the upstream LeetCode
API is reachable, and in production it is not: the container that serves it is
not deployed, because a free Render workspace can only keep one web service
awake. A problem nobody has opened yet would answer 503.

This script closes that gap. It walks the catalog, fetches every body that is
missing, and writes it to the same table the lazy path writes to, so by the
time the backend is deployed every problem is already a plain database read.

It is safe to stop and re-run: each pass only looks at rows that are still
missing, so an interrupted run resumes rather than starting over.

Usage, from backend/ with the venv active and docker compose up leetcode-api:

    python -m app.scripts.prefetch_problem_bodies              # everything
    python -m app.scripts.prefetch_problem_bodies --limit 200  # a first slice
    python -m app.scripts.prefetch_problem_bodies --max-id 500 # classics only
"""

import argparse
import asyncio
import logging
import time

import httpx
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert

from app.core.config import settings
from app.db.session import AsyncSessionLocal, engine
from app.models.problem import Problem
from app.models.problem_catalog import ProblemCatalog

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)-7s %(message)s")
logger = logging.getLogger("prefetch")

# httpx logs a line per request at INFO, which at four thousand requests buries
# the progress output entirely.
logging.getLogger("httpx").setLevel(logging.WARNING)

# The local container is a thin scraper in front of LeetCode's own GraphQL API,
# so the rate that matters is not the container's -- it is LeetCode's. Two in
# flight, paced to the rate below, keeps this to roughly the traffic of one
# person browsing quickly. It makes a full pass take around half an hour
# instead of ten minutes, which is the right trade for a job that runs once.
#
# Note that alfa-leetcode-api ships its own limiter, 120 requests an hour, set
# for its public instance and not configurable by environment variable. A local
# container needs that raised before a full pass will finish; see README.
CONCURRENCY = 2

# Requests per second, across all workers.
DEFAULT_RPS = 2.0

# Rows per database round trip. Neon is in another region, so each commit costs
# real latency; batching keeps the run bound by the upstream API rather than by
# the database.
BATCH_SIZE = 25

# A premium problem returns a body with no content: it is paywalled, so there is
# nothing to fetch and never will be. These are skipped rather than retried.
MAX_ATTEMPTS = 3


async def fetch_body(client: httpx.AsyncClient, slug: str) -> dict | None:
    """One problem body, or None if it is unavailable for good."""
    for attempt in range(1, MAX_ATTEMPTS + 1):
        try:
            response = await client.get("/select/raw", params={"titleSlug": slug})
            if response.status_code == 429:
                # Back off and let the scraper breathe.
                await asyncio.sleep(2 * attempt)
                continue
            response.raise_for_status()
            question = response.json().get("question")
            if not question:
                logger.warning("%s: upstream returned no question", slug)
                return None
            return question
        except (httpx.HTTPError, ValueError) as exc:
            if attempt == MAX_ATTEMPTS:
                logger.warning("%s: giving up after %s attempts (%s)", slug, attempt, exc)
                return None
            await asyncio.sleep(1.5 * attempt)
    return None


def to_row(frontend_id: int, data: dict) -> dict | None:
    """Shape a body the way problem_service.get_problem does.

    Kept in step with that function on purpose: a row written here must be
    indistinguishable from one written by the lazy path, or a prefetched
    problem would behave differently from a lazily fetched one.
    """
    content = data.get("content") or ""
    if not content:
        # Premium problem: the description is behind LeetCode's paywall, so an
        # empty body would render as a blank problem pane. Better absent.
        return None

    return {
        "frontend_id": frontend_id,
        "title_slug": data["titleSlug"],
        "title": data["title"],
        "difficulty": data["difficulty"],
        "description_html": content,
        "example_testcases": data.get("exampleTestcases") or "",
        "topic_tags": data.get("topicTags") or [],
        "code_snippets": data.get("codeSnippets") or [],
    }


async def write_batch(rows: list[dict]) -> None:
    """Upsert a batch, ignoring rows the lazy path has since written itself."""
    if not rows:
        return
    async with AsyncSessionLocal() as db:
        stmt = pg_insert(Problem).values(rows)
        # do_nothing rather than do_update: a body never changes, so an
        # existing row is already correct and rewriting it would only cost a
        # write. This is also what makes concurrent runs harmless.
        stmt = stmt.on_conflict_do_nothing(index_elements=["frontend_id"])
        await db.execute(stmt)
        await db.commit()


async def missing_entries(max_id: int | None, limit: int | None) -> list[tuple[int, str]]:
    """Catalog entries with no cached body yet, lowest id first.

    Ordering by id is not cosmetic: the low numbers are the problems people
    actually practise on, so an interrupted run still leaves the useful half
    of the catalog cached.
    """
    async with AsyncSessionLocal() as db:
        stmt = (
            select(ProblemCatalog.frontend_id, ProblemCatalog.title_slug)
            .outerjoin(Problem, Problem.frontend_id == ProblemCatalog.frontend_id)
            .where(Problem.frontend_id.is_(None))
            .order_by(ProblemCatalog.frontend_id)
        )
        if max_id is not None:
            stmt = stmt.where(ProblemCatalog.frontend_id <= max_id)
        if limit is not None:
            stmt = stmt.limit(limit)
        return [(row[0], row[1]) for row in (await db.execute(stmt)).all()]


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limit", type=int, default=None, help="stop after this many problems")
    parser.add_argument("--max-id", type=int, default=None, help="only problems up to this id")
    parser.add_argument(
        "--rps", type=float, default=DEFAULT_RPS,
        help=f"requests per second against the upstream API (default {DEFAULT_RPS})",
    )
    args = parser.parse_args()

    todo = await missing_entries(args.max_id, args.limit)
    if not todo:
        logger.info("Nothing to do: every catalog entry already has a body.")
        await engine.dispose()
        return

    logger.info(
        "Fetching %s problem bodies from %s at ~%.1f/s (about %.0f minutes)",
        len(todo), settings.leetcode_api_base, args.rps, len(todo) / max(args.rps, 1e-9) / 60,
    )
    started = time.monotonic()
    done = skipped = 0
    batch: list[dict] = []
    lock = asyncio.Lock()
    gate = asyncio.Semaphore(CONCURRENCY)

    # A shared throttle, not a per-worker sleep: each request waits until the
    # next slot is due, so the pace holds whatever CONCURRENCY is set to.
    interval = 1.0 / args.rps if args.rps > 0 else 0.0
    next_slot = 0.0
    pace_lock = asyncio.Lock()

    async def pace() -> None:
        nonlocal next_slot
        if interval <= 0:
            return
        async with pace_lock:
            now = asyncio.get_running_loop().time()
            wait = max(next_slot - now, 0.0)
            next_slot = max(next_slot, now) + interval
        if wait:
            await asyncio.sleep(wait)

    async with httpx.AsyncClient(base_url=settings.leetcode_api_base, timeout=30.0) as client:

        async def one(frontend_id: int, slug: str) -> None:
            nonlocal done, skipped, batch
            async with gate:
                await pace()
                data = await fetch_body(client, slug)

            row = to_row(frontend_id, data) if data else None

            async with lock:
                if row is None:
                    skipped += 1
                else:
                    batch.append(row)
                    done += 1

                if len(batch) >= BATCH_SIZE:
                    pending, batch = batch, []
                    await write_batch(pending)
                    rate = (done + skipped) / max(time.monotonic() - started, 1e-9)
                    remaining = len(todo) - done - skipped
                    logger.info(
                        "%s/%s cached, %s skipped, %.1f/s, ~%.0fs left",
                        done, len(todo), skipped, rate, remaining / max(rate, 1e-9),
                    )

        await asyncio.gather(*(one(fid, slug) for fid, slug in todo))

    await write_batch(batch)
    logger.info(
        "Done: %s cached, %s skipped (premium or unavailable), in %.0fs",
        done, skipped, time.monotonic() - started,
    )
    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
