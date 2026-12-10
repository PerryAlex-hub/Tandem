"""Auto-grading a submission against a problem's worked examples.

An honest note on what this can and cannot do.

LeetCode does not publish machine-readable test cases. What we have is
`exampleTestcases` (the inputs, one value per line) and the expected outputs,
which only exist as text inside the description HTML. So grading means parsing
prose, and prose parsing has a long tail of failures:

  * design problems, where the answer is a sequence of method calls
  * tree and linked-list inputs, which LeetCode serialises in its own format
  * in-place problems, where the answer is the mutated argument, not the return
  * answers that are valid in any order

Rather than report those as wrong answers, this module works out up front
whether a problem is gradable and says so. When it is not, the frontend should
steer the user to Run, which takes their own input and never guesses.
"""

import json
import logging
import re

from app.execution.harness import RESULT_PREFIX, build_harness
from app.execution.signature import SignatureError, parse_signature
from app.execution.testcases import TestCaseError, parse_example_outputs, parse_example_testcases
from app.models.problem import Problem
from app.services.piston_service import ExecutionError, execute_code

logger = logging.getLogger(__name__)

# Topic tags whose problems the harness cannot express.
UNGRADABLE_TAGS = {"Design", "Linked List", "Tree", "Binary Tree", "Binary Search Tree"}

# The only language the grading harness knows how to generate.
GRADING_LANGUAGE = "python"
GRADING_SNIPPET_SLUG = "python3"

# Answers within this margin count as equal, matching LeetCode's own tolerance
# on float problems. Without it a correct solution fails on a last decimal.
FLOAT_TOLERANCE = 1e-5

# The harness instantiates Solution(), so the starter code has to declare it.
_SOLUTION_CLASS = re.compile(r"^\s*class\s+Solution\b", re.MULTILINE)


def _python_snippet(problem: Problem) -> dict | None:
    for snippet in problem.code_snippets or []:
        if snippet.get("langSlug") == GRADING_SNIPPET_SLUG:
            return snippet
    return None


def _tag_names(problem: Problem) -> set[str]:
    return {tag.get("name") for tag in (problem.topic_tags or []) if isinstance(tag, dict)}


def starter_code(problem: Problem, language: str = GRADING_SNIPPET_SLUG) -> str:
    """The starter code for a language, for pre-filling the editor."""
    for snippet in problem.code_snippets or []:
        if snippet.get("langSlug") == language:
            return snippet.get("code") or ""
    return ""


def describe_grading(problem: Problem) -> dict:
    """Can this problem be auto-graded? Checked before running anything."""
    snippet = _python_snippet(problem)
    if snippet is None:
        return {"supported": False, "reason": "This problem has no Python starter code."}

    code = snippet.get("code") or ""

    # The harness calls Solution(). A design problem names its class after the
    # thing being built (LRUCache, MinStack, Trie), and is driven by a sequence
    # of method calls we have no way to reconstruct. Checking the class name is
    # a far more reliable signal than counting methods.
    if not _SOLUTION_CLASS.search(code):
        return {
            "supported": False,
            "reason": "This problem asks you to implement a class rather than a single "
                      "method, which Tandem cannot grade automatically.",
        }

    try:
        _, param_count = parse_signature(code)
    except SignatureError:
        return {
            "supported": False,
            "reason": "This problem asks you to implement a class rather than a single "
                      "method, which Tandem cannot grade automatically.",
        }

    blocking_tags = _tag_names(problem) & UNGRADABLE_TAGS
    if blocking_tags:
        return {
            "supported": False,
            "reason": f"Inputs for {', '.join(sorted(blocking_tags))} problems use a "
                      f"serialised format Tandem cannot rebuild yet.",
        }

    try:
        test_cases = parse_example_testcases(problem.example_testcases, param_count)
    except TestCaseError as exc:
        return {"supported": False, "reason": f"Tandem could not read the example inputs: {exc}"}

    if not test_cases:
        return {"supported": False, "reason": "This problem publishes no example inputs."}

    expected = parse_example_outputs(problem.description_html)
    if len(expected) < len(test_cases):
        return {
            "supported": False,
            "reason": "Tandem could only read "
                      f"{len(expected)} expected output(s) for {len(test_cases)} example input(s).",
        }

    return {"supported": True, "reason": None}


async def run_submission(problem: Problem, submitted_code: str) -> dict:
    support = describe_grading(problem)
    if not support["supported"]:
        return {
            "status": "unsupported",
            "passed": False,
            "results": [],
            "detail": support["reason"],
        }

    snippet = _python_snippet(problem)
    method_name, param_count = parse_signature(snippet["code"])
    test_cases = parse_example_testcases(problem.example_testcases, param_count)
    expected_outputs = parse_example_outputs(problem.description_html)

    harness_source = build_harness(submitted_code, method_name, test_cases)

    try:
        run_result = await execute_code(harness_source, language=GRADING_LANGUAGE)
    except ExecutionError as exc:
        return {"status": "failed", "passed": False, "results": [], "detail": str(exc)}

    raw_stdout = run_result.get("stdout") or ""
    stderr = run_result.get("stderr") or ""
    exit_code = run_result.get("code")

    outcomes, user_output = _split_output(raw_stdout)

    # Nothing came back at all: a syntax error, an import failure, or the
    # program was killed before any case ran.
    if not outcomes:
        detail = stderr.strip() or run_result.get("message")
        if not detail:
            detail = (
                "Your code was killed before producing any output, most likely a timeout."
                if run_result.get("signal")
                else "Your code produced no output."
            )
        return {
            "status": "failed",
            "passed": False,
            "results": [
                {"input": case, "expected": _expected_at(expected_outputs, i),
                 "actual": None, "passed": False, "error": None}
                for i, case in enumerate(test_cases)
            ],
            "stdout": user_output,
            "stderr": stderr,
            "detail": detail,
        }

    results = []
    for i, test_case in enumerate(test_cases):
        expected = _expected_at(expected_outputs, i)

        if i >= len(outcomes):
            # The run stopped part-way through, so later cases never ran.
            results.append({
                "input": test_case, "expected": expected, "actual": None, "passed": False,
                "error": "This case did not run, because the program stopped early.",
            })
            continue

        outcome = outcomes[i]
        if "err" in outcome:
            results.append({
                "input": test_case, "expected": expected, "actual": None,
                "passed": False, "error": outcome["err"],
            })
            continue

        actual = outcome.get("ok")
        results.append({
            "input": test_case, "expected": expected, "actual": actual,
            "passed": _matches(actual, expected), "error": None,
        })

    return {
        "status": "graded",
        "passed": all(r["passed"] for r in results),
        "results": results,
        "stdout": user_output,
        "stderr": stderr,
        "detail": None if exit_code == 0 else (stderr.strip() or None),
    }


def _split_output(stdout: str) -> tuple[list[dict], str]:
    """Separate the harness's result lines from the user's own prints.

    Marking result lines with a prefix means a stray `print()` left in the
    submitted code shows up as debug output instead of shifting every result by
    one line and failing a correct solution.
    """
    outcomes: list[dict] = []
    user_lines: list[str] = []

    for line in stdout.splitlines():
        if line.startswith(RESULT_PREFIX):
            try:
                outcomes.append(json.loads(line[len(RESULT_PREFIX):]))
            except json.JSONDecodeError:
                outcomes.append({"err": "Tandem could not read the result for this case"})
        else:
            user_lines.append(line)

    return outcomes, "\n".join(user_lines)


def _expected_at(expected_outputs: list, index: int):
    return expected_outputs[index] if index < len(expected_outputs) else None


def _matches(actual, expected) -> bool:
    """Compare a result to its expected value, allowing for float imprecision."""
    if isinstance(actual, bool) or isinstance(expected, bool):
        # Guard against Python treating True == 1, which would pass a boolean
        # answer against a numeric expectation.
        return actual == expected and isinstance(actual, bool) == isinstance(expected, bool)

    if isinstance(actual, (int, float)) and isinstance(expected, (int, float)):
        if isinstance(actual, float) or isinstance(expected, float):
            return abs(actual - expected) < FLOAT_TOLERANCE
        return actual == expected

    if isinstance(actual, list) and isinstance(expected, list):
        if len(actual) != len(expected):
            return False
        return all(_matches(a, e) for a, e in zip(actual, expected))

    return actual == expected
