# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""
Download the crashes in which at least one cyclist was killed, from NYPD's Motor Vehicle
Collisions - Crashes (h9gi-nx95) on NYC Open Data, for build.py's cyclist-deaths layer (#2).

Read with SODA 2.1 (https://dev.socrata.com/docs/queries) through soda.py, the same polite
client as the summons pull: one request at a time, two seconds apart, Retry-After honored.
Only the columns named in COLUMNS are asked for: the downloads are saved in public, so a column the
City adds waits until somebody has read what is in it. The rows are filtered on the portal with $where number_of_cyclist_killed > 0
(a `number` column in the metadata, "Number of cyclists killed").

Socrata's `location` column (the "Latitude , Longitude pair") and :@computed_region_* columns are
left out: latitude and longitude carry the same point. The others are kept as published.

Crash Mapper (BetaNYC/crash-mapper-nyc pipeline/fetch_soda.sh) pulls the whole dataset by date;
this pull asks only for the rows the layer draws (a few hundred).

Writes data/raw/h9gi-nx95/crashes.csv and data/raw/h9gi-nx95/fetch.json. Skips the download when
rowsUpdatedAt, the columns and the filter match fetch.json (pass --force to refetch). The dataset
updates daily, so the weekly build usually downloads it.

Usage: uv run pipeline/fetch_crashes.py [--force]
"""
import argparse
import csv
import io
import json
import pathlib
import shutil
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import soda

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW = ROOT / "data/raw"
DATASET = "h9gi-nx95"
NAME = "Motor Vehicle Collisions - Crashes"
REQUIRED = ("collision_id", "crash_date", "crash_time", "borough", "latitude", "longitude", "on_street_name",
            "cross_street_name", "off_street_name", "number_of_persons_injured", "number_of_persons_killed",
            "number_of_pedestrians_injured", "number_of_pedestrians_killed", "number_of_cyclist_injured",
            "number_of_cyclist_killed", "number_of_motorist_injured", "number_of_motorist_killed")
COLUMNS = (*REQUIRED, "zip_code", *(f"contributing_factor_vehicle_{i}" for i in range(1, 6)),
           "vehicle_type_code1", "vehicle_type_code2", *(f"vehicle_type_code_{i}" for i in range(3, 6)))
WHERE = "number_of_cyclist_killed > 0"
PAGE = 5000


def log(event: str, **kw) -> None:
    soda.log("fetch_crashes", event, **kw)


def select_columns(meta: dict) -> list[str]:
    cols = [c for c in soda.columns(meta) if c in COLUMNS]
    missing = [c for c in REQUIRED if c not in cols]
    if missing:
        raise SystemExit(f"{DATASET}: no column(s) {missing}; read the dataset's data dictionary before trusting it")
    return cols


def check_page(body: bytes, cols: list[str]) -> list[list[str]]:
    """The rows of one CSV page; stops if the header is not the columns asked for."""
    reader = csv.reader(io.StringIO(body.decode("utf-8")))
    header = next(reader, None)
    if header is None:
        return []
    if header != cols:
        raise SystemExit(f"CSV header {header} is not the columns asked for {cols}")
    return list(reader)


def fetch(portal: soda.Portal, force: bool = False, raw: pathlib.Path = RAW) -> dict:
    meta = portal.meta(DATASET)
    if NAME.lower() not in (meta.get("name") or "").lower():
        raise SystemExit(f"{DATASET} is now named {meta.get('name')!r}, expected {NAME!r}; check the portal")
    cols = select_columns(meta)
    folder = raw / DATASET
    rec_path = folder / "fetch.json"
    if not force and rec_path.exists():
        old = json.loads(rec_path.read_text())
        if (old.get("rowsUpdatedAt") == meta.get("rowsUpdatedAt") and old.get("columns") == cols
                and old.get("where") == WHERE and (folder / "crashes.csv").exists()):
            log("skip", dataset=DATASET, reason="rowsUpdatedAt unchanged", rows=old["rows"])
            return old
    total = int(json.loads(portal.get(f"/resource/{DATASET}.json", {"$select": "count(*) AS n", "$where": WHERE}))[0]["n"])
    log("count", dataset=DATASET, rows=total)
    if total == 0:
        raise SystemExit(f"{DATASET}: no rows with {WHERE}; the portal or the filter changed, not shipping an empty layer")
    rows: list[list[str]] = []
    while len(rows) < total:
        body = portal.get(f"/resource/{DATASET}.csv", {"$select": ",".join(cols), "$where": WHERE,
                                                       "$order": "collision_id", "$limit": PAGE, "$offset": len(rows)})
        page = check_page(body, cols)
        if not page:
            break
        rows += page
        log("page", dataset=DATASET, rows=len(page), so_far=len(rows), of=total)
    if len(rows) != total:
        raise SystemExit(f"{DATASET}: pages added up to {len(rows)} rows, count(*) said {total}; not writing")
    tmp = raw / f".{DATASET}.tmp"
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True)
    with (tmp / "crashes.csv").open("w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(cols)
        w.writerows(rows)
    md = meta.get("metadata") or {}
    rec = {"dataset": DATASET, "name": meta["name"], "rowsUpdatedAt": meta.get("rowsUpdatedAt"), "columns": cols,
           "where": WHERE, "rows": len(rows), "url": f"{soda.PORTAL}/d/{DATASET}",
           "attribution": meta.get("attribution"),
           "attachments": [a.get("filename") for a in md.get("attachments") or []]}
    (tmp / "fetch.json").write_text(json.dumps(rec, indent=1) + "\n")
    shutil.rmtree(folder, ignore_errors=True)
    tmp.rename(folder)
    log("wrote", dataset=DATASET, rows=len(rows))
    return rec


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--force", action="store_true", help="fetch even if rowsUpdatedAt is unchanged")
    args = ap.parse_args()
    token = soda.token_from_env()
    log("start", app_token="set" if token else "unset")
    portal = soda.Portal(token, "fetch_crashes")
    fetch(portal, args.force)
    log("done", requests=portal.requests)


if __name__ == "__main__":
    main()
