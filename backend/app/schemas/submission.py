from typing import Any, Literal

from pydantic import BaseModel, Field


class SubmitRequest(BaseModel):
    code: str = Field(min_length=1, max_length=100_000)


class RunRequest(BaseModel):
    """Run arbitrary code with your own input and see the raw output.

    This is the dependable half of execution. Auto-grading has to guess a
    problem's test cases out of its description, which does not always work;
    running your own code against your own input always does.
    """

    code: str = Field(min_length=1, max_length=100_000)
    language: str = "python"
    stdin: str = Field(default="", max_length=100_000)


class RunResult(BaseModel):
    language: str
    stdout: str
    stderr: str
    exit_code: int | None
    signal: str | None = None
    timed_out: bool = False


class TestCaseResult(BaseModel):
    # Not `list`: the two kinds of problem mean different things by "input".
    # A LeetCode case's input is the argument list a method was called with;
    # a contest case's is the text that went in on stdin. Both are shown to
    # the person the same way, as the thing their code was given.
    input: Any
    expected: Any | None
    actual: Any | None
    passed: bool
    error: str | None = None


class GradingSupport(BaseModel):
    """Whether this problem can be auto-graded, and why not when it cannot."""

    supported: bool
    reason: str | None = None


class SubmissionResult(BaseModel):
    # graded      - the code ran and every example was compared
    # failed      - the code ran but errored or produced unusable output
    # unsupported - this problem cannot be auto-graded; use Run instead
    status: Literal["graded", "failed", "unsupported"]
    passed: bool
    results: list[TestCaseResult] = []
    stdout: str | None = None
    stderr: str | None = None
    detail: str | None = None

    # Which button produced this. Both grade the same way against the same
    # cases in the same order; they differ only in how many are run, so the
    # UI needs telling which it is looking at.
    kind: Literal["run", "submit"] = "submit"

    # How many cases ran, and how many exist. Run shows "3 of 80", which is
    # the honest thing to say: passing it is encouraging, not a verdict.
    cases_run: int = 0
    cases_available: int = 0
