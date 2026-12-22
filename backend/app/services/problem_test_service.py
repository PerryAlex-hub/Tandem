"""Reading the imported test cases for a problem.

Separate from problem_service because these rows have a different lifecycle:
problem text is fetched once and never changes, while a test set is replaced
wholesale whenever app/scripts/import_test_cases.py runs again.
"""

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.problem_test import ProblemTest


async def load_cases(db: AsyncSession, frontend_id: int) -> list[dict] | None:
    """Every imported case for a problem, or None if it has no imported set."""
    row = (
        await db.execute(select(ProblemTest.cases).where(ProblemTest.frontend_id == frontend_id))
    ).scalar_one_or_none()
    return row or None


async def count_cases(db: AsyncSession, frontend_id: int) -> int:
    """How many imported cases a problem has, for the gradability check.

    Counted from the stored column rather than by loading the cases: the
    gradability check runs every time a problem is opened, and the cases
    themselves can be a hundred rows of nested lists.
    """
    row = (
        await db.execute(
            select(ProblemTest.case_count).where(ProblemTest.frontend_id == frontend_id)
        )
    ).scalar_one_or_none()
    return int(row or 0)
