#!/usr/bin/env python3
"""Is the data whole? Run before it is saved (scripts/saved_data.sh) and before it is published (deploy.yml).

  scripts/check_data.py <data folder> [meta.json of the copy saved last]

Every year from 2018 to the newest one, here or in the copy saved last, must be there, with its files, and no year may
have far fewer summonses than in that copy. ACCEPT_FEWER=true skips only that last check: for a person who looked, and
knows the drop is right. A year that is all gone is never right.
"""
import json
import os
import pathlib
import sys

FIRST = 2018  # NYPD's historic file starts here
KEEP = 0.9  # NYPD corrects a year by a few rows; losing a tenth of one is something else (also in pipeline/fetch_summons.py)


def problems(data: pathlib.Path, last: dict | None, accept_fewer: bool = False) -> list[str]:
    meta = json.loads((data / "meta.json").read_text())
    total = {int(y): sum(n.values()) for y, n in meta["counts"].items()}
    before = {int(y): sum(n.values()) for y, n in (last or {}).get("counts", {}).items()}
    out = [f"{y} is missing" for y in range(FIRST, max([FIRST, *total, *before]) + 1) if not total.get(y)]
    for y in total:
        for name in (f"packed/summons-{y}.bin", f"summons/{y}.csv", f"summons/{y}.parquet", f"summons/{y}.bin"):
            if not (data / name).is_file() or not (data / name).stat().st_size:
                out.append(f"{name} is missing or empty")
    for y, n in before.items():
        now = total.get(y, 0)
        if 0 < now < n * KEEP and not accept_fewer:
            out.append(f"{y} has {now:,} summonses, and {n:,} in the copy saved last")
    return out


if __name__ == "__main__":
    old = json.loads(pathlib.Path(sys.argv[2]).read_text()) if len(sys.argv) > 2 else None
    wrong = problems(pathlib.Path(sys.argv[1]), old, os.environ.get("ACCEPT_FEWER") == "true")
    if wrong:
        sys.exit("the data is not whole: " + "; ".join(wrong))
    print("the data is whole")
