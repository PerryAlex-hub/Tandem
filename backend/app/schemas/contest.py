from pydantic import BaseModel, ConfigDict

from app.schemas.submission import GradingSupport


class ContestProblemOut(BaseModel):
    """A contest problem as the room sees it.

    Deliberately not shaped like ProblemOut. They are different things -- one
    is a method to fill in, the other a program to write -- and flattening them
    into one schema would mean a pile of fields that are null half the time and
    a frontend guessing which half it has.
    """

    slug: str
    title: str
    source: str
    rating: int | None
    tags: list
    statement: str
    sample_input: str
    sample_output: str
    time_limit_ms: int | None

    # The stub the editor is seeded with, for the room's current language.
    starter_code: str = ""
    case_count: int = 0

    grading: GradingSupport | None = None

    #: Every language Submit can grade this in -- all of them, for a contest
    #: problem: it is a whole program judged on what it prints, and printing
    #: is something every language the runner offers can do.
    gradable_languages: list[str] = []

    model_config = ConfigDict(from_attributes=True)


class ContestProblemSummary(BaseModel):
    """One row in the picker. No statement: the list would be megabytes."""

    slug: str
    title: str
    source: str
    rating: int | None
    tags: list

    model_config = ConfigDict(from_attributes=True)


class SetContestProblemRequest(BaseModel):
    slug: str
