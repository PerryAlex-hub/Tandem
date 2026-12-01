import re


class SignatureError(Exception):
    """Raised when the starter code has no single gradable method."""


def _split_params(params: str) -> list[str]:
    """Split a parameter list on commas that are not inside brackets.

    A naive `params.split(",")` would break `nums: List[int], target: int` into
    three parts, because of the comma in a type like `Dict[str, int]`.
    """
    parts = []
    depth = 0
    current = ""
    for ch in params:
        if ch in "[({":
            depth += 1
        elif ch in "])}":
            depth -= 1
        if ch == "," and depth == 0:
            parts.append(current.strip())
            current = ""
        else:
            current += ch
    if current.strip():
        parts.append(current.strip())
    return parts


def parse_signature(starter_code: str) -> tuple[str, int]:
    """Find the method to call and how many arguments it takes.

    Returns (method_name, param_count). Raises SignatureError when the starter
    code is not the single-method shape the harness can drive, which is the
    case for design problems that expect a class to be implemented.
    """
    matches = re.findall(r"def\s+(\w+)\s*\(\s*self\s*(?:,\s*(.*?))?\)\s*(?:->.*?)?:", starter_code,
                         flags=re.DOTALL)

    # Drop dunder methods: a design problem starts with __init__ plus the real
    # methods, and __init__ is never the thing to grade.
    methods = [(name, params) for name, params in matches if not name.startswith("__")]

    if not methods:
        raise SignatureError("Could not find a method to call in the starter code")

    if len(methods) > 1:
        raise SignatureError(
            f"Starter code defines {len(methods)} methods; Tandem can only grade one"
        )

    method_name, params_str = methods[0]
    params = _split_params(params_str) if params_str and params_str.strip() else []
    return method_name, len(params)
