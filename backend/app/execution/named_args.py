"""Turning `n = 7, queries = [[0,5]]` into a positional argument list.

LeetCode writes a test case the way you would read it aloud -- named values,
comma separated -- and the imported test sets keep that form. The harness calls
a method positionally, so the two have to be reconciled, and the only thing
that knows the right order is the starter code's signature.

Splitting on commas is not enough: `queries = [[0,5],[1,6]]` is full of commas
that belong to the value. So the split is done on the *names* instead, by
finding each `identifier =` that sits at bracket depth zero and slicing between
them. A comma inside brackets is then simply never a boundary.
"""

import re

from app.execution.testcases import TestCaseError, parse_value

# An assignment that starts a new argument: a name, then `=`, but not `==`.
_ASSIGNMENT = re.compile(r"(?<![=!<>])\b([A-Za-z_]\w*)\s*=(?!=)")


def split_named_args(text: str) -> dict[str, object]:
    """Parse one case's input string into {name: value}."""
    source = (text or "").strip()
    if not source:
        raise TestCaseError("Empty input")

    # Record where each top-level assignment begins.
    boundaries: list[tuple[int, int, str]] = []
    depth = 0
    in_string: str | None = None
    i = 0
    while i < len(source):
        ch = source[i]

        if in_string:
            # A quote closes the string unless it was escaped.
            if ch == "\\":
                i += 2
                continue
            if ch == in_string:
                in_string = None
        elif ch in "\"'":
            in_string = ch
        elif ch in "[({":
            depth += 1
        elif ch in "])}":
            depth -= 1
        elif depth == 0:
            match = _ASSIGNMENT.match(source, i)
            if match:
                boundaries.append((match.start(), match.end(), match.group(1)))
                i = match.end()
                continue
        i += 1

    if not boundaries:
        raise TestCaseError(f"No named arguments found in {source[:60]!r}")

    parsed: dict[str, object] = {}
    for index, (start, value_from, name) in enumerate(boundaries):
        end = boundaries[index + 1][0] if index + 1 < len(boundaries) else len(source)
        raw = source[value_from:end].strip().rstrip(",").strip()
        if not raw:
            raise TestCaseError(f"Argument {name!r} has no value")
        parsed[name] = parse_value(raw)

    return parsed


def to_positional(text: str, param_names: list[str]) -> list:
    """Parse a case's input and order it to match the method's parameters."""
    named = split_named_args(text)

    if len(named) != len(param_names):
        raise TestCaseError(
            f"Case supplies {len(named)} argument(s) ({', '.join(named)}) "
            f"but the method takes {len(param_names)} ({', '.join(param_names)})"
        )

    missing = [name for name in param_names if name not in named]
    if missing:
        # The names disagree, which usually means the imported set was written
        # against a different revision of the problem. Falling back to source
        # order would silently pass arguments in the wrong slots, so refuse.
        raise TestCaseError(
            f"Case names {', '.join(sorted(named))} do not match "
            f"the method's {', '.join(param_names)}"
        )

    return [named[name] for name in param_names]
