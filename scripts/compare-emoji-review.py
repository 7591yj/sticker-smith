"""Compare paired offline review sessions from a local CSV. See emoji-review.md."""

import csv
import math
import statistics
import sys
from collections import defaultdict

arms = ("manual", "baseline", "vision")
sessions = defaultdict(dict)
packs = set()
for row in csv.DictReader(sys.stdin):
    creator, pack, arm = row["creator"], row["pack"], row["arm"]
    seconds = float(row["active_seconds"])
    reviewed, corrected, skipped = (
        int(row[k]) for k in ("reviewed", "corrected", "skipped")
    )
    if (
        not creator
        or not pack
        or arm not in arms
        or arm in sessions[creator]
        or pack in packs
    ):
        sys.exit("Use one distinct held-out pack per creator and arm.")
    if (
        not math.isfinite(seconds)
        or seconds <= 0
        or not (0 <= skipped < reviewed and 0 <= corrected <= reviewed - skipped)
    ):
        sys.exit(
            "Invalid time or counts. Each session must include at least one tagged sticker."
        )
    packs.add(pack)
    sessions[creator][arm] = (
        seconds / reviewed,
        100 * corrected / (reviewed - skipped),
        100 * skipped / reviewed,
    )

if not sessions or any(set(session) != set(arms) for session in sessions.values()):
    sys.exit("Each creator needs manual, baseline and vision sessions.")

print(f"{len(sessions)} creators, {len(packs)} packs. Medians across creators.")
print(
    "Condition,active seconds/reviewed,correction %,skip % (deltas in percentage points)"
)
for arm in arms:
    values = zip(*(session[arm] for session in sessions.values()))
    print(arm, *(round(statistics.median(v), 3) for v in values), sep=",")
for reference in ("manual", "baseline"):
    differences = [
        [x - y for x, y in zip(session["vision"], session[reference])]
        for session in sessions.values()
    ]
    print(
        f"vision minus {reference}",
        *(round(statistics.median(v), 3) for v in zip(*differences)),
        sep=",",
    )
