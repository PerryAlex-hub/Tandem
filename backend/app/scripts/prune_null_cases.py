"""Drop imported cases whose expected value is null.

A null expectation means the generator's reference solution returned nothing,
which happens when the generated input violates a guarantee the problem makes.
Two Sum promises exactly one answer exists, but the set contains
`[[-1,-2,-3,-4], -8]`, where none does; Fair Candy Swap has 68 such inputs out
of 93. A correct solution fails every one of them, so they are not test cases,
they are noise.

Run once after an import:  python -m app.scripts.prune_null_cases
"""

import asyncio
import logging

from sqlalchemy import select

from app.db.session import AsyncSessionLocal
from app.models.problem_test import ProblemTest

logging.basicConfig(level=logging.INFO, format="%(message)s")
logger = logging.getLogger("prune")


async def main(dry_run: bool = False) -> None:
    async with AsyncSessionLocal() as db:
        rows = (await db.execute(select(ProblemTest))).scalars().all()

        touched = dropped = emptied = 0
        for row in rows:
            kept = [case for case in row.cases if case.get("expected") is not None]
            if len(kept) == len(row.cases):
                continue

            touched += 1
            dropped += len(row.cases) - len(kept)
            if not kept:
                emptied += 1
            if not dry_run:
                row.cases = kept
                row.case_count = len(kept)

        if not dry_run:
            await db.commit()

    logger.info(
        "%s %d cases across %d problems%s",
        "would drop" if dry_run else "dropped",
        dropped,
        touched,
        f" ({emptied} left with no cases at all)" if emptied else "",
    )


if __name__ == "__main__":
    import sys

    asyncio.run(main(dry_run="--dry-run" in sys.argv))
