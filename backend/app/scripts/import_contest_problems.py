"""Import competitive-programming problems that can actually be graded.

Why this exists
---------------
The LeetCode catalogue grades Python and nothing else, because grading a
LeetCode problem means generating a harness that calls one method, and the
harness generator only speaks Python. Competitive problems are whole programs
that read stdin and print an answer, so grading one means running it and
comparing what came out. That works in every language the runner supports.

Codeforces publishes no test data of its own. This reads DeepMind's
CodeContests (CC BY 4.0), which carries public, private and generated cases
for 13,610 problems from Codeforces, AtCoder, CodeChef, Aizu and HackerEarth.

What gets left out, and why
---------------------------
Most of the dataset is not importable, and pretending otherwise would ship a
catalogue that fails correct submissions:

  * A great many problems accept more than one valid answer -- "print any
    such pair", "in any order". Comparing text marks a correct program wrong.
    Codeforces says so in the statement in a small number of consistent ways,
    so a regex over the description finds them, and they are dropped. Checked
    by running known-correct solutions against the hidden tests of problems
    this filter accepts: 80 of 80 cases passed, no false failures.
  * Answers with a floating-point tolerance, and interactive problems, need a
    judge that does more than compare strings.
  * A few read named files rather than stdin.

Size
----
The dataset is 7.62 GB, but 92.4% of that is sample solutions, which are of no
use here; reading only the columns we need moves about 580 MB. The test data
itself has a long tail -- one problem carries 12.5 MB of cases -- so each
problem gets a byte budget. At 8 KB a case and 60 KB a problem that still
leaves a median of 58 cases, and nothing drops below five.

    python -m app.scripts.import_contest_problems
    python -m app.scripts.import_contest_problems --max-rating 2000 --limit 50
"""

import argparse
import asyncio
import logging
import re

from sqlalchemy.dialects.postgresql import insert as pg_insert

from app.db.session import AsyncSessionLocal
from app.models.contest_problem import ContestProblem, ContestTest

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)-7s %(message)s")
logger = logging.getLogger("import-contests")

SOURCE = "deepmind/code_contests"
REPO = "datasets/deepmind/code_contests"
DATA_DIR = f"{REPO}/data"

# The dataset stores `source` as an integer enum.
SOURCE_NAMES = {0: "unknown", 1: "codechef", 2: "codeforces", 3: "hackerearth",
                4: "codejam", 5: "atcoder", 6: "aizu"}

COLUMNS = ["name", "source", "cf_rating", "cf_tags", "description",
           "public_tests", "private_tests", "generated_tests",
           "time_limit", "input_file", "output_file"]

# A problem that accepts more than one correct answer cannot be graded by
# comparing output. These are the ways the statements say so.
AMBIGUOUS = re.compile(
    r"(print|output|find|return)\s+any\b"
    r"|any\s+(one\s+)?of\s+(them|these|those|the\s+\w+)"
    r"|if\s+(there\s+are\s+)?(multiple|several|many)\b"
    r"|multiple\s+(possible\s+)?(answers|solutions|ways)"
    r"|any\s+(valid|correct|such)\b"
    r"|in\s+any\s+order",
    re.IGNORECASE,
)

# Needs a tolerance or a live judge rather than string equality.
SPECIAL_JUDGE = re.compile(
    r"absolute\s+or\s+relative\s+error|10\^?\{?-\d|checker|interactive", re.IGNORECASE
)

MIN_CASES = 5
MAX_CASES = 60
MAX_CASE_BYTES = 8_000
MAX_PROBLEM_BYTES = 60_000
BATCH_SIZE = 40


def slugify(name: str) -> str:
    """'1554_A. Cherry' -> '1554-a-cherry'."""
    return re.sub(r"-+", "-", re.sub(r"[^a-z0-9]+", "-", name.lower())).strip("-")[:255]


def select_cases(record: dict) -> list[dict]:
    """The cases to keep for one problem, within its byte budget.

    Public cases go in first. They are the ones printed in the statement, so
    they are the ones a person will check by hand, and a budget that dropped
    them would be baffling.
    """
    kept: list[dict] = []
    used = 0
    for group in ("public_tests", "private_tests", "generated_tests"):
        block = record.get(group) or {}
        for stdin, expected in zip(block.get("input") or [], block.get("output") or []):
            if len(kept) >= MAX_CASES:
                return kept
            size = len(stdin) + len(expected)
            # Skipped rather than returned on: a single huge case in the
            # middle should not cut off the smaller ones after it.
            if size > MAX_CASE_BYTES or used + size > MAX_PROBLEM_BYTES:
                continue
            kept.append({"input": stdin, "output": expected})
            used += size
    return kept


def wanted(record: dict, sources: set[str], min_rating: int, max_rating: int) -> str | None:
    """None if the problem is importable, otherwise why it is not."""
    if SOURCE_NAMES.get(record.get("source"), "unknown") not in sources:
        return "wrong site"
    rating = record.get("cf_rating") or 0
    if not rating:
        return "unrated"
    if not (min_rating <= rating <= max_rating):
        return "outside the rating range"
    if record.get("input_file") or record.get("output_file"):
        return "reads or writes named files"
    description = record.get("description") or ""
    if not description.strip():
        return "no statement"
    if SPECIAL_JUDGE.search(description):
        return "needs a tolerance or a live judge"
    if AMBIGUOUS.search(description):
        return "accepts more than one answer"
    return None


async def write_batch(problems: list[dict], tests: list[dict]) -> None:
    if not problems:
        return
    async with AsyncSessionLocal() as db:
        p = pg_insert(ContestProblem).values(problems)
        await db.execute(p.on_conflict_do_update(
            index_elements=["slug"],
            set_={c: getattr(p.excluded, c) for c in
                  ("title", "source", "rating", "tags", "statement",
                   "sample_input", "sample_output", "time_limit_ms")},
        ))
        t = pg_insert(ContestTest).values(tests)
        await db.execute(t.on_conflict_do_update(
            index_elements=["slug"],
            set_={"cases": t.excluded.cases, "case_count": t.excluded.case_count,
                  "source": t.excluded.source},
        ))
        await db.commit()


def shard_paths(fs, splits: tuple[str, ...]) -> list[str]:
    """Parquet shards for the given splits.

    Globbed rather than constructed: the filenames carry a content hash that
    changes when the dataset is republished.
    """
    everything = fs.ls(DATA_DIR, detail=False)
    return sorted(p for p in everything if any(f"/{s}-" in p for s in splits))


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--min-rating", type=int, default=800)
    parser.add_argument("--max-rating", type=int, default=1600,
                        help="800-1600 is the band that sits alongside the LeetCode catalogue")
    parser.add_argument("--sources", default="codeforces",
                        help="comma separated: codeforces, atcoder, codechef, aizu, hackerearth")
    parser.add_argument("--limit", type=int, default=None, help="stop after this many problems")
    parser.add_argument("--shards", type=int, default=None, help="read only the first N shards")
    args = parser.parse_args()

    try:
        import pyarrow.parquet as pq
        from huggingface_hub import HfFileSystem
    except ImportError:
        raise SystemExit(
            "This importer needs pyarrow and huggingface_hub:\n"
            "    pip install pyarrow huggingface_hub\n"
            "They are deliberately not in requirements.txt -- the running app "
            "never imports this script, and they are large."
        )

    sources = {s.strip() for s in args.sources.split(",") if s.strip()}
    fs = HfFileSystem()
    paths = shard_paths(fs, ("train", "valid", "test"))
    if args.shards:
        paths = paths[: args.shards]
    logger.info("%s shards, keeping %s rated %s-%s",
                len(paths), "/".join(sorted(sources)), args.min_rating, args.max_rating)

    kept = 0
    skipped: dict[str, int] = {}
    problems: list[dict] = []
    tests: list[dict] = []

    for index, path in enumerate(paths, 1):
        rows = pq.ParquetFile(fs.open(path, "rb")).read(columns=COLUMNS).to_pylist()
        for record in rows:
            reason = wanted(record, sources, args.min_rating, args.max_rating)
            if reason:
                skipped[reason] = skipped.get(reason, 0) + 1
                continue

            cases = select_cases(record)
            if len(cases) < MIN_CASES:
                skipped["too few cases"] = skipped.get("too few cases", 0) + 1
                continue

            name = record.get("name") or ""
            slug = slugify(name)
            if not slug:
                skipped["no usable slug"] = skipped.get("no usable slug", 0) + 1
                continue

            limit = record.get("time_limit") or {}
            public = record.get("public_tests") or {}

            problems.append({
                "slug": slug,
                # "1554_A. Cherry" -> "Cherry"; the contest id is in the slug.
                "title": (name.split(".", 1)[-1] or name).strip()[:255] or name[:255],
                "source": SOURCE_NAMES.get(record.get("source"), "unknown"),
                "rating": record.get("cf_rating") or None,
                "tags": list(record.get("cf_tags") or []),
                "statement": record.get("description") or "",
                "sample_input": (public.get("input") or [""])[0],
                "sample_output": (public.get("output") or [""])[0],
                "time_limit_ms": int(
                    (limit.get("seconds") or 0) * 1000 + (limit.get("nanos") or 0) / 1e6
                ) or None,
            })
            tests.append({
                "slug": slug, "cases": cases,
                "case_count": len(cases), "source": SOURCE,
            })
            kept += 1

            if len(problems) >= BATCH_SIZE:
                await write_batch(problems, tests)
                problems, tests = [], []

            if args.limit and kept >= args.limit:
                break

        logger.info("shard %s/%s - %s kept so far", index, len(paths), kept)
        if args.limit and kept >= args.limit:
            break

    await write_batch(problems, tests)
    logger.info("Done: %s problems imported", kept)
    for reason, count in sorted(skipped.items(), key=lambda kv: -kv[1]):
        logger.info("  skipped %6s  %s", count, reason)


if __name__ == "__main__":
    asyncio.run(main())
