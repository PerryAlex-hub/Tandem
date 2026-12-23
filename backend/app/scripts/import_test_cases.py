"""Import a fuller set of test cases than LeetCode publishes.

Grading on `exampleTestcases` means grading on the two or three inputs printed
in the problem statement. LeetCode's real judge runs hundreds more, but those
live on their servers and are in no public API, so a submission that passes
here can still be wrong in a way the worked examples never probe.

This fills that gap from newfacade/LeetCodeDataset on Hugging Face (Apache-2.0),
which carries dozens to hundreds of generated cases per problem, keyed by title
slug -- the same key `problem_catalog` already stores.

What the cases are, stated plainly: they are generated, not LeetCode's official
hidden set. A few can fall outside a problem's stated constraints, and a
problem whose answer is valid in any order can fail an exact comparison. They
are a far better check than three examples, not a replacement for the real
judge.

Cases are converted here, not at grading time: the dataset writes inputs as
`n = 7, queries = [[0,5]]`, which is reordered against the starter code's
signature and stored positionally, so a submission does no parsing.

    python -m app.scripts.import_test_cases                # everything
    python -m app.scripts.import_test_cases --limit 200    # a first slice
"""

import argparse
import asyncio
import json
import logging

import httpx
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert

from app.db.session import AsyncSessionLocal, engine
from app.execution.named_args import to_positional
from app.execution.signature import SignatureError, parse_parameters
from app.execution.testcases import TestCaseError, parse_value
from app.models.problem import Problem
from app.models.problem_test import ProblemTest

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)-7s %(message)s")
logger = logging.getLogger("import-tests")
logging.getLogger("httpx").setLevel(logging.WARNING)

SOURCE = "newfacade/LeetCodeDataset"
_BASE = "https://huggingface.co/datasets/newfacade/LeetCodeDataset/resolve/main"
FILES = [f"{_BASE}/LeetCodeDataset-train.jsonl", f"{_BASE}/LeetCodeDataset-test.jsonl"]

# Rows per database round trip. Neon is in another region, so each commit costs
# real latency and the cases are bulky.
BATCH_SIZE = 50


async def fetch_records(client: httpx.AsyncClient, url: str):
    """Stream one JSONL file, yielding records without holding the file."""
    async with client.stream("GET", url, follow_redirects=True) as response:
        response.raise_for_status()
        buffer = ""
        async for chunk in response.aiter_text():
            buffer += chunk
            while "\n" in buffer:
                line, buffer = buffer.split("\n", 1)
                line = line.strip()
                if line:
                    try:
                        yield json.loads(line)
                    except json.JSONDecodeError:
                        continue
        if buffer.strip():
            try:
                yield json.loads(buffer)
            except json.JSONDecodeError:
                pass


# Text that is meant to be a structured literal starts with one of these. If
# one of those fails to parse it is genuinely malformed and the case is worth
# dropping; anything else is a plain string that simply arrived unquoted.
_STRUCTURED_START = tuple('[{("\'-0123456789')
_KEYWORDS = {"true", "false", "null", "none"}


def parse_expected(text: str):
    """The expected answer of one case, as a Python value.

    The dataset writes a string answer without quotes -- `XLIV`, not `"XLIV"`
    -- and `literal_eval` reads a bare word as a variable name and refuses it.
    That one detail silently cost every problem whose answer is a string:
    integer-to-roman, longest-common-prefix, minimum-window-substring and 117
    others imported zero cases and fell back to grading on three examples.

    So: try to read it as a literal, and if that fails and it does not look
    like one, take it at face value as a string.
    """
    text = (text or "").strip()
    if not text:
        return ""
    try:
        return parse_value(text)
    except TestCaseError:
        if text.startswith(_STRUCTURED_START) or text.lower() in _KEYWORDS:
            raise
        return text


def build_cases(record: dict, param_names: list[str]) -> list[dict]:
    """Convert one record's cases into positional {"args", "expected"} form.

    A case that cannot be read is dropped rather than failing the problem: the
    set is large, and losing one of ninety is worth far more than losing all
    ninety to a single malformed line.
    """
    raw = record.get("input_output") or []
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except json.JSONDecodeError:
            return []

    cases = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        # `or ""` rather than a get() default: these keys exist with a null
        # value on some records, and a default only applies to a missing key.
        # The first run died on exactly that, 400 problems in.
        try:
            args = to_positional(item.get("input") or "", param_names)
            expected = parse_expected(item.get("output") or "")
        except Exception:
            # Deliberately broad. This is a best-effort import of thirty-six
            # thousand generated cases; any one of them being malformed in a
            # way not foreseen here should cost that case, never the run.
            continue

        # The harness compares against JSON, so anything that will not
        # serialise could never match and is dead weight in the row.
        try:
            json.dumps([args, expected])
        except (TypeError, ValueError):
            continue

        # A null expected value means the generator's reference solution
        # returned nothing, which happens when the generated input breaks a
        # guarantee the problem makes -- a Two Sum input with no pair that
        # sums to the target, say. Java could not even return null from the
        # `int` such a problem declares. Keeping these fails correct
        # solutions, so they are dropped.
        if expected is None:
            continue

        cases.append({"args": args, "expected": expected})

    return cases


async def write_batch(rows: list[dict]) -> None:
    if not rows:
        return
    async with AsyncSessionLocal() as db:
        stmt = pg_insert(ProblemTest).values(rows)
        # A re-import should refresh, not fail: the dataset gains problems over
        # time and a rerun is the way to pick them up.
        stmt = stmt.on_conflict_do_update(
            index_elements=["frontend_id"],
            set_={
                "cases": stmt.excluded.cases,
                "case_count": stmt.excluded.case_count,
                "source": stmt.excluded.source,
                "title_slug": stmt.excluded.title_slug,
            },
        )
        await db.execute(stmt)
        await db.commit()


async def load_signatures() -> dict[str, tuple[int, list[str]]]:
    """{title_slug: (frontend_id, param_names)} for every problem we can grade.

    Built from the starter code already cached in `problems`, because the
    signature is the only thing that can order a case's named arguments, and a
    problem whose starter code we cannot parse could not be graded anyway.
    """
    async with AsyncSessionLocal() as db:
        rows = (await db.execute(select(Problem.frontend_id, Problem.title_slug, Problem.code_snippets))).all()

    signatures: dict[str, tuple[int, list[str]]] = {}
    for frontend_id, slug, snippets in rows:
        code = next(
            (s.get("code") or "" for s in (snippets or []) if s.get("langSlug") == "python3"),
            "",
        )
        if not code:
            continue
        try:
            _, params = parse_parameters(code)
        except SignatureError:
            continue
        if params:
            signatures[slug] = (frontend_id, params)

    return signatures


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limit", type=int, default=None, help="stop after this many problems")
    parser.add_argument(
        "--missing-only",
        action="store_true",
        help="skip problems that already have cases, so a backfill does not rewrite 2,000 rows",
    )
    args = parser.parse_args()

    signatures = await load_signatures()
    logger.info("%s problems have parseable Python signatures", len(signatures))

    already: set[str] = set()
    if args.missing_only:
        async with AsyncSessionLocal() as db:
            already = set((await db.execute(select(ProblemTest.title_slug))).scalars().all())
        logger.info("%s problems already have cases and will be skipped", len(already))

    imported = unmatched = unusable = 0
    batch: list[dict] = []

    async with httpx.AsyncClient(timeout=120.0) as client:
        for url in FILES:
            logger.info("Reading %s", url.rsplit("/", 1)[-1])
            async for record in fetch_records(client, url):
                slug = record.get("task_id")
                if slug in already:
                    continue
                match = signatures.get(slug)
                if match is None:
                    unmatched += 1
                    continue

                frontend_id, param_names = match
                try:
                    cases = build_cases(record, param_names)
                except Exception:
                    logger.warning("Skipping %s: could not read its cases", slug, exc_info=True)
                    unusable += 1
                    continue
                if not cases:
                    unusable += 1
                    continue

                batch.append({
                    "frontend_id": frontend_id,
                    "title_slug": slug,
                    "cases": cases,
                    "case_count": len(cases),
                    "source": SOURCE,
                })
                imported += 1

                if len(batch) >= BATCH_SIZE:
                    await write_batch(batch)
                    batch = []
                    logger.info("%s imported, %s unmatched, %s unusable", imported, unmatched, unusable)

                if args.limit and imported >= args.limit:
                    break
            if args.limit and imported >= args.limit:
                break

    await write_batch(batch)
    logger.info(
        "Done: %s problems with imported cases, %s not in our catalogue, %s with no readable case",
        imported, unmatched, unusable,
    )
    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
