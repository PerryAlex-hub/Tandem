"""The type vocabulary that grading has to speak, and how a case is handed over.

Grading a submission in nine languages needs one thing the Python-only harness
never did: knowing what the arguments *are*. Python reads a JSON list and calls
the method; Java needs to know that the first argument is an `int[]` before it
can build one.

Rather than parse nine syntaxes, the types are read once out of the **Java**
starter snippet -- Java spells every type out, and every problem in the
catalogue ships one -- and reduced to a small canonical vocabulary. A survey of
all 2,487 gradable problems found the whole catalogue uses only:

    base   in {int, long, double, bool, string, char}
    dims   in {0, 1, 2}

That is eighteen combinations, and `List<Integer>` collapses onto `int[]`
because the test data is JSON either way. Everything outside it -- `TreeNode`,
`ListNode`, `void` -- belongs to the problems grading already declines.

Arguments reach the program on **stdin**, in a line-based format rather than as
JSON. That split is deliberate: *writing* JSON is string concatenation in any
language, but *parsing* it is a parser, and neither Java nor C# nor C++ has one
in its standard library. A length-prefixed line format needs nothing but the
language's own line reader, so the driver for a typed language stays short
enough to read. Results come back as JSON, which every driver can write.
"""

from dataclasses import dataclass


class TypeError_(Exception):
    """A signature uses a type the drivers do not speak."""


@dataclass(frozen=True)
class CType:
    """A canonical type: a base, and how many levels of array wrap it."""

    base: str
    dims: int

    def __str__(self) -> str:
        return self.base + "[]" * self.dims


# Java's spelling of each base, as it appears in a starter snippet.
_BASES = {
    "int": "int",
    "Integer": "int",
    "long": "long",
    "Long": "long",
    "double": "double",
    "Double": "double",
    "float": "double",
    "boolean": "bool",
    "Boolean": "bool",
    "String": "string",
    "char": "char",
    "Character": "char",
}


def parse_java_type(text: str) -> CType:
    """Turn one Java type into a canonical one, or refuse it.

    `List<List<Integer>>` and `int[][]` arrive as the same canonical type,
    because by the time grading sees a value it is JSON and the distinction
    has already been lost.
    """
    text = text.strip()
    # `final TreeNode` and friends: the modifier is noise here.
    for modifier in ("final ", "static "):
        if text.startswith(modifier):
            text = text[len(modifier):].strip()

    dims = 0
    while text.endswith("[]"):
        dims += 1
        text = text[:-2].strip()

    while text.startswith("List<") and text.endswith(">"):
        dims += 1
        text = text[5:-1].strip()

    base = _BASES.get(text)
    if base is None:
        raise TypeError_(f"{text!r} is not a type Tandem can marshal")
    if dims > 2:
        raise TypeError_(f"{dims} levels of nesting is more than Tandem can marshal")

    return CType(base, dims)


# ── Handing a case to the program ────────────────────────────────────────────

def encode_value(value, ctype: CType, out: list[str]) -> None:
    """Append one value to the stdin block, in the line format above."""
    if ctype.dims == 0:
        out.append(_scalar_line(value, ctype.base))
        return

    if not isinstance(value, list):
        raise TypeError_(f"expected a list for {ctype}, got {type(value).__name__}")

    inner = CType(ctype.base, ctype.dims - 1)
    out.append(str(len(value)))
    for item in value:
        encode_value(item, inner, out)


def _scalar_line(value, base: str) -> str:
    if value is None:
        raise TypeError_("null arguments are not supported")

    if base == "bool":
        if not isinstance(value, bool):
            raise TypeError_(f"expected a boolean, got {value!r}")
        return "true" if value else "false"

    if base in ("int", "long"):
        if isinstance(value, bool) or not isinstance(value, int):
            raise TypeError_(f"expected an integer, got {value!r}")
        return str(value)

    if base == "double":
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise TypeError_(f"expected a number, got {value!r}")
        return repr(float(value))

    if base in ("string", "char"):
        if not isinstance(value, str):
            raise TypeError_(f"expected a string, got {value!r}")
        if base == "char" and len(value) != 1:
            raise TypeError_(f"expected a single character, got {value!r}")
        # The format is one value per line, so a newline inside a value would
        # be indistinguishable from the end of it. Such a case is rare enough
        # that refusing it here, and grading the problem in Python instead, is
        # better than a silently wrong verdict.
        if "\n" in value or "\r" in value:
            raise TypeError_("a value containing a newline cannot be sent this way")
        return value

    raise TypeError_(f"unknown base type {base!r}")


def encode_cases(cases: list[list], params: list[CType]) -> str:
    """The whole stdin payload: a case count, then every argument in order."""
    out: list[str] = [str(len(cases))]
    for case in cases:
        if len(case) != len(params):
            raise TypeError_(f"case has {len(case)} arguments, signature takes {len(params)}")
        for value, ctype in zip(case, params):
            encode_value(value, ctype, out)
    return "\n".join(out) + "\n"
