"""What shape of answer a problem accepts, read from its statement.

Grading compares a submission's return value to one stored expected value.
That is only fair when the problem has exactly one right answer in exactly one
arrangement, and a good number of problems say plainly that it does not:

  * "You may return the answer in any order" -- the answer is a collection, and
    any permutation of it is correct. Comparing position by position fails a
    correct solution that happened to build the list the other way round.
  * "If there are multiple answers, return any of them" -- there are several
    distinct correct answers and the stored one is whichever the generator's
    reference solution picked. No fixed expectation can judge this, so these
    are refused rather than failed.

Both readings come from the statement, not from the tags, because the tags do
not record it. Only the statement proper is read: an example's explanation
("Dishes can be prepared in any order") is prose about the working, not a
promise about the return value, and matching it would wrongly loosen grading.
"""

import html
import json
import re

_TAG = re.compile(r"<[^>]+>")

# Where the statement stops and the worked examples begin. Everything after
# this is illustration, and its wording describes the example rather than the
# contract.
_EXAMPLES = re.compile(r"\bExamples?\s*\d*\s*:", re.I)

# "return any of them", "return any permutation of nums1", "you may return any
# answer". Anchored on the verb so that an operation the solver may perform in
# any order is not mistaken for a statement about the answer.
#
# Three exclusions: "return any order" is the order-insensitive case below,
# "any valid path" and "any of the following" introduce a definition rather
# than licence to pick.
_AMBIGUOUS = re.compile(
    r"\b(?:return|output)\s+any\b(?!\s+(?:order|valid\s+path|of\s+the\s+following))",
    re.I,
)

# "in any order", and the handful of problems that say "with any order you
# want" instead.
_ANY_ORDER = re.compile(r"(?:in|with) any order", re.I)

# "in any order" only means the answer when the answer is what is being talked
# about, so one of these has to appear just before it.
_ANSWER_WORD = re.compile(
    r"\b(?:return(?:ed|s)?|answer|output|result|list|array|paths?|indices|"
    r"values?|elements?|integers?|strings?|substrings?|vertices|edges|ids?)\b",
    re.I,
)

# ...and none of these, each of which makes "in any order" a licence to do
# something rather than a promise about what comes back.
_OPERATION_WORD = re.compile(
    r"\b(?:rearrang\w*|concatenat\w*|select\w*|buy\w*|plant\w*|appl(?:y|ied|ying)|"
    r"operations?|moves?|moved|swap\w*|pick\w*|choose|chosen|visit\w*|remov\w*|"
    r"delet\w*|insert\w*|plac\w*|perform\w*|sort\w*|arrang\w*|prepar\w*|plays?|played)\b",
    re.I,
)

# "in any order that satisfies this condition" licenses only some orders, not
# all of them, so the answer is still order-sensitive. Comparing such a problem
# loosely would pass a wrong answer, which is worse than failing a right one.
_QUALIFIED_ORDER = re.compile(r"(?:in|with) any order\s+(?:that|which|so|such)\b", re.I)

# Where the sentence holding "in any order" begins. The words before the
# phrase decide what it is talking about, so they have to be its own words:
# Accounts Merge says "the emails are in sorted order. The accounts themselves
# can be returned in any order", and reading back past the full stop finds
# "sorted" and concludes, wrongly, that the phrase is about an operation.
_SENTENCE_START = re.compile(r"[.!?]")

# How far back from "in any order" to look for the words above. One clause.
_WINDOW = 70


def statement(description_html: str | None) -> str:
    """The problem's prose, as plain text, up to the first worked example."""
    text = html.unescape(_TAG.sub(" ", description_html or ""))
    text = re.sub(r"\s+", " ", text)
    cut = _EXAMPLES.search(text)
    return text[: cut.start()] if cut else text


def answer_is_ambiguous(description_html: str | None) -> bool:
    """Does the statement say several different answers are all correct?"""
    return bool(_AMBIGUOUS.search(statement(description_html)))


def answer_order_insensitive(description_html: str | None) -> bool:
    """May the answer come back in any order?"""
    text = statement(description_html)
    for match in _ANY_ORDER.finditer(text):
        if _QUALIFIED_ORDER.match(text, match.start()):
            continue
        start = max(0, match.start() - _WINDOW)
        sentence = max(
            (m.end() for m in _SENTENCE_START.finditer(text, start, match.start())),
            default=start,
        )
        window = text[sentence:match.start()]
        if _ANSWER_WORD.search(window) and not _OPERATION_WORD.search(window):
            return True
    return False


def canonical(value):
    """Put a value in a fixed arrangement, so two orderings compare equal.

    Sorts every list, at every depth, by the JSON text of its canonicalised
    elements. The key is a string rather than the value itself because a list
    can hold mixed types, which Python refuses to order; JSON text orders
    anything and orders it the same way every run.
    """
    if isinstance(value, list):
        items = [canonical(item) for item in value]
        return sorted(items, key=lambda item: json.dumps(item, sort_keys=True, default=str))
    return value
