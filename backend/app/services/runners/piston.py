"""Execution through Piston.

Piston runs untrusted code in a jail with a wall-clock limit, which is why
submitted code never touches this process. It is the strongest backend Tandem
has -- real resource limits, a timeout we choose, every language installed --
but it must be self-hosted: it needs a privileged container, which no free
platform grants, and the public instance at emkc.org has been key-only since
February 2026.

So this is the backend for local development, where docker-compose provides it,
and for any deployment with a box of its own. See runners/paiza.py for the
hosted alternative, and runners/__init__.py for how one is chosen.

Language versions are not hardcoded: which runtimes an instance has depends on
what was installed into it, so we ask once and cache the answer.
"""

import asyncio
import logging

import httpx

from app.core.config import settings
from app.services.runners.base import (
    SUPPORTED_LANGUAGES,
    ExecutionError,
    UnsupportedLanguage,
    normalise_language,
)

logger = logging.getLogger(__name__)

_runtime_cache: dict[str, str] | None = None
_runtime_lock = asyncio.Lock()


async def _fetch_runtimes() -> dict[str, str]:
    """Ask Piston which languages it has, as {language: version}."""
    async with httpx.AsyncClient(timeout=15.0) as client:
        response = await client.get(f"{settings.piston_base}/api/v2/runtimes")
        response.raise_for_status()

    runtimes: dict[str, str] = {}
    for runtime in response.json():
        runtimes[runtime["language"]] = runtime["version"]
        # Piston exposes its own aliases too (`python3` for `python`, say).
        for alias in runtime.get("aliases", []):
            runtimes.setdefault(alias, runtime["version"])

    return runtimes


async def get_runtimes(refresh: bool = False) -> dict[str, str]:
    global _runtime_cache

    if _runtime_cache is not None and not refresh:
        return _runtime_cache

    async with _runtime_lock:
        # Another caller may have populated the cache while we waited.
        if _runtime_cache is not None and not refresh:
            return _runtime_cache
        try:
            _runtime_cache = await _fetch_runtimes()
        except httpx.HTTPError as exc:
            raise ExecutionError(f"Could not reach the code runner: {exc}") from exc

    return _runtime_cache


async def available_languages() -> list[str]:
    """Languages this Piston instance can actually run, of the ones we support."""
    runtimes = await get_runtimes()
    return sorted(name for name in SUPPORTED_LANGUAGES if name in runtimes)


async def execute_code(source: str, language: str = "python", stdin: str = "") -> dict:
    """Run source and return Piston's `run` block: stdout, stderr, code, signal."""
    language = normalise_language(language)

    if language not in SUPPORTED_LANGUAGES:
        raise UnsupportedLanguage(f"Tandem does not support {language!r}")

    runtimes = await get_runtimes()
    version = runtimes.get(language)
    if version is None:
        # Possibly installed since we last looked.
        runtimes = await get_runtimes(refresh=True)
        version = runtimes.get(language)

    if version is None:
        raise UnsupportedLanguage(
            f"The code runner has no {language!r} runtime installed. "
            f"Install it with: python -m app.scripts.install_runtimes {language}"
        )

    payload = {
        "language": language,
        "version": version,
        "files": [{"name": SUPPORTED_LANGUAGES[language], "content": source}],
        "stdin": stdin or "",
        "run_timeout": settings.execution_timeout_ms,
        "compile_timeout": settings.execution_timeout_ms,
    }

    # A little above the runner's own limit, so a timeout surfaces as Piston
    # saying the program was killed rather than as an httpx timeout here.
    client_timeout = settings.execution_timeout_ms / 1000 + 10

    try:
        async with httpx.AsyncClient(timeout=client_timeout) as client:
            response = await client.post(f"{settings.piston_base}/api/v2/execute", json=payload)
            response.raise_for_status()
    except httpx.HTTPError as exc:
        raise ExecutionError(f"Code runner request failed: {exc}") from exc

    data = response.json()

    # Compilation failures land in `compile`, never reaching `run`. Surface them
    # as a run with a non-zero exit code so callers only handle one shape.
    compile_stage = data.get("compile")
    if compile_stage and compile_stage.get("code", 0) != 0:
        return {
            "stdout": "",
            "stderr": compile_stage.get("stderr") or compile_stage.get("output") or "Compilation failed",
            "code": compile_stage.get("code", 1),
            "signal": compile_stage.get("signal"),
        }

    run_stage = data.get("run")
    if run_stage is None:
        raise ExecutionError("Code runner returned no result")

    return run_stage
