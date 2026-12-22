"""Running untrusted code, through whichever backend is configured.

Import `execute_code` and `available_languages` from here, never from a backend
module directly. Which one answers is decided by EXECUTION_BACKEND:

    paiza   (default)  a hosted service that needs no account and no card, so
                       Run and Submit work on a deployment that costs nothing
    piston  self-hosted, stronger: our own time limit, our own runtimes, and
            nothing leaves the machine -- but it needs a privileged container

Both expose the same two functions and raise the same two exceptions, so
switching is an environment variable and nothing else. See runners/base.py for
the result shape they agree on.
"""

from app.core.config import settings
from app.services.runners import paiza, piston
from app.services.runners.base import (
    LANGUAGE_ALIASES,
    SUPPORTED_LANGUAGES,
    ExecutionError,
    UnsupportedLanguage,
    normalise_language,
)

_BACKENDS = {"paiza": paiza, "piston": piston}


def _backend():
    """The configured backend module.

    Resolved per call rather than once at import so that a test can point the
    settings at the other backend without reloading this module. The lookup is
    a dict hit; it costs nothing worth saving.
    """
    name = (settings.execution_backend or "").strip().lower()
    try:
        return _BACKENDS[name]
    except KeyError:
        raise ExecutionError(
            f"Unknown EXECUTION_BACKEND {settings.execution_backend!r}. "
            f"Expected one of: {', '.join(sorted(_BACKENDS))}."
        ) from None


async def execute_code(source: str, language: str = "python", stdin: str = "") -> dict:
    """Run source, returning {stdout, stderr, code, signal}."""
    return await _backend().execute_code(source, language=language, stdin=stdin)


async def available_languages() -> list[str]:
    """Languages the configured backend can actually run."""
    return await _backend().available_languages()


def backend_name() -> str:
    """Which backend is in use, for /health to report."""
    return (settings.execution_backend or "").strip().lower()


__all__ = [
    "LANGUAGE_ALIASES",
    "SUPPORTED_LANGUAGES",
    "ExecutionError",
    "UnsupportedLanguage",
    "available_languages",
    "backend_name",
    "execute_code",
    "normalise_language",
]
