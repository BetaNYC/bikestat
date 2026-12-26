# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""
Download NYPD moving-violation (B) summonses for bicycles, e-bikes, e-scooters and mopeds
from NYC Open Data, for build.py.

  57p3-pdcj  Moving Violation B Summons (Year to Date)   NYPD, quarterly
  bme5-7ty4  Moving Violation B Summons (Historic)       NYPD, 2018 to the end of last year

Both are read with SODA 2.1 (https://dev.socrata.com/docs/queries). Only the columns named in
COLUMNS are asked for, and the rows are filtered on the portal with $where veh_category IN
(CATEGORIES). The dataset's own metadata (/api/views/<id>.json) says if one of them is gone.

License plates are never downloaded (Noel, 2026-12-04: the site is public, so nothing with a plate
may reach it). A column the City adds or renames is not asked for either, whatever its name, until
somebody reads what is in it and adds it to COLUMNS. The downloads are public too (scripts/saved_data.sh).

Paged with $order=:id, $limit PAGE, $offset (https://dev.socrata.com/docs/paging), one request
at a time (soda.py). Before paging, one $select=count(*) with the same $where; the pages must
add up to it or the run stops.

Writes data/raw/<id>/part-NNNN.csv and data/raw/<id>/fetch.json (rowsUpdatedAt, columns, rows).
Idempotent: a dataset whose rowsUpdatedAt, columns and filter match fetch.json is not asked
again (pass --force to refetch). A new pull is written to a temp folder and swapped in whole.

NYPD takes a finished year out of Year to Date and puts it in Historic, about once a year (2025: on 2026-04-28).
In between it is in neither. So when a new download no longer has a year, or far fewer of it, the year as it was is
kept whole in data/raw/summons-kept/<year>/, and build.py uses it until NYPD's files have that year again
(build.choose_years). An empty answer is no different: every year in it is kept.

Usage: uv run pipeline/fetch_summons.py [--dataset 57p3-pdcj] [--force]
"""
import argparse
import collections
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
DATASETS = {"57p3-pdcj": "Moving Violation B Summons (Year to Date)", "bme5-7ty4": "Moving Violation B Summons (Historic)"}
KEPT = "summons-kept"
KEEP = 0.9  # NYPD corrects a year by a few rows; losing a tenth of one is something else (also in scripts/check_data.py)
# veh_category values for bicycles, e-bikes, e-scooters and mopeds, as they appear in the data.
CATEGORIES = ("BIKE", "EBIKE", "ESCOOTER", "DBIKE", "MOPED")
# Every column that is used. Never add a plate number or a plate state.
COLUMNS = ("evnt_key", "violation_date", "violation_time", "chg_law_cd", "violation_code", "veh_category", "city_nm",
           "rpt_owning_cmd", "x_coord_cd", "y_coord_cd", "latitude", "longitude", "juris_cd")
PAGE = 50000


def log(event: str, **kw) -> None:
    soda.log("fetch_summons", event, **kw)


def where() -> str:
    return "veh_category in (" + ", ".join(f"'{c}'" for c in CATEGORIES) + ")"


def select_columns(meta: dict) -> list[str]:
    cols = [c for c in soda.columns(meta) if c in COLUMNS]
    missing = [c for c in COLUMNS if c not in cols]
    if missing:
        raise SystemExit(f"{meta.get('id')}: no column(s) {missing}; read the dataset's data dictionary before trusting it")
    return cols


def up_to_date(folder: pathlib.Path, meta: dict, cols: list[str]) -> bool:
    rec = folder / "fetch.json"
    if not rec.exists():
        return False
    old = json.loads(rec.read_text())
    return (old.get("rowsUpdatedAt") == meta.get("rowsUpdatedAt") and old.get("columns") == cols
            and old.get("where") == where())


def check_page(body: bytes, cols: list[str]) -> int:
    """Rows in one CSV page; stops if the header is not the columns asked for."""
    reader = csv.reader(io.StringIO(body.decode("utf-8")))
    header = next(reader, None)
    if header is None:
        return 0
    if header != cols:
        raise SystemExit(f"CSV header {header} is not the columns asked for {cols}")
    return sum(1 for _ in reader)


def fewer(now: int, was: int) -> bool:
    """Is this far fewer summonses than there were?"""
    return now < was * KEEP


def by_year(folder: pathlib.Path) -> dict[str, int]:
    count: collections.Counter = collections.Counter()
    for f in sorted(folder.glob("part-*.csv")):
        with f.open(newline="") as fh:
            count.update(r["violation_date"][:4] for r in csv.DictReader(fh))
    return dict(count)


def keep_lost_years(old: pathlib.Path, new: pathlib.Path) -> None:
    """Keep each year that is whole in the old download and not in the new one. Never a few late rows over a whole copy."""
    was, now = by_year(old), by_year(new)
    for y, n in was.items():
        kept = RAW / KEPT / y
        if not y.isdigit() or not fewer(now.get(y, 0), n) or fewer(n, by_year(kept).get(y, 0)):
            continue
        shutil.rmtree(kept, ignore_errors=True)
        kept.mkdir(parents=True)
        with (kept / "part-0000.csv").open("w", newline="") as out:
            w = csv.DictWriter(out, COLUMNS, extrasaction="ignore")
            w.writeheader()
            for f in sorted(old.glob("part-*.csv")):
                with f.open(newline="") as fh:
                    w.writerows(r for r in csv.DictReader(fh) if r["violation_date"][:4] == y)
        rec = json.loads((old / "fetch.json").read_text())
        (kept / "fetch.json").write_text(json.dumps({"dataset": rec["dataset"], "rowsUpdatedAt": rec["rowsUpdatedAt"], "rows": n}, indent=1) + "\n")
        log("kept", year=y, rows=n, now=now.get(y, 0))


def fetch(portal: soda.Portal, ds: str, force: bool = False) -> dict:
    meta = portal.meta(ds)
    if DATASETS[ds].lower() not in (meta.get("name") or "").lower():
        raise SystemExit(f"{ds} is now named {meta.get('name')!r}, expected {DATASETS[ds]!r}; check the portal")
    cols = select_columns(meta)
    folder = RAW / ds
    if not force and up_to_date(folder, meta, cols):
        rec = json.loads((folder / "fetch.json").read_text())
        log("skip", dataset=ds, reason="rowsUpdatedAt unchanged", rows=rec["rows"])
        return rec
    w = where()
    total = int(json.loads(portal.get(f"/resource/{ds}.json", {"$select": "count(*) AS n", "$where": w}))[0]["n"])
    log("count", dataset=ds, rows=total)
    if total == 0 and not (folder / "fetch.json").exists():
        raise SystemExit(f"{ds}: no rows with {w}, and no copy from before")
    tmp = RAW / f".{ds}.tmp"
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True)
    if total == 0:
        (tmp / "part-0000.csv").write_text(",".join(cols) + "\n")
    got, page = 0, 0
    while got < total:
        body = portal.get(f"/resource/{ds}.csv", {"$select": ",".join(cols), "$where": w, "$order": ":id",
                                                  "$limit": PAGE, "$offset": got})
        n = check_page(body, cols)
        if n == 0:
            break
        (tmp / f"part-{page:04d}.csv").write_bytes(body)
        got += n
        page += 1
        log("page", dataset=ds, page=page, rows=n, so_far=got, of=total)
    if got != total:
        shutil.rmtree(tmp, ignore_errors=True)
        raise SystemExit(f"{ds}: pages added up to {got} rows, count(*) said {total}; not writing")
    rec = {"dataset": ds, "name": meta["name"], "rowsUpdatedAt": meta.get("rowsUpdatedAt"), "columns": cols,
           "where": w, "rows": got, "pages": page, "url": f"{soda.PORTAL}/d/{ds}"}
    (tmp / "fetch.json").write_text(json.dumps(rec, indent=1) + "\n")
    keep_lost_years(folder, tmp)
    shutil.rmtree(folder, ignore_errors=True)
    tmp.rename(folder)
    log("wrote", dataset=ds, rows=got, pages=page)
    return rec


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--dataset", action="append", choices=sorted(DATASETS), help="one dataset (default: both)")
    ap.add_argument("--force", action="store_true", help="fetch even if rowsUpdatedAt is unchanged")
    args = ap.parse_args()
    token = soda.token_from_env()
    log("start", app_token="set" if token else "unset")
    portal = soda.Portal(token, "fetch_summons")
    for ds in args.dataset or list(DATASETS):
        fetch(portal, ds, args.force)
    log("done", requests=portal.requests)


if __name__ == "__main__":
    main()
