"""Reading the method to call out of a problem's starter code.

Two different questions live here.

*What are the types?* comes from the Java snippet, once, for every language --
see sigtypes. Java is the only snippet that names every type unambiguously, and
every problem in the catalogue has one.

*What is the method called?* has to come from each language's own snippet,
because the catalogue does not use one name everywhere. Ruby renames `twoSum`
to `two_sum`, Go drops the class and leaves a bare function, and JavaScript
assigns a function expression to a variable. Guessing would fail on exactly the
problems people reach for first.
"""

import re
from dataclasses import dataclass

from app.execution.sigtypes import CType, TypeError_, parse_java_type


class SignatureError(Exception):
    """The starter code is not the single-method shape grading can drive."""


# The Java method a problem wants implemented. Anchored on `public`, which the
# class declaration itself does not carry in these snippets.
_JAVA_METHOD = re.compile(
    r"public\s+([\w<>,\[\]\s.]+?)\s+(\w+)\s*\(([^)]*)\)\s*\{",
)


def split_top_level(text: str, separator: str = ",") -> list[str]:
    """Split on separators that are not inside brackets.

    `List<Map<String, Integer>> a, int b` has a comma that does not separate
    parameters, so depth has to be tracked.
    """
    parts: list[str] = []
    depth = 0
    current = ""
    for ch in text:
        if ch in "<([{":
            depth += 1
        elif ch in ">)]}":
            depth -= 1
        if ch == separator and depth == 0:
            parts.append(current.strip())
            current = ""
        else:
            current += ch
    if current.strip():
        parts.append(current.strip())
    return parts


@dataclass(frozen=True)
class Signature:
    """What the submitted method takes and returns.

    Both the canonical types and the Java text they came from are kept. C# is
    why: it mirrors Java's own choice between an array and a list, so
    `List<Integer>` over there means `IList<int>` here while `int[]` means
    `int[]`. The canonical type has already discarded that distinction, so the
    original text has to survive alongside it.
    """

    name: str
    params: list[CType]
    ret: CType
    java_params: list[str]
    java_ret: str


def parse_java_signature(java_code: str) -> Signature:
    """The method name, its parameter types and its return type.

    Raises SignatureError for a shape grading cannot drive (a design problem
    with several methods), and TypeError_ for a shape it can drive but cannot
    marshal (a tree or a linked list).
    """
    matches = _JAVA_METHOD.findall(java_code)
    if not matches:
        raise SignatureError("Could not find a method to call in the Java starter code")
    if len(matches) > 1:
        raise SignatureError(
            f"The Java starter code defines {len(matches)} methods; Tandem can only grade one"
        )

    return_text, name, params_text = matches[0]

    param_types: list[CType] = []
    param_texts: list[str] = []
    for param in split_top_level(params_text):
        if not param.strip():
            continue
        # "int[] nums" -> the type is everything but the last word.
        words = param.split()
        if len(words) < 2:
            raise SignatureError(f"Could not read the parameter {param!r}")
        text = " ".join(words[:-1])
        param_texts.append(" ".join(text.split()))
        param_types.append(parse_java_type(text))

    return Signature(
        name=name,
        params=param_types,
        ret=parse_java_type(return_text),
        java_params=param_texts,
        java_ret=" ".join(return_text.split()),
    )


# ── The method's name in each language ───────────────────────────────────────
#
# One pattern per language, each anchored on that language's own way of
# declaring the thing the user is asked to fill in.

_NAME_PATTERNS: dict[str, re.Pattern] = {
    # def twoSum(self, nums, target):
    "python": re.compile(r"def\s+(\w+)\s*\(\s*self\b"),
    # var twoSum = function(nums, target) {   /   twoSum(nums, target) {
    "javascript": re.compile(r"(?:var|let|const)\s+(\w+)\s*=\s*function"),
    # function twoSum(nums: number[], target: number): number[] {
    "typescript": re.compile(r"function\s+(\w+)\s*\("),
    "java": _JAVA_METHOD,
    # vector<int> twoSum(vector<int>& nums, int target) {
    "c++": re.compile(r"^\s{4}[\w<>,:\s*&\[\]]+?\s+(\w+)\s*\([^)]*\)\s*\{", re.MULTILINE),
    # public int[] TwoSum(int[] nums, int target) {    (note the capital)
    "csharp": re.compile(r"public\s+[\w<>,\[\]\s.]+?\s+(\w+)\s*\([^)]*\)\s*\{"),
    # func twoSum(nums []int, target int) []int {
    "go": re.compile(r"func\s+(\w+)\s*\("),
    # def two_sum(nums, target)
    "ruby": re.compile(r"def\s+(\w+)"),
    # function twoSum($nums, $target) {
    "php": re.compile(r"function\s+(\w+)\s*\("),
}


def method_name_for(language: str, snippet: str) -> str:
    """The name of the method to call, in one language's starter code."""
    pattern = _NAME_PATTERNS.get(language)
    if pattern is None:
        raise SignatureError(f"Tandem cannot grade {language}")

    found = pattern.findall(snippet)
    if not found:
        raise SignatureError(f"Could not find the method in the {language} starter code")

    # Java and C# capture (return type, name, params); the rest capture a name.
    names = [match[1] if isinstance(match, tuple) else match for match in found]

    # Python snippets for design problems list __init__ first; it is never the
    # method being graded.
    names = [n for n in names if not n.startswith("__")]
    if not names:
        raise SignatureError(f"Could not find the method in the {language} starter code")
    if len(set(names)) > 1:
        raise SignatureError(
            f"The {language} starter code defines {len(set(names))} methods; "
            "Tandem can only grade one"
        )
    return names[0]


__all__ = [
    "Signature",
    "SignatureError",
    "TypeError_",
    "method_name_for",
    "parse_java_signature",
    "split_top_level",
]
