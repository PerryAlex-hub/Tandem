"""Reading a problem's worked examples out of what LeetCode gives us.

Two separate jobs, with different sources.

Inputs come from `exampleTestcases`, a plain string with one value per line.
There is no separator between cases, so the only way to group them is to slice
the lines by how many parameters the method takes.

Expected outputs are not in a structured field at all. They only appear as text
inside the description HTML, next to an "Output:" label. Scraping them is
inherently approximate, which is why submission_service checks gradability
before trusting any of this.
"""

import ast
import re


class TestCaseError(Exception):
    """Raised when a problem's examples cannot be read."""


# "Output:" followed by the value, allowing for tags and entities in between.
_OUTPUT_PATTERN = re.compile(
    r"Output:\s*</strong>\s*(.*?)(?:</?(?:pre|p|br|div|strong)|\n|$)",
    re.IGNORECASE | re.DOTALL,
)
_OUTPUT_FALLBACK = re.compile(
    r"<strong>\s*Output:?\s*</strong>\s*([^\n<]+)", re.IGNORECASE
)

_HTML_ENTITIES = {
    "&quot;": '"', "&#34;": '"', "&apos;": "'", "&#39;": "'",
    "&amp;": "&", "&lt;": "<", "&gt;": ">", "&nbsp;": " ",
}


def _unescape(value: str) -> str:
    for entity, char in _HTML_ENTITIES.items():
        value = value.replace(entity, char)
    return value


def parse_value(value: str):
    """Public name for the lenient literal parser, used by the importer.

    Kept as an alias rather than a rename so the many private call sites in
    this module stay as they read today.
    """
    return _safe_literal_eval(value)


def _safe_literal_eval(value: str):
    """Parse a value written in either Python or JSON notation.

    LeetCode is inconsistent about this: inputs tend to be Python-ish, while
    outputs scraped from the description are often JSON, so `true` and `null`
    have to be translated before ast can read them.
    """
    text = _unescape(value.strip()).rstrip(".").strip()
    if not text:
        raise TestCaseError("Empty value")

    try:
        return ast.literal_eval(text)
    except (ValueError, SyntaxError):
        pass

    # Only swap JSON keywords when they stand alone, so a string like
    # "nullify" is left intact.
    normalised = re.sub(r"\btrue\b", "True", text)
    normalised = re.sub(r"\bfalse\b", "False", normalised)
    normalised = re.sub(r"\bnull\b", "None", normalised)

    try:
        return ast.literal_eval(normalised)
    except (ValueError, SyntaxError) as exc:
        raise TestCaseError(f"Could not read {value.strip()!r} as a value") from exc


def parse_example_testcases(raw: str, param_count: int) -> list[list]:
    """Group the flat list of example input values into one list per test case."""
    lines = [line for line in (raw or "").strip().split("\n") if line.strip()]
    if not lines:
        return []

    values = [_safe_literal_eval(line) for line in lines]

    if param_count == 0:
        return [[] for _ in values]

    if len(values) % param_count != 0:
        raise TestCaseError(
            f"{len(values)} example values do not divide evenly into "
            f"groups of {param_count}"
        )

    return [values[i:i + param_count] for i in range(0, len(values), param_count)]


def parse_example_outputs(content_html: str) -> list:
    """Scrape the expected outputs from the description HTML."""
    html = content_html or ""

    raw_matches = [m for m in _OUTPUT_PATTERN.findall(html) if m.strip()]
    if not raw_matches:
        raw_matches = [m for m in _OUTPUT_FALLBACK.findall(html) if m.strip()]

    outputs = []
    for raw in raw_matches:
        # Strip any stray tags the regex let through.
        cleaned = re.sub(r"<[^>]+>", "", raw).strip()
        if not cleaned:
            continue
        try:
            outputs.append(_safe_literal_eval(cleaned))
        except TestCaseError:
            # One unreadable output should not discard the rest; the
            # length check in submission_service catches the shortfall.
            continue

    return outputs
