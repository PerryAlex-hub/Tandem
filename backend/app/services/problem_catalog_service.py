from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.problem_catalog import ProblemCatalog


def _filtered(stmt, query: str | None, difficulty: str | None):
    """Apply the shared search filters, so search and count never disagree."""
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
    """One catalog entry at random.

    ORDER BY random() scans the table, which is fine here: the catalog is a few
    thousand rows and this is a deliberate user action, not a hot path.
    """
    stmt = _filtered(select(ProblemCatalog), None, difficulty)
    stmt = stmt.order_by(func.random()).limit(1)
    return (await db.execute(stmt)).scalar_one_or_none()
