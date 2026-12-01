from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.schemas.problem import ProblemOut
from app.schemas.problem_catalog import ProblemCatalogOut
from app.services.problem_catalog_service import count_problems, random_problem, search_problems
from app.services.problem_service import get_problem, problem_to_schema

router = APIRouter(prefix="/problems", tags=["problems"])

DIFFICULTIES = {"Easy", "Medium", "Hard"}


def _normalise_difficulty(difficulty: str | None) -> str | None:
    if difficulty is None:
        return None
    titled = difficulty.strip().title()
    if titled not in DIFFICULTIES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"difficulty must be one of {', '.join(sorted(DIFFICULTIES))}",
        )
    return titled


@router.get("/search", response_model=list[ProblemCatalogOut])
async def search_problems_endpoint(
    q: str | None = None,
    difficulty: str | None = None,
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: AsyncSession = Depends(get_db),
):
    """Search the problem catalog by title and difficulty."""
    return await search_problems(db, q, _normalise_difficulty(difficulty), limit, offset)


@router.get("/count")
async def count_problems_endpoint(
    q: str | None = None,
    difficulty: str | None = None,
    db: AsyncSession = Depends(get_db),
):
    """How many problems match a search, so the frontend can paginate."""
    total = await count_problems(db, q, _normalise_difficulty(difficulty))
    return {"total": total}


@router.get("/random", response_model=ProblemOut)
async def random_problem_endpoint(
    difficulty: str | None = None,
    db: AsyncSession = Depends(get_db),
):
    """Pick a problem at random, optionally of a given difficulty."""
    entry = await random_problem(db, _normalise_difficulty(difficulty))
    if entry is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No problems in the catalog. Has the seed script been run?",
        )

    problem = await get_problem(db, entry.frontend_id)
    if problem is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Problem could not be loaded"
        )
    return problem_to_schema(problem)


@router.get("/{frontend_id}", response_model=ProblemOut)
async def get_problem_endpoint(frontend_id: int, db: AsyncSession = Depends(get_db)):
    """The full problem: description, examples, starter code per language."""
    problem = await get_problem(db, frontend_id)
    if problem is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Problem not found"
        )
    return problem_to_schema(problem)
