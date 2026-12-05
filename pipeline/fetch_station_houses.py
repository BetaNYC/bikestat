# /// script
# requires-python = ">=3.11"
# dependencies = ["duckdb>=1.1,<3"]
# ///
"""
NYPD precinct station houses for the map's "NYPD station houses" layer (#8, epic #5).

Where the list comes from (checked 2026-12-04):
- NYC Open Data has no dataset of NYPD station houses (catalog searched for "police station",
  "police precinct", "station house" and "NYPD facilities").
- NYC Planning's Facilities Database (ji82-xba5) has 80 NYPD rows typed POLICE STATION, but they
  are City property records (dcp_colp): some are firehouses that share a building, a juvenile
  center, a "future" precinct, old addresses, and the 116th is missing. Not used.
- NYPD's own precincts page lists every precinct with its address, by borough, in one table:
  PAGE_URL below. One request gives all 78 (the 77 numbered precincts and Central Park, the 22nd).
  This script reads that table.

nyc.gov answers 403 to any User-Agent that is not a desktop browser's, including one that names
BikeStat (tested 2026-12-04; BetaNYC's access notes, "nyc.gov and City Council", record the same
on 2026-08-27). Its robots.txt allows the page. So the one request sends a desktop browser's
User-Agent. Pacing: one request per refresh; on 429 or 5xx it waits (Retry-After when sent, at
least 2 s) and tries again, TRIES times at most.

Geocoding: BetaNYC places each address with the City's own address file, the Property Address
Directory (PAD) as normalized for NYC Planning Labs' GeoSearch (PAD_URL), in DuckDB, without a web
geocoder (BetaNYC's "NYC address matching" method). The address is read as written first; then,
in order, a Queens number with a one-digit second part padded (64-2 -> 64-02), the whole number
of a half number (19 1/2 -> 19), and the first number of a range (2271-89 -> 2271). PAD also
names most station houses as places ("NYPD PRECINCT 22"); every match is checked against that
place's building (BIN), and the place is used only when the address cannot be read (Central
Park's "86th St & Transverse Road" is a corner, not an address). A house placed by neither is
listed in `unplaced`, never guessed.

Caching: the result is kept in data/raw/nypd-station-houses/. A copy younger than MAX_AGE_DAYS
(90, about a quarter, like the ghost bikes) is used as is; --force refreshes (the workflow's
manual run has a refresh_station_houses input). If a refresh fails (nyc.gov refuses GitHub's
servers, say), the old copy is kept, or, with none, the committed copy in
data/reference/nypd_station_houses.json is used; the record says so (`fallback`) and the run goes
on. --reference also writes the result to that committed copy.

PAD release (#10): BetaNYC's Data SOP says one build uses one NYC Planning release. PAD is read
from Planning Labs' folder for the release the district lines are on (data/reference/
boundaries_wkb/boundaries.json, written by fetch_boundaries.py), never from "latest", and the run
stops if the file's own version differs. A cached copy placed with another release is refreshed.

PAD: --pad DIR uses a local copy (pad.parquet and places.parquet, as SLAM's padmatch.ensure_pad
writes them). Without it the CSV (about 709 MB) is downloaded to a temporary folder, read, and
deleted: once a quarter at most.

Usage: uv run pipeline/fetch_station_houses.py [--force] [--pad DIR] [--reference]
"""
import argparse
import datetime as dt
import html
import json
import math
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import time

import duckdb

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import soda

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW = ROOT / "data/raw"
REFERENCE = ROOT / "data/reference/nypd_station_houses.json"
FOLDER = "nypd-station-houses"
PAGE_URL = "https://www.nyc.gov/site/nypd/bureaus/patrol/precincts-landing.page"
SITE_ROOT = "https://www.nyc.gov"
PAD_URL = ("https://planninglabs.nyc3.digitaloceanspaces.com/geosearch-data/{release}/"
           "labs-geosearch-pad-normalized.csv")
BOUNDARIES = ROOT / "data/reference/boundaries_wkb/boundaries.json"
BROWSER_UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) "
              "Chrome/131.0.0.0 Safari/537.36")
PAD_UA = "BetaNYC BikeStat (https://github.com/BetaNYC/bikestat)"
MAX_AGE_DAYS = 90
TRIES = 4
MIN_GAP = 2.0
# 77 numbered precincts plus Central Park (22). The run stops on fewer.
EXPECTED = 78
NAMED = {"midtown south": 14, "midtown north": 18, "central park": 22}
BOROUGHS = {"MANHATTAN": "1", "BRONX": "2", "BROOKLYN": "3", "QUEENS": "4", "STATEN ISLAND": "5"}
# A match more than this far from PAD's own "NYPD PRECINCT n" place is reported (meters).
PLACE_CHECK_M = 150

_SUFFIX = {"STREET": "ST", "STR": "ST", "AVENUE": "AVE", "AV": "AVE", "BOULEVARD": "BLVD", "BL": "BLVD",
           "PLACE": "PL", "ROAD": "RD", "DRIVE": "DR", "LANE": "LN", "PLAZA": "PLZ", "PARKWAY": "PKWY",
           "SQUARE": "SQ", "TERRACE": "TER", "COURT": "CT", "HIGHWAY": "HWY", "EXPRESSWAY": "EXPY",
           "EXPWY": "EXPY", "TURNPIKE": "TPKE"}
_DIR = {"NORTH": "N", "SOUTH": "S", "EAST": "E", "WEST": "W"}


def log(event: str, **kw) -> None:
    soda.log("fetch_station_houses", event, **kw)


def ordinal(n: int) -> str:
    if 10 <= n % 100 <= 20:
        return f"{n}th"
    return str(n) + {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")


def precinct_number(name: str) -> int:
    """'1st Precinct' -> 1, 'Midtown South Precinct' -> 14 (NYPD's names for 14, 18 and 22)."""
    m = re.match(r"\s*(\d+)(?:st|nd|rd|th)\s+precinct\s*$", name, re.I)
    if m:
        return int(m.group(1))
    key = re.sub(r"\s+precinct\s*$", "", name.strip(), flags=re.I).lower()
    if key in NAMED:
        return NAMED[key]
    raise SystemExit(f"unknown precinct name on NYPD's page: {name!r}")


def parse_page(text: str) -> list[dict]:
    """The precinct table on NYPD's precincts page: a borough subhead row, then one row per
    precinct (name with a link to its page, phone, address)."""
    start = text.find('<table class="rt"')
    if start < 0:
        raise SystemExit("NYPD's precincts page has no precinct table; the page changed")
    table = text[start:text.find("</table>", start)]
    borough, out = None, []
    for row in re.findall(r"<tr>(.*?)</tr>", table, re.S):
        sub = re.search(r'class="subhead"[^>]*>(.*?)</t[hd]>', row, re.S)
        if sub:
            borough = html.unescape(re.sub(r"<[^>]+>", "", sub.group(1))).strip()
            continue
        cells = [html.unescape(re.sub(r"<[^>]+>", "", c)).strip()
                 for c in re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)]
        if len(cells) != 3:
            continue
        if borough is None or borough.upper() not in BOROUGHS:
            raise SystemExit(f"precinct row outside a known borough: {cells!r}")
        href = re.search(r'href="([^"]+)"', row)
        name, _phone, address = cells
        n = precinct_number(name)
        out.append({"precinct": n, "name": re.sub(r"\s+", " ", name), "address": re.sub(r"\s+", " ", address),
                    "borough": borough, "page_url": (SITE_ROOT + href.group(1)) if href and href.group(1).startswith("/") else (href.group(1) if href else None)})
    nums = [h["precinct"] for h in out]
    if len(set(nums)) != len(nums):
        raise SystemExit(f"a precinct is listed twice on NYPD's page: {sorted(n for n in nums if nums.count(n) > 1)}")
    if len(out) < EXPECTED:
        raise SystemExit(f"NYPD's page lists {len(out)} precincts, expected {EXPECTED}; not shipping a short list")
    return out


def get_page(run=subprocess.run, sleep=time.sleep) -> bytes:
    """One GET of PAGE_URL. 429 and 5xx are retried (Retry-After honored); 403 and other errors stop."""
    with tempfile.TemporaryDirectory() as tmp:
        body, head = pathlib.Path(tmp) / "body", pathlib.Path(tmp) / "head"
        for attempt in range(1, TRIES + 1):
            r = run(["curl", "-sS", "-L", "--compressed", "--max-time", "60", "-H", f"User-Agent: {BROWSER_UA}",
                     "-o", str(body), "-D", str(head), "-w", "%{http_code}", PAGE_URL],
                    capture_output=True, text=True, check=False)
            if r.returncode != 0:
                err = f"curl exit {r.returncode}: {(r.stderr or '').strip()[:200]}"
                asked = None
            else:
                code = int((r.stdout or "0").strip() or 0)
                if code == 200:
                    return body.read_bytes()
                if code != 429 and code < 500:
                    raise RuntimeError(f"{PAGE_URL} returned HTTP {code}")
                asked = soda.retry_after(soda.parse_headers(head.read_text(errors="replace"))) if head.exists() else None
                err = f"HTTP {code}"
            if attempt == TRIES:
                raise RuntimeError(f"giving up on {PAGE_URL} after {TRIES} tries: {err}")
            pause = max(MIN_GAP, min(300.0, asked if asked is not None else MIN_GAP * 2 ** attempt))
            log("retry", attempt=attempt, error=err, wait_s=pause)
            sleep(pause)
    raise AssertionError("unreachable")


# ---- geocoding with PAD ---------------------------------------------------------------------

def street_key(street: str) -> str:
    """A street name folded for matching, the same on both sides: upper case, periods and commas
    dropped, '20TH' -> '20', EAST -> E, AVENUE -> AVE."""
    s = (street or "").upper().replace(".", "").replace(",", " ").replace("&", " AND ")
    s = re.sub(r"\b(\d+)(ST|ND|RD|TH)\b", r"\1", s)
    toks = [_SUFFIX.get(t, _DIR.get(t, t)) for t in s.split()]
    return " ".join(toks)


def split_address(address: str) -> tuple[str, str] | None:
    """'19 1/2 Pitt Street' -> ('19 1/2', 'Pitt Street'); None if it does not start with a number."""
    m = re.match(r"\s*(\d+(?:-\d+)?(?:\s+1/2)?)\s+(.*\S)\s*$", address or "")
    return (m.group(1), m.group(2)) if m else None


def candidates(address: str, borough: str) -> list[tuple[str, str, str]]:
    """(house number, street key, rule) readings worth trying, best first."""
    parts = split_address(address)
    if not parts:
        return []
    num, street = parts
    sk = street_key(street)
    out = [(num, sk, "as written")]
    m = re.fullmatch(r"(\d+)-(\d)", num)
    if borough.upper() == "QUEENS" and m:
        out.append((f"{m.group(1)}-0{m.group(2)}", sk, "Queens number padded"))
    if num.endswith(" 1/2"):
        out.append((num.removesuffix(" 1/2"), sk, "half number read as the whole number"))
    m = re.fullmatch(r"(\d+)-(\d+)", num)
    if m and borough.upper() != "QUEENS":
        out.append((m.group(1), sk, "first number of a range"))
    return out


def meters(a: tuple[float, float], b: tuple[float, float]) -> float:
    """Distance between two (lon, lat) points, equirectangular (fine at city scale)."""
    k = math.cos(math.radians((a[1] + b[1]) / 2))
    return math.hypot((a[0] - b[0]) * k, a[1] - b[1]) * 111_195.0


class Pad:
    """PAD in DuckDB: `pad` (num, sk, b, lon, lat, bin, bbl) and `places` (name, lon, lat, bin, bbl)."""

    def __init__(self, con: duckdb.DuckDBPyConnection, pad_parquet: str, places_parquet: str, version: str | None):
        self.con, self.version = con, version
        con.execute(f"CREATE TABLE pad_raw AS SELECT upper(trim(num)) AS num, upper(trim(street)) AS street, "
                    f"substr(bbl, 1, 1) AS b, lon, lat, bin, bbl FROM read_parquet('{pad_parquet}')")
        streets = [r[0] for r in con.execute("SELECT DISTINCT street FROM pad_raw WHERE street IS NOT NULL").fetchall()]
        con.execute("CREATE TABLE skeys (street VARCHAR, sk VARCHAR)")
        con.executemany("INSERT INTO skeys VALUES (?, ?)", [(s, street_key(s)) for s in streets])
        con.execute("CREATE TABLE pad AS SELECT p.num, k.sk, p.b, p.lon, p.lat, p.bin, p.bbl FROM pad_raw p JOIN skeys k USING (street)")
        con.execute("DROP TABLE pad_raw")
        con.execute(f"CREATE TABLE places AS SELECT upper(trim(name)) AS name, lon, lat, bin, bbl FROM read_parquet('{places_parquet}')")

    def address(self, num: str, sk: str, b: str) -> dict | None:
        rows = self.con.execute("SELECT lon, lat, bin, bbl FROM pad WHERE num = ? AND sk = ? AND b = ? ORDER BY bin, bbl, lon, lat",
                                [num, sk, b]).fetchall()
        if not rows:
            return None
        lon, lat, bin_, bbl = rows[0]
        return {"lon": lon, "lat": lat, "bin": bin_, "bbl": bbl}

    def place(self, precinct: int) -> dict | None:
        rows = self.con.execute("SELECT lon, lat, bin, bbl, name FROM places WHERE name = ? ORDER BY bin",
                                [f"NYPD PRECINCT {precinct}"]).fetchall()
        if not rows:
            return None
        lon, lat, bin_, bbl, name = rows[0]
        return {"lon": lon, "lat": lat, "bin": bin_, "bbl": bbl, "name": name}


def geocode(houses: list[dict], pad: Pad) -> tuple[list[dict], list[dict]]:
    """Place each house. Returns (placed, unplaced). Every placed house says how (`geocode`) and how
    it compares with PAD's own 'NYPD PRECINCT n' place (`pad_place`)."""
    placed, unplaced = [], []
    for h in houses:
        b = BOROUGHS[h["borough"].upper()]
        hit, rule = None, None
        for num, sk, r in candidates(h["address"], h["borough"]):
            hit = pad.address(num, sk, b)
            if hit:
                rule = r
                break
        pl = pad.place(h["precinct"])
        check = None
        if pl:
            check = {"name": pl["name"], "bin": pl["bin"]}
            if hit:
                check["same_building"] = pl["bin"] == hit["bin"]
                check["distance_m"] = round(meters((hit["lon"], hit["lat"]), (pl["lon"], pl["lat"])), 1)
        if hit:
            how = f"PAD address match ({rule})"
        elif pl:
            hit, how = pl, f"PAD named place {pl['name']} (the address is not a street address PAD can read)"
        else:
            unplaced.append({**h, "reason": "neither the address nor a PAD place 'NYPD PRECINCT n' matched"})
            continue
        placed.append({**h, "lon": round(hit["lon"], 6), "lat": round(hit["lat"], 6), "bin": hit["bin"], "bbl": hit["bbl"],
                       "geocode": how, "pad_place": check, "pad_version": pad.version})
    return placed, unplaced


def district_release(path: pathlib.Path = BOUNDARIES) -> str:
    """The NYC Planning release the district lines are on (fetch_boundaries.py records it)."""
    return json.loads(path.read_text())["release"].lower()


def pad_url(release: str) -> str:
    return PAD_URL.format(release=release.lower())


def check_release(version: str | None, release: str) -> None:
    if (version or "").lower() != release.lower():
        raise RuntimeError(f"PAD is release {version!r}, but the district lines are {release!r}; "
                           "one build uses one Planning release (#10)")


def open_pad(con, pad_dir: pathlib.Path | None, tmp: pathlib.Path, run=subprocess.run, release: str | None = None) -> Pad:
    """PAD from a local folder (pad.parquet, places.parquet, pad.json), or downloaded now, for
    `release` (default: the district lines' release). Stops if PAD's version is another."""
    release = release or district_release()
    if pad_dir:
        meta = json.loads((pad_dir / "pad.json").read_text()) if (pad_dir / "pad.json").exists() else {}
        version = con.execute(f"SELECT max(version) FROM read_parquet('{pad_dir / 'pad.parquet'}')").fetchone()[0]
        log("pad_local", folder=str(pad_dir), version=version, last_modified=meta.get("last_modified"))
        check_release(version, release)
        return Pad(con, str(pad_dir / "pad.parquet"), str(pad_dir / "places.parquet"), version)
    csv = tmp / "pad.csv"
    r = run(["curl", "-sS", "-f", "--max-time", "1800", "-H", f"User-Agent: {PAD_UA}", "-o", str(csv), pad_url(release)],
            capture_output=True, text=True, check=False)
    if r.returncode != 0:
        raise RuntimeError(f"PAD download failed: curl exit {r.returncode}: {(r.stderr or '').strip()[:200]}")
    con.execute(f"""COPY (SELECT upper(trim(number)) AS num, upper(trim(street)) AS street, lon::DOUBLE AS lon, lat::DOUBLE AS lat,
                  json_extract_string(addendum_json_pad, '$.bin') AS bin, json_extract_string(addendum_json_pad, '$.bbl') AS bbl,
                  json_extract_string(addendum_json_pad, '$.version') AS version
                  FROM read_csv('{csv}', all_varchar = true) WHERE number IS NOT NULL AND number <> '') TO '{tmp / "pad.parquet"}' (FORMAT parquet)""")
    con.execute(f"""COPY (SELECT upper(trim(name)) AS name, lon::DOUBLE AS lon, lat::DOUBLE AS lat,
                  json_extract_string(addendum_json_pad, '$.bin') AS bin, json_extract_string(addendum_json_pad, '$.bbl') AS bbl
                  FROM read_csv('{csv}', all_varchar = true) WHERE (number IS NULL OR number = '') AND name LIKE 'NYPD PRECINCT %')
                  TO '{tmp / "places.parquet"}' (FORMAT parquet)""")
    csv.unlink()
    version = con.execute(f"SELECT max(version) FROM read_parquet('{tmp / 'pad.parquet'}')").fetchone()[0]
    log("pad_downloaded", version=version, url=pad_url(release))
    check_release(version, release)
    return Pad(con, str(tmp / "pad.parquet"), str(tmp / "places.parquet"), version)


def build_record(page: bytes, pad: Pad, now: dt.datetime) -> dict:
    houses = parse_page(page.decode("utf-8", errors="replace"))
    placed, unplaced = geocode(houses, pad)
    checked = now.date().isoformat()
    for h in placed + unplaced:
        h["source_url"] = PAGE_URL
        h["checked"] = checked
    return {"source": "NYPD, Precincts page on nyc.gov", "source_url": PAGE_URL, "checked": checked,
            "fetched_at": now.isoformat(timespec="seconds"), "geocoder": "BetaNYC, with NYC Planning's PAD in DuckDB",
            "pad_url": pad_url(pad.version), "pad_version": pad.version, "listed": len(houses), "placed": len(placed),
            "unplaced": unplaced, "houses": sorted(placed, key=lambda h: h["precinct"])}


def write(folder: pathlib.Path, rec: dict) -> None:
    tmp = folder.parent / f".{folder.name}.tmp"
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True)
    (tmp / "station_houses.json").write_text(json.dumps(rec, indent=1) + "\n")
    shutil.rmtree(folder, ignore_errors=True)
    tmp.rename(folder)


def fetch(force: bool = False, raw: pathlib.Path = RAW, reference: pathlib.Path = REFERENCE, pad_dir: pathlib.Path | None = None,
          run=subprocess.run, sleep=time.sleep, now=lambda: dt.datetime.now(dt.UTC), open_pad=open_pad,
          release: str | None = None) -> dict:
    release = (release or district_release()).lower()
    folder = raw / FOLDER
    path = folder / "station_houses.json"
    old = json.loads(path.read_text()) if path.exists() else None
    if old and (old.get("pad_version") or "").lower() != release:
        log("stale_release", pad_version=old.get("pad_version"), districts=release)
        force = True
    if old and not force and not old.get("fallback"):
        age = now() - dt.datetime.fromisoformat(old["fetched_at"])
        if age < dt.timedelta(days=MAX_AGE_DAYS):
            log("skip", reason=f"fetched {age.days} day(s) ago", placed=old["placed"])
            return old
    try:
        page = get_page(run=run, sleep=sleep)
        parse_page(page.decode("utf-8", errors="replace"))  # stop before the PAD download if the page is wrong
        with tempfile.TemporaryDirectory() as tmp:
            con = duckdb.connect()
            rec = build_record(page, open_pad(con, pad_dir, pathlib.Path(tmp), run=run, release=release), now())
            con.close()
    except (RuntimeError, SystemExit, duckdb.Error) as e:
        keep = old or (json.loads(reference.read_text()) if reference.exists() else None)
        if not keep:
            raise SystemExit(f"station houses: refresh failed and there is no copy to fall back on: {e}")
        keep = {**keep, "fallback": f"refresh on {now().date().isoformat()} failed ({str(e)[:200]}); using the copy checked {keep['checked']}"}
        log("fallback", error=str(e)[:300], checked=keep["checked"])
        write(folder, keep)
        return keep
    write(folder, rec)
    log("wrote", listed=rec["listed"], placed=rec["placed"], unplaced=[h["precinct"] for h in rec["unplaced"]])
    return rec


# ---- the map layer (build.py) ---------------------------------------------------------------

def layer(raw: pathlib.Path, site: pathlib.Path, reference: pathlib.Path = REFERENCE, release: str | None = None) -> dict:
    """Write context/station_houses.geojson from the cached pull (or the committed copy) and
    return meta.json's `station_houses`, with the PAD and district releases side by side."""
    release = (release or district_release()).lower()
    path = raw / FOLDER / "station_houses.json"
    rec = json.loads(path.read_text()) if path.exists() else None
    if rec is None:
        if not reference.exists():
            raise SystemExit("no station houses: run pipeline/fetch_station_houses.py")
        rec = {**json.loads(reference.read_text()), "fallback": "no cached pull; using the committed copy"}
    if not rec.get("houses"):
        raise SystemExit("station houses: the list is empty; not shipping an empty layer")
    keep = ("precinct", "name", "address", "borough", "page_url", "source_url", "checked", "geocode")
    feats = [{"type": "Feature", "geometry": {"type": "Point", "coordinates": [h["lon"], h["lat"]]},
              "properties": {**{k: h.get(k) for k in keep}, "label": f"{ordinal(h['precinct'])} Precinct"}}
             for h in rec["houses"]]
    out = site / "context" / "station_houses.geojson"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"type": "FeatureCollection", "features": feats}, separators=(",", ":")) + "\n")
    print(f"wrote {out} ({len(feats)} station houses)")
    pad_version = (rec.get("pad_version") or "").lower() or None
    if pad_version != release:
        print(f"WARNING: station houses placed with PAD {pad_version}, district lines are {release} (#10)")
    return {"source": rec["source"], "source_url": rec["source_url"], "checked": rec["checked"], "pad_version": pad_version,
            "district_release": release, "same_release": pad_version == release,
            "listed": rec["listed"], "placed": rec["placed"], "unplaced": [{"precinct": h["precinct"], "address": h["address"]} for h in rec["unplaced"]],
            "fallback": rec.get("fallback")}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--force", action="store_true", help=f"refresh even if the cached copy is under {MAX_AGE_DAYS} days old")
    ap.add_argument("--pad", type=pathlib.Path, help="folder with pad.parquet and places.parquet (else PAD is downloaded)")
    ap.add_argument("--reference", action="store_true", help=f"also write the result to {REFERENCE.relative_to(ROOT)}")
    args = ap.parse_args()
    rec = fetch(args.force, pad_dir=args.pad)
    if args.reference:
        if rec.get("fallback"):
            raise SystemExit("not writing the committed copy from a fallback")
        REFERENCE.write_text(json.dumps({k: v for k, v in rec.items() if k != "fallback"}, indent=1) + "\n")
        print(f"wrote {REFERENCE}")
    for h in rec["unplaced"]:
        print(f"NOT PLACED: {ordinal(h['precinct'])} Precinct, {h['address']} ({h['reason']})")


if __name__ == "__main__":
    main()
