"""Reading contest problems.

Much simpler than problem_service: these are imported whole, so there is no
upstream API to call, nothing to scrape and nothing to cache against a slow
third party. Everything here is a query.
"""

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.execution.stubs import is_multi_test, stub_for
from app.models.contest_problem import ContestProblem, ContestTest
from app.schemas.contest import ContestProblemOut
from app.services.contest_service import describe_grading
from app.services.runners.base import SUPPORTED_LANGUAGES


def _filtered(statement, q: str | None, source: str | None,
              min_rating: int | None, max_rating: int | None):
    if q:
        like = f"%{q.strip()}%"
        statement = statement.where(ContestProblem.title.ilike(like))
    if source:
        statement = statement.where(ContestProblem.source == source)
    if min_rating is not None:
        statement = statement.where(ContestProblem.rating >= min_rating)
    if max_rating is not None:
        statement = statement.where(ContestProblem.rating <= max_rating)
    return statement


async def search_contest_problems(
    db: AsyncSession,
    q: str | None = None,
    source: str | None = None,
    min_rating: int | None = None,
    max_rating: int | None = None,
    limit: int = 50,
    offset: int = 0,
) -> list[ContestProblem]:
    statement = _filtered(select(ContestProblem), q, source, min_rating, max_rating)
    # Easiest first: the picker should open on something approachable.
    statement = statement.order_by(ContestProblem.rating.asc(), ContestProblem.slug.asc())
    rows = await db.execute(statement.limit(limit).offset(offset))
    return list(rows.scalars().all())


async def count_contest_problems(
    db: AsyncSession, q: str | None = None, source: str | None = None,
    min_rating: int | None = None, max_rating: int | None = None,
) -> int:
    statement = _filtered(select(func.count(ContestProblem.slug)), q, source, min_rating, max_rating)
    return int(await db.scalar(statement) or 0)


async def random_contest_problem(
    db: AsyncSession, min_rating: int | None = None, max_rating: int | None = None
) -> ContestProblem | None:
    statement = _filtered(select(ContestProblem), None, None, min_rating, max_rating)
    rows = await db.execute(statement.order_by(func.random()).limit(1))
    return rows.scalar_one_or_none()


async def get_contest_problem(db: AsyncSession, slug: str) -> ContestProblem | None:
    return await db.scalar(select(ContestProblem).where(ContestProblem.slug == slug))


async def count_contest_cases(db: AsyncSession, slug: str) -> int:
    return int(await db.scalar(
        select(ContestTest.case_count).where(ContestTest.slug == slug)
    ) or 0)


async def load_contest_cases(db: AsyncSession, slug: str) -> list[dict]:
    cases = await db.scalar(select(ContestTest.cases).where(ContestTest.slug == slug))
    return list(cases or [])


async def contest_problem_out(
    db: AsyncSession, problem: ContestProblem, language: str = "python"
) -> ContestProblemOut:
    """The full problem, with the starter stub for the room's language."""
    case_count = await count_contest_cases(db, problem.slug)
    out = ContestProblemOut.model_validate(problem)
    out.case_count = case_count
    # Whether the skeleton loops over cases is a property of the problem, so
    # it is read from the statement rather than fixed per language.
    out.starter_code = stub_for(language, multi_test=is_multi_test(problem.statement))
    out.grading = describe_grading(problem, case_count)
    # A contest problem is judged on what the program prints, so every
    # language the runner can execute can also be graded -- no marshalling,
    # no signature, nothing language-specific to go wrong.
    out.gradable_languages = sorted(SUPPORTED_LANGUAGES) if case_count else []
    return out
