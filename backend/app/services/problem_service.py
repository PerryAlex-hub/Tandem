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
from app.models.problem import Problem
from app.models.problem_catalog import ProblemCatalog
from app.schemas.problem import ProblemOut
from app.schemas.submission import GradingSupport

logger = logging.getLogger(__name__)


def problem_to_schema(problem: Problem) -> ProblemOut:
    """Serialise a problem, including whether Submit can grade it."""
    # Imported here to avoid a circular import: the submission service needs
    # the Problem model, and this module needs its grading check.
    from app.services.submission_service import describe_grading

    out = ProblemOut.model_validate(problem)
    out.grading = GradingSupport(**describe_grading(problem))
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
