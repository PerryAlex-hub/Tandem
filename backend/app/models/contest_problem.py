from datetime import datetime

from sqlalchemy import JSON, DateTime, Integer, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class ContestProblem(Base):
    """A competitive-programming problem: read stdin, print stdout.

    These come from a different world than the LeetCode catalogue in
    `problems`. There is no method to fill in and no starter code to pre-fill:
    you write a whole program, it reads standard input and prints an answer.

    That difference is the reason these are worth having. Grading a LeetCode
    problem means generating a harness that calls one method, which the
    harness can only do in Python -- so auto-grading has always been
    Python-only. Grading one of these means running the program and comparing
    what it printed, which works identically in every language the runner
    supports.

    Only problems that can be graded by comparing output are imported. A great
    many competitive problems accept more than one valid answer ("print any
    such pair"), and grading those on text would fail correct submissions, so
    they are filtered out at import time rather than shipped as a trap.
    """

    __tablename__ = "contest_problems"

    # The dataset's own name, slugified -- "1554_A. Cherry" -> "1554-a-cherry".
    # Used as the public id the way `title_slug` is for a LeetCode problem.
    slug: Mapped[str] = mapped_column(String(255), primary_key=True)
    title: Mapped[str] = mapped_column(String(255))

    # Which site it came from, and that site's own difficulty number. For
    # Codeforces this is the familiar 800-3500 rating.
    source: Mapped[str] = mapped_column(String(32), index=True)
    rating: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    tags: Mapped[list] = mapped_column(JSON, default=list)

    # Plain text, not HTML: the dataset ships statements as prose with LaTeX
    # fragments, and there is no markup to preserve.
    statement: Mapped[str] = mapped_column(Text)

    # The first public case, shown with the statement so the input format is
    # visible without reading the prose twice.
    sample_input: Mapped[str] = mapped_column(Text, default="")
    sample_output: Mapped[str] = mapped_column(Text, default="")

    time_limit_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)

    imported_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class ContestTest(Base):
    """The test cases for one contest problem.

    Split from the problem itself for the same reason `problem_tests` is split
    from `problems`: showing someone a statement should not drag tens of
    kilobytes of test data along with it.

    `cases` is a list of {"input": "...", "output": "..."} -- raw stdin text
    and the exact stdout expected back.
    """

    __tablename__ = "contest_tests"

    slug: Mapped[str] = mapped_column(String(255), primary_key=True)
    cases: Mapped[list] = mapped_column(JSON, nullable=False)
    case_count: Mapped[int] = mapped_column(Integer, nullable=False)
    source: Mapped[str] = mapped_column(String(50), nullable=False)

    imported_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
