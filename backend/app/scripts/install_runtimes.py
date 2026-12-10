"""Install language runtimes into the Piston container.

A fresh Piston container has no languages at all, so `docker compose up` alone
leaves Run and Submit returning "no runtime installed". Piston installs
packages over its own API, which is what this script drives.

    python -m app.scripts.install_runtimes              # python only
    python -m app.scripts.install_runtimes python java  # pick your own

Installing downloads a package per language and takes a minute or two each.
"""

import asyncio
import sys

import httpx

from app.core.config import settings

# Enough to be useful for interview practice without a long download.
DEFAULT_LANGUAGES = ["python"]


async def installed(client: httpx.AsyncClient) -> set[str]:
    response = await client.get(f"{settings.piston_base}/api/v2/packages")
    response.raise_for_status()
    return {p["language"] for p in response.json() if p.get("installed")}


async def available(client: httpx.AsyncClient) -> dict[str, str]:
    """Latest installable version per language, as Piston reports them."""
    response = await client.get(f"{settings.piston_base}/api/v2/packages")
    response.raise_for_status()

    latest: dict[str, str] = {}
    for package in response.json():
        language, version = package["language"], package["language_version"]
        # Versions are strings; compare them as tuples of ints so 3.12 beats 3.9.
        def key(v: str) -> tuple:
            return tuple(int(part) if part.isdigit() else 0 for part in v.split("."))

        if language not in latest or key(version) > key(latest[language]):
            latest[language] = version

    return latest


async def install(client: httpx.AsyncClient, language: str, version: str) -> None:
    print(f"Installing {language} {version} (this can take a minute)...")
    response = await client.post(
        f"{settings.piston_base}/api/v2/packages",
        json={"language": language, "version": version},
    )
    if response.status_code >= 400:
        print(f"  failed: {response.status_code} {response.text.strip()[:200]}")
        return
    print(f"  done: {language} {version}")


async def main(languages: list[str]) -> int:
    # Installs are slow, so the timeout is generous.
    async with httpx.AsyncClient(timeout=600.0) as client:
        try:
            already = await installed(client)
            catalog = await available(client)
        except httpx.HTTPError as exc:
            print(f"Could not reach Piston at {settings.piston_base}: {exc}")
            print("Start it with: docker compose up -d piston")
            return 1

        for language in languages:
            if language in already:
                print(f"{language} is already installed")
                continue

            version = catalog.get(language)
            if version is None:
                print(f"Piston has no package for {language!r}")
                continue

            await install(client, language, version)

        print("\nInstalled languages:", ", ".join(sorted(await installed(client))) or "none")

    return 0


if __name__ == "__main__":
    requested = sys.argv[1:] or DEFAULT_LANGUAGES
    raise SystemExit(asyncio.run(main(requested)))
