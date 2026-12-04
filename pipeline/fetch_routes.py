# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""
Download NYC DOT's bike route network, New York City Bike Routes (mzxg-pwib, NYC Open Data,
updated annually), as GeoJSON for build.py.

The fields used are checked against the dataset's metadata (/api/views/mzxg-pwib.json) and its
data dictionary (Data-Dictionary-BicycleRoutes.xlsx, attached to the dataset): `status` is
"Current" or "Retired"; `facilitycl` is the highest facility class on the segment (I Protected,
II Conventional, III Shared Lane or Signed Route, L Link); `ft_facilit`/`tf_facilit` are the
facility type in each direction; `grnwy` is "Greenway" or empty. A retired record does not
always mean a removed lane (the dictionary says so), so retired segments are kept apart and
off by default on the map.

Two requests (Current, Retired), each $limit 50000 (the dataset has about 30,000 rows), with a
count(*) check per status. Idempotent: skipped when rowsUpdatedAt matches data/raw/mzxg-pwib/fetch.json.

Usage: uv run pipeline/fetch_routes.py [--force]
"""
import argparse
import json
import pathlib
import shutil
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import soda

ROOT = pathlib.Path(__file__).resolve().parent.parent
DS = "mzxg-pwib"
OUT = ROOT / "data/raw" / DS
NAME = "New York City Bike Routes"
FIELDS = ("the_geom", "status", "bikeid", "street", "fromstreet", "tostreet", "onoffst", "facilitycl",
          "allclasses", "bikedir", "lanecount", "ft_facilit", "tf_facilit", "ft2facilit", "tf2facilit",
          "instdate", "ret_date", "boro", "grnwy", "gwsystem")
STATUSES = ("Current", "Retired")
LIMIT = 50000


def log(event: str, **kw) -> None:
    soda.log("fetch_routes", event, **kw)


def check_meta(meta: dict) -> None:
    if NAME.lower() not in (meta.get("name") or "").lower():
        raise SystemExit(f"{DS} is now named {meta.get('name')!r}, expected {NAME!r}; check the portal")
    have = set(soda.columns(meta))
    missing = [f for f in FIELDS if f not in have]
    if missing:
        raise SystemExit(f"{DS} has no {missing}; read its data dictionary before trusting it")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()
    portal = soda.Portal(soda.token_from_env(), "fetch_routes")
    meta = portal.meta(DS)
    check_meta(meta)
    rec_path = OUT / "fetch.json"
    if not args.force and rec_path.exists() and json.loads(rec_path.read_text()).get("rowsUpdatedAt") == meta.get("rowsUpdatedAt"):
        log("skip", reason="rowsUpdatedAt unchanged")
        return
    tmp = OUT.parent / f".{DS}.tmp"
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True)
    rows = {}
    for st in STATUSES:
        w = f"status = '{st}'"
        n = int(json.loads(portal.get(f"/resource/{DS}.json", {"$select": "count(*) AS n", "$where": w}))[0]["n"])
        if n >= LIMIT:
            raise SystemExit(f"{DS}: {n} {st} rows, more than one page of {LIMIT}; add paging")
        body = portal.get(f"/resource/{DS}.geojson", {"$select": ",".join(FIELDS), "$where": w, "$limit": LIMIT, "$order": ":id"})
        doc = json.loads(body)
        if doc.get("type") != "FeatureCollection" or len(doc.get("features", [])) != n:
            raise SystemExit(f"{DS} {st}: got {len(doc.get('features', []))} features, count(*) said {n}")
        (tmp / f"{st.lower()}.geojson").write_bytes(body)
        rows[st] = n
        log("wrote", status=st, features=n)
    rec = {"dataset": DS, "name": meta["name"], "rowsUpdatedAt": meta.get("rowsUpdatedAt"), "rows": rows,
           "url": f"{soda.PORTAL}/d/{DS}"}
    (tmp / "fetch.json").write_text(json.dumps(rec, indent=1) + "\n")
    shutil.rmtree(OUT, ignore_errors=True)
    tmp.rename(OUT)
    log("done", requests=portal.requests)


if __name__ == "__main__":
    main()
