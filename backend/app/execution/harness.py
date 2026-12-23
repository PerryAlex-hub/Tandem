"""Wrapping submitted code in a runnable script.

The submitted code defines `class Solution` and nothing else, so we append a
driver that instantiates it and calls the method once per test case.

Each case is wrapped in its own try/except and prints exactly one line of JSON.
That isolation matters: without it, an exception on the second of five cases
would abort the script and the first case's correct answer would be thrown away
along with the rest. This way a crash is attributed to the case that caused it
and the others still report.

Every line is one of:
    {"ok": <returned value>}
    {"err": "<exception type>: <message>"}
"""

RESULT_PREFIX = "__TANDEM__"

# LeetCode's Python starter code is annotated -- `def twoSum(self, nums:
# List[int], target: int) -> List[int]` -- and its own judge has those names
# already in scope. Ours did not, so submitting the starter code unchanged
# raised NameError on line 1 and reported "your code produced no output" for
# every case. One line, so a traceback's line numbers shift by one and no
# more.
_PRELUDE = (
    "from typing import Any, Deque, Dict, List, Optional, Set, Tuple; "
    "import bisect, collections, functools, heapq, itertools, math, random, re, string"
)

_DRIVER_TEMPLATE = '''

import json as _tandem_json
import traceback as _tandem_traceback

_tandem_solution = Solution()


def _tandem_run(_tandem_case_args):
    try:
        _tandem_value = _tandem_solution.{method_name}(*_tandem_case_args)
    except Exception as _tandem_exc:
        _tandem_payload = {{"err": f"{{type(_tandem_exc).__name__}}: {{_tandem_exc}}"}}
    else:
        try:
            _tandem_json.dumps(_tandem_value)
        except (TypeError, ValueError):
            _tandem_payload = {{"err": f"Returned a value that cannot be compared: {{_tandem_value!r}}"}}
        else:
            _tandem_payload = {{"ok": _tandem_value}}

    print("{prefix}" + _tandem_json.dumps(_tandem_payload))


_tandem_cases = {cases!r}

for _tandem_case in _tandem_cases:
    _tandem_run(_tandem_case)
'''


def build_harness(submitted_code: str, method_name: str, test_cases: list[list]) -> str:
    """Produce a self-contained script that runs submitted_code on every case."""
    driver = _DRIVER_TEMPLATE.format(
        method_name=method_name,
        cases=[list(case) for case in test_cases],
        prefix=RESULT_PREFIX,
    )
    return _PRELUDE + "\n" + submitted_code.rstrip() + "\n" + driver
