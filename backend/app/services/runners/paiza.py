"""Execution through Paiza.IO's hosted runner.

This is the backend that needs nothing from you: no container, no server, no
account, no card. Paiza accepts `api_key=guest` from anyone, which makes it the
only way to have Run and Submit working on a deployment that costs nothing --
Piston has to be self-hosted on a box that allows privileged containers, and
every provider that rents one wants payment details.

What you give up, and it is worth knowing before relying on it:

  * The time limit is Paiza's, not ours. A guest run is cut off after a few
    seconds, well below EXECUTION_TIMEOUT_MS, so a deliberately slow solution
    times out here that would pass under Piston.
  * It is a free public service with no agreement behind it. It could start
    demanding a key tomorrow, exactly as emkc.org did in February 2026. If it
    does, the fix is one environment variable: EXECUTION_BACKEND=piston.
  * Code typed in a room is sent to a third party. For practice problems that
    is unremarkable, but it is not nothing.

The API is two calls: create a run, then poll it. `longpoll` makes the create
call wait for the result, so the poll loop below is usually skipped entirely.
"""

import asyncio
import logging
import time

import httpx

from app.core.config import settings
from app.services.runners.base import (
    SUPPORTED_LANGUAGES,
    ExecutionError,
    UnsupportedLanguage,
    normalise_language,
)

logger = logging.getLogger(__name__)

API_BASE = "https://api.paiza.io"

# Paiza's own name for each language Tandem offers. Mostly identical; the
# handful that differ are the reason this map exists rather than passing the
# canonical name straight through.
PAIZA_LANGUAGES: dict[str, str] = {
    "python": "python3",
    "javascript": "javascript",
    "typescript": "typescript",
    "java": "java",
    "c": "c",
    "c++": "cpp",
    "csharp": "csharp",
    "go": "go",
    "rust": "rust",
    "ruby": "ruby",
    "kotlin": "kotlin",
    "php": "php",
    "swift": "swift",
}

# How long to let the create call block waiting for a result. Paiza caps its
# own run far below this; the headroom is for queueing, not for the program.
_LONGPOLL_SECONDS = 20

# Whether the service answered, cached so that /health -- which the frontend
# polls every 30 seconds -- does not run a program every time it is called.
_probe_ok: bool = False
_probe_at: float = 0.0
_PROBE_TTL_SECONDS = 600
_probe_lock = asyncio.Lock()


def _form(source: str, language: str, stdin: str) -> dict[str, str]:
    return {
        "source_code": source,
        "language": language,
        "input": stdin or "",
        "longpoll": "true",
        "longpoll_timeout": str(_LONGPOLL_SECONDS),
        "api_key": "guest",
    }


def _as_exit_code(value) -> int | None:
    """Paiza returns exit codes as strings, and omits them on a timeout."""
    if value is None or value == "":
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _to_run_block(details: dict) -> dict:
    """Translate Paiza's result into the shape described in runners/base.py."""
    # A compile failure never reaches the run stage, so it is reported as a run
    # that exited non-zero -- the same thing runners/piston.py does with
    # Piston's `compile` block, so callers only ever handle one shape.
    if details.get("build_result") not in (None, "", "success"):
        return {
            "stdout": details.get("build_stdout") or "",
            "stderr": details.get("build_stderr") or "Compilation failed",
            "code": _as_exit_code(details.get("build_exit_code")) or 1,
            "signal": None,
        }

    # "timeout" is reported as SIGKILL because that is how Piston reports a
    # program killed for running too long, and api/routes/rooms.py reads that
    # signal to set `timed_out`. Translating here keeps that check backend-blind.
    if details.get("result") == "timeout":
        return {
            "stdout": details.get("stdout") or "",
            "stderr": details.get("stderr") or "",
            "code": None,
            "signal": "SIGKILL",
        }

    return {
        "stdout": details.get("stdout") or "",
        "stderr": details.get("stderr") or "",
        "code": _as_exit_code(details.get("exit_code")),
        "signal": None,
    }


async def _run(client: httpx.AsyncClient, source: str, language: str, stdin: str) -> dict:
    """Create a run and return its finished details."""
    response = await client.post(f"{API_BASE}/runners/create", data=_form(source, language, stdin))

    if response.status_code == 429:
        raise ExecutionError("The code runner is rate limiting us. Try again in a moment.")
    response.raise_for_status()

    created = response.json()
    if created.get("error"):
        raise ExecutionError(f"Code runner rejected the request: {created['error']}")

    session_id = created.get("id")
    if not session_id:
        raise ExecutionError("Code runner returned no session id")

    # longpoll usually means the run is already finished. When it is not --
    # a queue, a slow cold start -- fall back to polling rather than failing.
    deadline = time.monotonic() + _LONGPOLL_SECONDS
    while True:
        details = (
            await client.get(
                f"{API_BASE}/runners/get_details",
                params={"id": session_id, "api_key": "guest"},
            )
        ).json()

        if details.get("status") == "completed":
            return details

        if time.monotonic() >= deadline:
            raise ExecutionError("The code runner did not return a result in time")

        await asyncio.sleep(0.5)


async def execute_code(source: str, language: str = "python", stdin: str = "") -> dict:
    """Run source and return the stdout/stderr/code/signal block."""
    language = normalise_language(language)

    if language not in SUPPORTED_LANGUAGES:
        raise UnsupportedLanguage(f"Tandem does not support {language!r}")

    paiza_language = PAIZA_LANGUAGES.get(language)
    if paiza_language is None:
        raise UnsupportedLanguage(f"The code runner cannot run {language!r}")

    try:
        async with httpx.AsyncClient(timeout=_LONGPOLL_SECONDS + 15) as client:
            details = await _run(client, source, paiza_language, stdin)
    except httpx.HTTPError as exc:
        raise ExecutionError(f"Code runner request failed: {exc}") from exc

    return _to_run_block(details)


async def available_languages() -> list[str]:
    """Every language Tandem offers, once the service is known to answer.

    Paiza publishes no endpoint listing what it can run, so unlike Piston there
    is nothing to ask. Instead the service is proved once by running a trivial
    program, and the answer cached: /health is polled every 30 seconds by each
    open tab, and executing a program that often would be rude and slow.
    """
    global _probe_ok, _probe_at

    fresh = (time.monotonic() - _probe_at) < _PROBE_TTL_SECONDS
    if fresh and _probe_ok:
        return sorted(PAIZA_LANGUAGES)

    async with _probe_lock:
        # Another caller may have probed while we waited on the lock.
        if (time.monotonic() - _probe_at) < _PROBE_TTL_SECONDS and _probe_ok:
            return sorted(PAIZA_LANGUAGES)

        try:
            result = await execute_code("print(1)", language="python")
        except ExecutionError:
            _probe_ok, _probe_at = False, time.monotonic()
            raise

        _probe_ok = result.get("code") == 0
        _probe_at = time.monotonic()

    if not _probe_ok:
        raise ExecutionError("The code runner answered but could not run a test program")

    return sorted(PAIZA_LANGUAGES)
