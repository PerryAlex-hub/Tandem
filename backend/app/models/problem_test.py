from datetime import datetime

from sqlalchemy import JSON, DateTime, Integer, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class ProblemTest(Base):
    """A fuller set of test cases for one problem than LeetCode publishes.

    `exampleTestcases` only carries the two or three cases printed in the
    problem statement, and the real judge set is server-side at LeetCode and
    not in any public API. So a submission graded on examples alone passes on
    three inputs, which is not much of a check: an off-by-one that the worked
    examples happen not to exercise sails through.

    Rows here come from an openly licensed set of generated cases, imported by
    app/scripts/import_test_cases.py. Keeping them in their own table rather
    than as a column on `problems` means re-importing never rewrites problem
    text, and a problem with no imported set simply has no row and falls back
    to its examples.

    `cases` is a list of {"args": [...], "expected": ...}, already positional
    and in signature order, so grading does no parsing at run time.
    """

    __tablename__ = "problem_tests"

    frontend_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    title_slug: Mapped[str] = mapped_column(String(255), unique=True, index=True)

    cases: Mapped[list] = mapped_column(JSON, nullable=False)
    case_count: Mapped[int] = mapped_column(Integer, nullable=False)

    # Where the cases came from, so a future import can tell its own rows from
    # another source's rather than guessing.
    source: Mapped[str] = mapped_column(String(50), nullable=False)

    imported_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
