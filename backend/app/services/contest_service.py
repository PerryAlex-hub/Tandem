"""Grading a competitive-programming submission.

The whole shape of this is different from grading a LeetCode problem, and the
difference is the point.

A LeetCode submission is a method. Grading it means generating a harness that
imports the method and calls it once per case, and that harness can only be
written in Python -- which is why auto-grading has always been Python-only.

A contest submission is a program. Grading it means running it with a case's
input on stdin and comparing what it printed. There is no harness to generate,
so it works identically in every language the runner supports.

The cost of that is one process per case, where the LeetCode path runs every
case in a single process. Sixty cases one after another would take minutes, so
they go out in a bounded pool: fast enough to wait for, and gentle enough not
to look like an attack on a free execution API.
"""

import asyncio
import logging

from app.models.contest_problem import ContestProblem
from app.services.runners import ExecutionError, execute_code

logger = logging.getLogger(__name__)

# Run checks a handful; Submit checks everything there is.
#
# Submit used to stop at 25 of the 60 cases stored, to keep the wait down.
# Measured against the real runner, the whole set costs about 43 seconds
# against 21 for a quarter of it -- the runner starts a process per case and
# that is the floor, whatever the concurrency. Submit is the deliberate
# action, and a verdict that skipped more than half the evidence is not worth
# the twenty seconds it saved.
RUN_SAMPLE_SIZE = 3

# How many cases are in flight at once. Raising this past eight measured no
# faster: the hosted runner, not the client, is the bottleneck.
CONCURRENCY = 8


def normalise(text: str) -> str:
    """Compare output the way a judge does.

    Trailing spaces and a missing or extra final newline are not wrong
    answers, and failing someone for one would be indefensible. Everything
    else -- order, spacing inside a line, capitalisation -- still counts.
    """
    lines = (text or "").replace("\r\n", "\n").replace("\r", "\n").split("\n")
    while lines and not lines[-1].strip():
        lines.pop()
    return "\n".join(line.rstrip() for line in lines)


def describe_grading(problem: ContestProblem, case_count: int) -> dict:
    """Can this problem be graded? Contest problems almost always can."""
    if not case_count:
        return {"supported": False, "reason": "No test cases were imported for this problem."}
    return {"supported": True, "reason": None}


async def _run_one(code: str, language: str, case: dict, gate: asyncio.Semaphore) -> dict:
    """One case: run the program on its input, compare what it printed."""
    expected = case.get("output") or ""
    stdin = case.get("input") or ""

    async with gate:
        try:
            result = await execute_code(code, language=language, stdin=stdin)
        except ExecutionError as exc:
            return {"input": stdin, "expected": expected, "actual": None,
                    "passed": False, "error": str(exc)}

    stdout = result.get("stdout") or ""
    stderr = (result.get("stderr") or "").strip()

    if result.get("signal"):
        return {"input": stdin, "expected": expected, "actual": None, "passed": False,
                "error": "Your program was stopped before it finished, most likely a timeout."}

    if result.get("code") not in (0, None):
        # The last line of a traceback is the useful one.
        detail = stderr.splitlines()[-1] if stderr else "Your program exited with an error."
        return {"input": stdin, "expected": expected, "actual": stdout or None,
                "passed": False, "error": detail[:300]}

    return {"input": stdin, "expected": expected, "actual": stdout,
            "passed": normalise(stdout) == normalise(expected), "error": None}


async def run_contest_submission(
    problem: ContestProblem,
    submitted_code: str,
    language: str,
    cases: list[dict],
    limit: int | None = None,
) -> dict:
    """Grade a submission, returning the same shape the LeetCode path does.

    The frontend cannot tell which path ran, which is deliberate: one console
    pane, one set of states, whichever kind of problem the room is on.
    """
    support = describe_grading(problem, len(cases))
    if not support["supported"]:
        return {"status": "unsupported", "passed": False, "results": [],
                "detail": support["reason"]}

    if not (submitted_code or "").strip():
        return {"status": "failed", "passed": False, "results": [],
                "detail": "There is no code to run yet."}

    available = len(cases)
    # Truncated from the front, so a Run checks the same cases a Submit will
    # check first. A Run that passes and a Submit that fails then differ in how
    # far they got, never in what they ran.
    selected = cases if limit is None else cases[:limit]

    gate = asyncio.Semaphore(CONCURRENCY)
    try:
        results = await asyncio.gather(
            *(_run_one(submitted_code, language, case, gate) for case in selected)
        )
    except Exception:
        logger.exception("Contest grading failed for %s", problem.slug)
        return {"status": "failed", "passed": False, "results": [],
                "detail": "Grading could not be completed. Try again in a moment."}

    results = list(results)

    # Every case failing for the same reason is a broken program, not twenty
    # wrong answers, and saying so once is more use than saying it per case.
    errors = [r["error"] for r in results if r["error"]]
    broken = len(errors) == len(results) and bool(errors)

    return {
        "status": "failed" if broken else "graded",
        "passed": all(r["passed"] for r in results),
        "results": results,
        "stdout": "",
        "stderr": "",
        "detail": errors[0] if broken else None,
        "cases_run": len(results),
        "cases_available": available,
    }
