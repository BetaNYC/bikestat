# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""
Download the ghost bikes in New York City from OpenStreetMap, through the public Overpass API,
for build.py's ghost-bike layer (#3).

What is asked (read 2026-12-04):
- Tagging, from the OSM wiki (https://wiki.openstreetmap.org/wiki/Tag:memorial%3Dghost_bike):
  "Add historic=memorial, together with memorial=ghost_bike"; used on nodes and areas. This
  query asks for every node and way tagged memorial=ghost_bike, whatever else it carries, and
  keeps every tag as published (name, subject, start_date, inscription, source, ...).
- Where: the City of New York, OSM relation 175905 (name "New York", official_name "City of New
  York", admin_level 5, boundary=administrative; https://www.openstreetmap.org/relation/175905).
  Overpass makes an area from a relation by adding 3600000000 to its id
  (https://wiki.openstreetmap.org/wiki/Overpass_API/Overpass_QL), so the area is 3600175905.
  The same request also returns that relation's tags, and the run stops unless official_name is
  still "City of New York", so a changed or renumbered boundary cannot pass unnoticed.
- How: one POST to https://overpass-api.de/api/interpreter with the query in the form field
  `data` (the wiki's quick start), [out:json], and `out tags center`, which gives a way the
  center of its bounding box (the wiki: "The center point is not guaranteed to lie inside the
  polygon"). The manual says JSON "only changes the form but not the content" of the answer, but
  none of the pages read show a way's `center` in JSON. This script reads it as
  center.lat / center.lon and stops if a way has no such point, so a different shape fails the
  build instead of dropping ghost bikes. On 2026-12-04 every ghost bike in NYC was a node.

Politeness (https://dev.overpass-api.de/overpass-doc/en/preface/commons.html and the wiki's
"Public Overpass API instances"): one query per build, a User-Agent that names BikeStat and its
repository, and the result cached in data/raw: a copy younger than MAX_AGE_DAYS (90, about a
quarter) is used as is, so the weekly build asks Overpass about four times a year (--force asks
again; the workflow's manual run has a refresh_osm input for that). 429 means the rate limit and 504 means the server has no room for the query
now (the manual); 502 and 503 came back on 2026-12-04 with the body "This Overpass API server is
currently at capacity ... Retry your request using exponential backoff". All four are retried after a pause that starts at 15 seconds (the manual's "resubmit the
requests after the 15 seconds") and doubles, or after Retry-After when the server sends one.
After TRIES attempts, or on any other error, the run stops: the build never ships an empty or
stale-by-accident layer.

The result is OpenStreetMap data, (c) OpenStreetMap contributors, under the Open Database License
(https://www.openstreetmap.org/copyright).

Writes data/raw/osm-ghost-bikes/overpass.json and data/raw/osm-ghost-bikes/fetch.json.

Usage: uv run pipeline/fetch_ghost_bikes.py [--force]
"""
import argparse
import datetime as dt
import json
import pathlib
import shutil
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import soda

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW = ROOT / "data/raw"
FOLDER = "osm-ghost-bikes"
ENDPOINT = "https://overpass-api.de/api/interpreter"
USER_AGENT = "BetaNYC BikeStat (https://github.com/BetaNYC/bikestat)"
NYC_RELATION = 175905
NYC_OFFICIAL_NAME = "City of New York"
AREA_OFFSET = 3600000000
QUERY = f"""[out:json][timeout:90];
rel({NYC_RELATION});
out tags;
area(id:{AREA_OFFSET + NYC_RELATION})->.nyc;
(
  node["memorial"="ghost_bike"](area.nyc);
  way["memorial"="ghost_bike"](area.nyc);
);
out tags center;
"""
# Noel, 2026-12-04: OSM data is downloaded once a quarter; the weekly build reuses the cache.
MAX_AGE_DAYS = 90
TRIES = 5
FIRST_PAUSE = 15.0
PAUSE_CAP = 300.0
RETRY_CODES = frozenset({429, 502, 503, 504})
NET_RETRY = frozenset({5, 6, 7, 18, 28, 35, 52, 55, 56})


def log(event: str, **kw) -> None:
    soda.log("fetch_ghost_bikes", event, **kw)


def post(query: str, run=subprocess.run, sleep=time.sleep) -> bytes:
    """POST the query; retry RETRY_CODES and network errors with a growing pause, stop on anything else."""
    with tempfile.TemporaryDirectory() as tmp:
        body, head = pathlib.Path(tmp) / "body", pathlib.Path(tmp) / "head"
        for attempt in range(1, TRIES + 1):
            r = run(["curl", "-sS", "--compressed", "--max-time", "180", "-H", f"User-Agent: {USER_AGENT}",
                     "--data-urlencode", f"data={query}", "-o", str(body), "-D", str(head), "-w", "%{http_code}", ENDPOINT],
                    capture_output=True, text=True, check=False)
            asked = None
            if r.returncode == 0:
                code = int((r.stdout or "0").strip() or 0)
                if code == 200:
                    return body.read_bytes()
                if code not in RETRY_CODES:
                    snippet = body.read_bytes()[:300] if body.exists() else b""
                    raise SystemExit(f"Overpass returned HTTP {code}: {snippet!r}")
                if head.exists():
                    asked = soda.retry_after(soda.parse_headers(head.read_text(errors="replace")))
                err = f"HTTP {code}"
            elif r.returncode in NET_RETRY:
                err = f"curl exit {r.returncode}: {(r.stderr or '').strip()[:200]}"
            else:
                raise SystemExit(f"Overpass: curl exit {r.returncode}: {(r.stderr or '').strip()[:300]}")
            if attempt == TRIES:
                raise SystemExit(f"giving up on Overpass after {TRIES} tries: {err}")
            pause = min(PAUSE_CAP, asked if asked is not None else FIRST_PAUSE * 2 ** (attempt - 1))
            log("retry", attempt=attempt, error=err, wait_s=round(pause, 1))
            sleep(pause)
    raise AssertionError("unreachable")


def check(doc: dict) -> list[dict]:
    """The ghost bikes in an Overpass JSON answer. Stops unless the boundary relation is NYC's
    and at least one ghost bike came back. Also stops on a top-level `remark`: not described on
    the manual pages read, so this is only a guard (an answer with one is never used)."""
    if doc.get("remark"):
        raise SystemExit(f"Overpass answered with a remark (incomplete result): {doc['remark'][:300]}")
    els = doc.get("elements")
    if not isinstance(els, list):
        raise SystemExit("Overpass answer has no elements list")
    rel = [e for e in els if e.get("type") == "relation" and e.get("id") == NYC_RELATION]
    if not rel or (rel[0].get("tags") or {}).get("official_name") != NYC_OFFICIAL_NAME:
        raise SystemExit(f"relation {NYC_RELATION} is not tagged official_name={NYC_OFFICIAL_NAME!r}; check the boundary")
    bikes = []
    for e in els:
        if e.get("type") not in ("node", "way"):
            continue
        tags = e.get("tags") or {}
        if tags.get("memorial") != "ghost_bike":
            raise SystemExit(f"{e.get('type')} {e.get('id')} is not tagged memorial=ghost_bike")
        if e["type"] == "node":
            lat, lon = e.get("lat"), e.get("lon")
        else:
            c = e.get("center") or {}
            lat, lon = c.get("lat"), c.get("lon")
        if not isinstance(lat, (int, float)) or not isinstance(lon, (int, float)):
            raise SystemExit(f"{e['type']} {e.get('id')} has no point")
        bikes.append({"osm_type": e["type"], "osm_id": int(e["id"]), "lat": float(lat), "lon": float(lon), "tags": tags})
    if not bikes:
        raise SystemExit("Overpass returned no ghost bikes in New York City; not shipping an empty layer")
    return bikes


def fetch(force: bool = False, raw: pathlib.Path = RAW, run=subprocess.run, sleep=time.sleep,
          now=lambda: dt.datetime.now(dt.UTC)) -> dict:
    folder = raw / FOLDER
    rec_path = folder / "fetch.json"
    if not force and rec_path.exists() and (folder / "overpass.json").exists():
        old = json.loads(rec_path.read_text())
        age = now() - dt.datetime.fromisoformat(old["fetched_at"])
        if old.get("query") == QUERY and age < dt.timedelta(days=MAX_AGE_DAYS):
            log("skip", reason=f"fetched {age.days} day(s) ago", ghost_bikes=old["ghost_bikes"])
            return old
    body = post(QUERY, run=run, sleep=sleep)
    doc = json.loads(body)
    bikes = check(doc)
    tmp = raw / f".{FOLDER}.tmp"
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True)
    (tmp / "overpass.json").write_bytes(body)
    osm3s = doc.get("osm3s") or {}
    rec = {"source": "OpenStreetMap via the Overpass API", "endpoint": ENDPOINT, "query": QUERY,
           "fetched_at": now().isoformat(timespec="seconds"), "osm_base": osm3s.get("timestamp_osm_base"),
           "copyright": osm3s.get("copyright"), "ghost_bikes": len(bikes),
           "nodes": sum(b["osm_type"] == "node" for b in bikes), "ways": sum(b["osm_type"] == "way" for b in bikes)}
    (tmp / "fetch.json").write_text(json.dumps(rec, indent=1) + "\n")
    shutil.rmtree(folder, ignore_errors=True)
    tmp.rename(folder)
    log("wrote", ghost_bikes=len(bikes), osm_base=rec["osm_base"])
    return rec


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--force", action="store_true", help=f"ask Overpass even if the cached copy is under {MAX_AGE_DAYS} days old")
    args = ap.parse_args()
    fetch(args.force)


if __name__ == "__main__":
    main()
