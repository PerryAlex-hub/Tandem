"""What every code runner has in common.

Tandem can execute code through more than one service, and the rest of the app
should not care which. This module holds the parts that do not change with the
backend: the languages Tandem offers, the names people call them by, and the
two exceptions a runner is allowed to raise.

A runner returns a plain dict with the keys `stdout`, `stderr`, `code` and
`signal`. That shape is Piston's `run` block, kept as-is because the callers
were written against it; a backend whose own response looks different adapts to
this rather than the other way round. In particular `signal` is "SIGKILL" when
a program was killed for running too long, which is how api/routes/rooms.py
decides that a run timed out.
"""


class ExecutionError(Exception):
    """Code could not be run at all, as opposed to running and failing.

    A failed *program* is a normal result with a non-zero exit code. This is
    for the runner being unreachable, misconfigured or broken.
    """


class UnsupportedLanguage(ExecutionError):
    """The runner has no way to execute the requested language."""


# The languages Tandem offers, mapped to the filename a runner should use.
# Some runtimes care: Java insists the public class and the file agree, which
# is why the Java starter code must declare `public class Main`.
SUPPORTED_LANGUAGES: dict[str, str] = {
    "python": "main.py",
    "javascript": "main.js",
    "typescript": "main.ts",
    "java": "Main.java",
    "c": "main.c",
    "c++": "main.cpp",
    "csharp": "main.cs",
    "go": "main.go",
    "rust": "main.rs",
    "ruby": "main.rb",
    "kotlin": "Main.kt",
    "php": "main.php",
    "swift": "main.swift",
}

# What the frontend, LeetCode or a person might call a language, mapped to the
# canonical name above.
LANGUAGE_ALIASES: dict[str, str] = {
    "py": "python",
    "python3": "python",
    "node": "javascript",
    "js": "javascript",
    "ts": "typescript",
    "cpp": "c++",
    "cs": "csharp",
    "c#": "csharp",
    "golang": "go",
    "rb": "ruby",
    "kt": "kotlin",
}


def normalise_language(language: str) -> str:
    """Fold an alias onto the canonical language name."""
    key = (language or "").strip().lower()
    return LANGUAGE_ALIASES.get(key, key)
