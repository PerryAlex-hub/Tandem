from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.problem import Problem
from app.models.problem_catalog import ProblemCatalog


def _openable(stmt):
    """Restrict a query to problems that can actually be opened.

    The catalog lists every problem LeetCode has, including the ~785 that are
    Premium. LeetCode serves no description for those to anyone without a
    subscription, so there is nothing to cache and never will be: opening one
    could only ever fail. They were listed anyway, which meant a visible search
    result that answered with a 503 complaining about an unreachable container
    -- a confusing way to say "this one is paywalled".

    Requiring a cached body is a more honest filter than a flag would be,
    because it describes the thing we actually need rather than the reason it
    is missing: a problem is listed exactly when its text is on hand to show.

    It does mean the catalog must be seeded before anything appears. That is
    app/scripts/prefetch_problem_bodies.py, which is a deployment step anyway.
    """
    return stmt.join(Problem, Problem.frontend_id == ProblemCatalog.frontend_id)


def _filtered(stmt, query: str | None, difficulty: str | None):
    """Apply the shared search filters, so search and count never disagree."""
    stmt = _openable(stmt)
    if query:
        stmt = stmt.where(ProblemCatalog.title.ilike(f"%{query.strip()}%"))
    if difficulty:
        stmt = stmt.where(ProblemCatalog.difficulty == difficulty)
    return stmt


async def search_problems(
    db: AsyncSession,
    query: str | None,
    difficulty: str | None,
    limit: int,
    offset: int,
) -> list[ProblemCatalog]:
    stmt = _filtered(select(ProblemCatalog), query, difficulty)
    stmt = stmt.order_by(ProblemCatalog.frontend_id).limit(limit).offset(offset)

    result = await db.execute(stmt)
    return list(result.scalars().all())


async def count_problems(db: AsyncSession, query: str | None, difficulty: str | None) -> int:
    stmt = _filtered(select(func.count()).select_from(ProblemCatalog), query, difficulty)
    return int((await db.execute(stmt)).scalar() or 0)


async def random_problem(db: AsyncSession, difficulty: str | None) -> ProblemCatalog | None:
    """One catalog entry at random, from the problems that can be opened.

    ORDER BY random() scans the table, which is fine here: the catalog is a few
    thousand rows and this is a deliberate user action, not a hot path.
    """
    stmt = _filtered(select(ProblemCatalog), None, difficulty)
    stmt = stmt.order_by(func.random()).limit(1)
    return (await db.execute(stmt)).scalar_one_or_none()
