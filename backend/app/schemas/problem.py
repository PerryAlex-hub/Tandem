from pydantic import BaseModel, ConfigDict

from app.schemas.submission import GradingSupport


class ProblemOut(BaseModel):
    frontend_id: int
    title_slug: str
    title: str
    difficulty: str
    description_html: str
    example_testcases: str
    topic_tags: list
    code_snippets: list

    # Tells the frontend whether Submit can grade this problem, so it can offer
    # Run instead rather than letting someone submit and get a false failure.
    grading: GradingSupport | None = None

    model_config = ConfigDict(from_attributes=True)
