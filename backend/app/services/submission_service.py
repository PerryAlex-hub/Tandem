"""Auto-grading a submission against a problem's worked examples.

An honest note on what this can and cannot do.

LeetCode does not publish machine-readable test cases. What we have is
`exampleTestcases` (the inputs, one value per line) and the expected outputs,
which only exist as text inside the description HTML. So grading means parsing
prose, and prose parsing has a long tail of failures:

  * design problems, where the answer is a sequence of method calls
  * tree and linked-list inputs, which LeetCode serialises in its own format
  * in-place problems, where the answer is the mutated argument, not the return
  * problems with several correct answers, where the stored expectation is only
    one of them

Answers that are valid in any order are read out of the statement and compared
as collections, so those grade normally; see app/services/answer_shape.py.

Rather than report those as wrong answers, this module works out up front
whether a problem is gradable and says so. When it is not, the frontend should
steer the user to Run, which takes their own input and never guesses.
"""

import json
import logging
import re

from app.execution.drivers import DRIVER_LANGUAGES, build_program
from app.execution.harness import RESULT_PREFIX, build_harness
from app.execution.langsig import SignatureError as LangSignatureError
from app.execution.langsig import method_name_for, parse_java_signature
from app.execution.signature import SignatureError, parse_signature
from app.execution.sigtypes import TypeError_, encode_cases
from app.execution.testcases import TestCaseError, parse_example_outputs, parse_example_testcases
from app.models.problem import Problem
from app.services.answer_shape import (
    answer_is_ambiguous,
    answer_order_insensitive,
    canonical,
)
from app.services.runners import ExecutionError, execute_code

logger = logging.getLogger(__name__)

# Topic tags whose problems the harness cannot express.
UNGRADABLE_TAGS = {"Design", "Linked List", "Tree", "Binary Tree", "Binary Search Tree"}

# Python is graded by the older harness, which embeds the cases in the source
# and needs no type information at all. Every other language is graded by a
# generated driver -- see app/execution/drivers.py -- which does.
GRADING_LANGUAGE = "python"
GRADING_SNIPPET_SLUG = "python3"

#: Every language Submit can grade an interview problem in.
GRADABLE_LANGUAGES: frozenset[str] = frozenset({GRADING_LANGUAGE}) | DRIVER_LANGUAGES

# The snippet each language's starter code is filed under, which is not always
# the name Tandem uses for the language.
_SNIPPET_SLUGS = {
    "python": "python3",
    "javascript": "javascript",
    "typescript": "typescript",
    "java": "java",
    "c++": "cpp",
    "csharp": "csharp",
    "go": "golang",
    "ruby": "ruby",
    "php": "php",
}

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


_VOID_METHOD = re.compile(r"public\s+void\s+\w+\s*\(")


def _returns_void(problem: Problem) -> bool:
    """Does the problem want the input mutated rather than an answer returned?"""
    return bool(_VOID_METHOD.search(_snippet(problem, "java")))


def _snippet(problem: Problem, language: str) -> str:
    """One language's starter code, or "" when the problem ships none."""
    slug = _SNIPPET_SLUGS.get(language)
    for snippet in problem.code_snippets or []:
        if snippet.get("langSlug") == slug:
            return snippet.get("code") or ""
    return ""


def grading_plan(problem: Problem, language: str):
    """What a driver needs to grade this problem in this language.

    Returns (method_name, signature). Raises LangSignatureError or TypeError_
    when the problem cannot be driven in anything but Python -- a tree input,
    say, whose Java type has no canonical form.
    """
    signature = parse_java_signature(_snippet(problem, "java"))
    method = method_name_for(language, _snippet(problem, language))
    return method, signature


def describe_grading(problem: Problem, imported_cases: int = 0, language: str = GRADING_LANGUAGE) -> dict:
    """Can this problem be auto-graded? Checked before running anything.

    `imported_cases` is how many cases app/scripts/import_test_cases.py has
    stored for this problem. When there are any, the checks below that exist
    only to protect the scraping of worked examples are skipped: an imported
    case carries its own expected value, so there is no prose to misread and
    no mismatch between input and output counts to guard against. That alone
    makes a good number of problems gradable that were not before.

    The structural checks still apply either way. They are about the shape of
    the problem, not the source of its cases: a design problem cannot be driven
    by one method call, and a tree or linked-list input is a serialised format
    the harness still cannot rebuild, whoever supplies it.
    """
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

    # An in-place problem returns nothing: the answer is the mutated argument.
    # The imported cases record that return as null, so every submission
    # "matches" and a wrong answer passes as readily as a right one. A false
    # pass is worse than no grading, so these are refused outright.
    if _returns_void(problem):
        return {
            "supported": False,
            "reason": "This problem asks you to modify the input in place rather than return "
                      "an answer, which Tandem cannot check.",
        }

    # Several different answers are all correct and the stored expectation is
    # whichever one the generator's reference solution happened to produce.
    # Grading would fail a correct solution for picking a different valid
    # answer, which is a worse lie than saying nothing, so these are refused.
    if answer_is_ambiguous(problem.description_html):
        return {
            "supported": False,
            "reason": "This problem accepts more than one correct answer, so Tandem cannot "
                      "check it against a single expected result. Use Run to try your own "
                      "inputs.",
        }

    blocking_tags = _tag_names(problem) & UNGRADABLE_TAGS
    if blocking_tags:
        return {
            "supported": False,
            "reason": f"Inputs for {', '.join(sorted(blocking_tags))} problems use a "
                      f"serialised format Tandem cannot rebuild yet.",
        }

    if language not in GRADABLE_LANGUAGES:
        return {
            "supported": False,
            "reason": f"Submit cannot grade {language} yet. Run it against your own input, "
                      "or switch the room to a language Tandem grades.",
        }

    if language != GRADING_LANGUAGE:
        # Everything but Python is driven from the signature, so the signature
        # has to be one the drivers can express.
        if not _snippet(problem, language).strip():
            return {
                "supported": False,
                "reason": f"This problem ships no {language} starter code.",
            }
        try:
            grading_plan(problem, language)
        except LangSignatureError as exc:
            return {"supported": False, "reason": str(exc)}
        except TypeError_:
            return {
                "supported": False,
                "reason": "This problem's inputs use a type Tandem can only build in Python. "
                          "Switch the room to Python to submit it.",
            }

    if imported_cases:
        return {"supported": True, "reason": None}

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


def gradable_languages(problem: Problem, imported_cases: int = 0) -> list[str]:
    """Every language Submit can grade this particular problem in.

    Language-independent, so it can be computed once and cached with the
    problem. The editor uses it to say which languages will grade before the
    user switches, rather than after they press Submit.
    """
    return sorted(
        language
        for language in GRADABLE_LANGUAGES
        if describe_grading(problem, imported_cases, language)["supported"]
    )


# How many cases Run checks. Run is the quick "am I on the right track"
# button, so it uses the first few and returns in a second or two; Submit is
# the real verdict and runs everything.
RUN_SAMPLE_SIZE = 3


async def run_submission(
    problem: Problem,
    submitted_code: str,
    imported_cases: list[dict] | None = None,
    limit: int | None = None,
    language: str = GRADING_LANGUAGE,
) -> dict:
    """Grade a submission, against the imported case set when one exists.

    Falls back to the problem's worked examples otherwise, which is two or
    three inputs and a much weaker check -- an off-by-one the examples happen
    not to exercise passes. Both paths produce the same result shape, so the
    caller and the frontend cannot tell which ran.
    """
    support = describe_grading(
        problem, imported_cases=len(imported_cases or []), language=language
    )
    if not support["supported"]:
        return {
            "status": "unsupported",
            "passed": False,
            "results": [],
            "detail": support["reason"],
        }

    snippet = _python_snippet(problem)
    method_name, param_count = parse_signature(snippet["code"])
    # `method_name` drives only the Python harness; the other languages get
    # their own name from their own snippet, below.

    if imported_cases:
        # Already positional and in signature order: the importer did that
        # once, so grading does no parsing and cannot fail at it.
        test_cases = [case["args"] for case in imported_cases]
        expected_outputs = [case["expected"] for case in imported_cases]
    else:
        test_cases = parse_example_testcases(problem.example_testcases, param_count)
        expected_outputs = parse_example_outputs(problem.description_html)

    if limit is not None:
        # Truncated after selection rather than before, so Run checks the same
        # cases Submit will, in the same order. A Run that passed and a Submit
        # that failed then differ in how far they got, not in what they ran.
        test_cases = test_cases[:limit]
        expected_outputs = expected_outputs[:limit]

    total_available = len(imported_cases) if imported_cases else None

    # Problems whose statement says the answer may come back in any order are
    # compared as collections rather than position by position, so building the
    # right answer the other way round still passes.
    order_free = answer_order_insensitive(problem.description_html)

    # Python embeds the cases in the source; every other language reads them
    # from stdin, because only Python can be handed a value without being told
    # its type first.
    stdin = ""
    if language == GRADING_LANGUAGE:
        program = build_harness(submitted_code, method_name, test_cases)
    else:
        method, signature = grading_plan(problem, language)
        try:
            stdin = encode_cases(test_cases, signature.params)
        except TypeError_ as exc:
            return {
                "status": "unsupported",
                "passed": False,
                "results": [],
                "detail": f"Tandem could not hand this problem's inputs to {language}: {exc}. "
                          "Switch the room to Python to submit it.",
            }
        program = build_program(language, submitted_code, method, signature)

    try:
        run_result = await execute_code(program, language=language, stdin=stdin)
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
            "passed": _matches(actual, expected, order_free=order_free), "error": None,
        })

    return {
        "status": "graded",
        "passed": all(r["passed"] for r in results),
        "results": results,
        "stdout": user_output,
        "stderr": stderr,
        "detail": None if exit_code == 0 else (stderr.strip() or None),
        "cases_run": len(results),
        "cases_available": total_available if total_available is not None else len(results),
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


def _matches(actual, expected, order_free: bool = False) -> bool:
    """Compare a result to its expected value, allowing for float imprecision.

    With `order_free`, both sides are put in a fixed arrangement first, so a
    correct answer assembled in a different order still matches. The rest of
    the comparison is unchanged: lengths must still agree, and numbers are
    still compared with a tolerance.
    """
    if order_free:
        actual, expected = canonical(actual), canonical(expected)
        # Sorted once at every depth; comparing the elements below must not
        # sort them again, which would be wasted work on the same values.
        order_free = False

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
        return all(_matches(a, e, order_free=order_free) for a, e in zip(actual, expected))

    return actual == expected
