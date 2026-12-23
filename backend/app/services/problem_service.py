"""Fetching problems, with Postgres as a permanent cache.

The catalog table holds every problem's id, slug, title and difficulty, seeded
once by app/scripts/seed_problem_catalog.py. The full body of a problem (the
description, examples and starter code) is only fetched the first time someone
opens it, then stored in `problems` forever. Problems do not change, so there
is no invalidation to worry about, and a room never waits on the upstream API
twice for the same problem.
"""

import logging

import httpx
from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.redis_client import redis_client
from app.models.problem import Problem
from app.models.problem_catalog import ProblemCatalog
from app.schemas.problem import ProblemOut
from app.schemas.submission import GradingSupport
from app.services.problem_test_service import count_cases

logger = logging.getLogger(__name__)


def problem_to_schema(problem: Problem, imported_cases: int = 0) -> ProblemOut:
    """Serialise a problem, including whether Submit can grade it.

    `imported_cases` widens what counts as gradable: with a stored test set
    there is no need to scrape expected outputs out of the description, which
    is the check most problems used to fail.
    """
    # Imported here to avoid a circular import: the submission service needs
    # the Problem model, and this module needs its grading check.
    from app.services.submission_service import describe_grading, gradable_languages

    out = ProblemOut.model_validate(problem)
    out.grading = GradingSupport(**describe_grading(problem, imported_cases=imported_cases))
    # The verdict above is Python's. This is the whole list, so the editor can
    # show which languages grade before anyone switches to one that does not.
    out.gradable_languages = gradable_languages(problem, imported_cases=imported_cases)
    return out


# Problems never change once fetched, so a cached copy can never go stale.
# A day keeps the key from living forever if the schema is reshaped.
PROBLEM_CACHE_TTL_SECONDS = 24 * 60 * 60


def _problem_cache_key(frontend_id: int) -> str:
    # v4: problems whose statement accepts more than one correct answer are no
    # longer reported as gradable. An entry written before that would offer
    # Submit on a problem Submit now declines.
    # v3: the cached value now lists every language that can grade the problem,
    # not just whether Python can. An entry written before that would leave the
    # editor thinking only Python grades.
    # v2: the cached value includes a gradability verdict, and importing a test
    # set changes that verdict. Bumping the version retires entries written
    # before the import rather than serving a stale "cannot grade this" for a
    # problem that is now gradable.
    return f"problem:out:v4:{frontend_id}"


async def get_problem_out(db: AsyncSession, frontend_id: int) -> ProblemOut | None:
    """The serialised problem, served from Redis when possible.

    Postgres already caches problem bodies, but it is in another region: a
    read costs roughly 250ms of network for each round trip it takes, and
    opening a problem was measured at 2-5 seconds. Redis is local, so a hit
    here is sub-millisecond. The work this skips is pure reference data, which
    is why caching it needs no invalidation.
    """
    key = _problem_cache_key(frontend_id)

    try:
        raw = await redis_client.get(key)
        if raw is not None:
            return ProblemOut.model_validate_json(raw)
    except Exception:
        # A cache is never a reason to fail a request.
        logger.warning("Could not read problem %s from cache", frontend_id, exc_info=True)

    problem = await get_problem(db, frontend_id)
    if problem is None:
        return None

    out = problem_to_schema(problem, imported_cases=await count_cases(db, frontend_id))
    try:
        await redis_client.set(key, out.model_dump_json(), ex=PROBLEM_CACHE_TTL_SECONDS)
    except Exception:
        logger.warning("Could not cache problem %s", frontend_id, exc_info=True)
    return out


async def get_problem(db: AsyncSession, frontend_id: int) -> Problem | None:
    cached = (
        await db.execute(select(Problem).where(Problem.frontend_id == frontend_id))
    ).scalar_one_or_none()
    if cached is not None:
        return cached

    catalog_entry = (
        await db.execute(select(ProblemCatalog).where(ProblemCatalog.frontend_id == frontend_id))
    ).scalar_one_or_none()
    if catalog_entry is None:
        return None

    data = await _fetch_problem_body(catalog_entry.title_slug)

    problem = Problem(
        frontend_id=frontend_id,
        title_slug=data["titleSlug"],
        title=data["title"],
        difficulty=data["difficulty"],
        description_html=data.get("content") or "",
        example_testcases=data.get("exampleTestcases") or "",
        topic_tags=data.get("topicTags") or [],
        code_snippets=data.get("codeSnippets") or [],
    )

    db.add(problem)
    try:
        await db.commit()
    except IntegrityError:
        # Two requests opened the same problem at once and the other won.
        # Its row is just as good as ours.
        await db.rollback()
        return (
            await db.execute(select(Problem).where(Problem.frontend_id == frontend_id))
        ).scalar_one_or_none()

    await db.refresh(problem)
    return problem


async def _fetch_problem_body(title_slug: str) -> dict:
    """Pull the full problem from the self-hosted LeetCode API."""
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            response = await client.get(
                f"{settings.leetcode_api_base}/select/raw",
                params={"titleSlug": title_slug},
            )
            response.raise_for_status()
    except httpx.HTTPError as exc:
        logger.warning("Could not fetch problem %s: %s", title_slug, exc)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The problem source is unreachable. Is the leetcode-api container running?",
        ) from exc

    body = response.json()
    question = body.get("question")
    if not question:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"The problem source returned no data for {title_slug!r}",
        )

    return question
