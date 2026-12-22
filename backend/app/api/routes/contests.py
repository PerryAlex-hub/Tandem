"""Browsing contest problems.

Kept apart from /problems rather than folded into it. The two catalogues are
searched on different things -- one by difficulty band, the other by a numeric
rating -- and a single endpoint taking both would spend most of its body
working out which half of its arguments to ignore.
"""

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.schemas.contest import ContestProblemOut, ContestProblemSummary
from app.services.contest_problem_service import (
    contest_problem_out,
    count_contest_problems,
    get_contest_problem,
    random_contest_problem,
    search_contest_problems,
)

router = APIRouter(prefix="/contests", tags=["contests"])


@router.get("/search", response_model=list[ContestProblemSummary])
async def search_endpoint(
    q: str | None = None,
    source: str | None = None,
    min_rating: int | None = Query(None, ge=0),
    max_rating: int | None = Query(None, ge=0),
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
):
    return await search_contest_problems(db, q, source, min_rating, max_rating, limit, offset)


@router.get("/count")
async def count_endpoint(
    q: str | None = None,
    source: str | None = None,
    min_rating: int | None = Query(None, ge=0),
    max_rating: int | None = Query(None, ge=0),
    db: AsyncSession = Depends(get_db),
):
    return {"total": await count_contest_problems(db, q, source, min_rating, max_rating)}


@router.get("/random", response_model=ContestProblemOut)
async def random_endpoint(
    min_rating: int | None = Query(None, ge=0),
    max_rating: int | None = Query(None, ge=0),
    language: str = "python",
    db: AsyncSession = Depends(get_db),
):
    problem = await random_contest_problem(db, min_rating, max_rating)
    if problem is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No contest problems match that range")
    return await contest_problem_out(db, problem, language)


@router.get("/{slug}", response_model=ContestProblemOut)
async def get_endpoint(slug: str, language: str = "python", db: AsyncSession = Depends(get_db)):
    problem = await get_contest_problem(db, slug)
    if problem is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such contest problem")
    return await contest_problem_out(db, problem, language)
