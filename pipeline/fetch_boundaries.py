# /// script
# requires-python = ">=3.11"
# dependencies = ["duckdb>=1.1,<3"]
# ///
"""
Refresh the district tables from NYC Planning's own lines on NYC Open Data, all from one
release (#82). The same datasets BetaNYC's BoardStat uses (BetaNYC/BoardStat#173, #174):

  table                 dataset     id field            what
  nyc_city_council      872g-cjhh   coundist            City Council Districts (51)
  nyc_community_board   5crt-au7u   boro_cd             Community Districts (59 + 12 Joint Interest Areas)
  nyc_neighborhood      9nt8-h7nd   ntaname             2020 Neighborhood Tabulation Areas (262)
  nyc_nypd_precinct     y76i-bdw7   precinct            Police Precincts
  nyc_senate            afns-vxeu   st_sen_dist         State Senate Districts (28, lines of 2022)
  nyc_assembly          5yfv-9hkp   assembly_district   State Assembly Districts (65)

Every dataset says "Current version: <release>" in its description (read from
/api/views/<id>.json, https://dev.socrata.com/docs/endpoints). The script stops if any of
them is on a release other than --release, so the tables never mix releases; to move to a
newer release, rerun with --release set to it. NYC Planning publishes these clipped to the
shoreline (the Senate and Assembly descriptions say so; the others are DCP's clipped files).

Copied from Crash Mapper (BetaNYC/crash-mapper-nyc pipeline/fetch_boundaries.py, #82); HTTP now
goes through soda.py. Neighborhoods keep their name as the identifier (text). 2020 NTA names are
unique (checked here).

Writes data/reference/boundaries_wkb/<table>.csv in the shape build.py reads (the_geom as hex
WKB in WGS 84, cartodb_id, identifier) and boundaries.json (dataset, release, rowsUpdatedAt,
count). The portal's GeoJSON is already WGS 84 at full precision; nothing in the lines is
changed. Congress (j3u5-usz2) is not fetched: BikeStat has no congressional filter.

Polite to the portal: see soda.py.

Usage: uv run pipeline/fetch_boundaries.py [--release 26c]
"""
import argparse
import datetime as dt
import json
import pathlib
import re
import sys
import tempfile

import duckdb

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import soda

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "data/reference/boundaries_wkb"
PORTAL = soda.PORTAL
RELEASE = "26c"

# table: (dataset id, id field, words the dataset's name must contain, numeric id?)
LAYERS = {
    "nyc_city_council": ("872g-cjhh", "coundist", "City Council Districts", True),
    "nyc_community_board": ("5crt-au7u", "boro_cd", "Community Districts", True),
    "nyc_neighborhood": ("9nt8-h7nd", "ntaname", "Neighborhood Tabulation Areas", False),
    "nyc_nypd_precinct": ("y76i-bdw7", "precinct", "Police Precincts", True),
    "nyc_senate": ("afns-vxeu", "st_sen_dist", "State Senate Districts", True),
    "nyc_assembly": ("5yfv-9hkp", "assembly_district", "State Assembly Districts", True),
}

def log(event: str, **kw) -> None:
    soda.log("fetch_boundaries", event, **kw)


def release_of(meta: dict) -> str | None:
    """'Current version: 26c' in the dataset's description."""
    m = re.search(r"Current version:\s*(\d{2}[a-z])\b", meta.get("description") or "", re.IGNORECASE)
    return m.group(1).lower() if m else None


def check_meta(table: str, meta: dict, want: str) -> str:
    ds, field, name, _ = LAYERS[table]
    fields = {c.get("fieldName") for c in meta.get("columns", [])}
    if field not in fields or "the_geom" not in fields:
        raise SystemExit(f"{ds} ({meta.get('name')!r}) has no {field!r} or the_geom; read its data dictionary before trusting it")
    if name.lower() not in (meta.get("name") or "").lower():
        raise SystemExit(f"{ds} is now named {meta.get('name')!r}, expected {name!r}; check the portal")
    rel = release_of(meta)
    if rel != want:
        raise SystemExit(f"{ds} ({name}) is on release {rel!r}, not {want!r}. Rerun with --release {rel} "
                         "only once every layer is on it, so the tables never mix releases.")
    return rel


def write_table(con: duckdb.DuckDBPyConnection, table: str, geojson: pathlib.Path) -> dict:
    ds, field, _, numeric = LAYERS[table]
    ident = f'CAST(CAST("{field}" AS INTEGER) AS VARCHAR)' if numeric else f'trim("{field}")'
    order = f'CAST("{field}" AS INTEGER)' if numeric else f'trim("{field}")'
    con.execute(f"CREATE OR REPLACE TABLE t AS SELECT {ident} AS identifier, {order} AS o, geom FROM ST_Read('{geojson}')")
    n, ids, empty, bad = con.execute(
        "SELECT count(*), count(DISTINCT identifier), count(*) FILTER (WHERE geom IS NULL OR ST_IsEmpty(geom)),"
        " count(*) FILTER (WHERE identifier IS NULL OR identifier = '') FROM t").fetchone()
    if n == 0 or empty or bad:
        raise SystemExit(f"{ds}: {n} features, {empty} without a shape, {bad} without an id; not writing {table}")
    if ids != n:
        raise SystemExit(f"{ds}: {n} features but {ids} distinct {field}; one row per district was expected")
    out = OUT / f"{table}.csv"
    con.execute(f"""
      COPY (SELECT ST_AsHEXWKB(geom) AS the_geom,
                   CAST(row_number() OVER (ORDER BY o) AS INTEGER) AS cartodb_id, identifier
            FROM t ORDER BY cartodb_id) TO '{out}' (HEADER, DELIMITER ',')""")
    return {"features": n}


BORO_PREFIX = {"MN": 1, "BX": 2, "BK": 3, "QN": 4, "SI": 5}
JIA_RE = re.compile(r"^([A-Z]{2})\d{2} (.+) \(JIA (\d{2}) (Approximation|Equivalent)\)$")


def jia_names(con: duckdb.DuckDBPyConnection, geojson: pathlib.Path) -> dict:
    """Names of the Joint Interest Areas (parks, airports: community district numbers above 18),
    from NYC Planning's own Community District Tabulation Area names in the NTA layer, e.g.
    'MN64 Central Park (JIA 64 Equivalent)' -> {'164': {'name': 'Central Park', ...}}. The
    community district layer (5crt-au7u) has no name field. 'Approximation' means the CDTA's
    tract-built shape is close to, not the same as, the JIA."""
    out = {}
    for cdta, name in con.execute(f"SELECT DISTINCT cdta2020, cdtaname FROM ST_Read('{geojson}')").fetchall():
        m = JIA_RE.match((name or "").strip())
        if m and m.group(1) in BORO_PREFIX:
            out[str(BORO_PREFIX[m.group(1)] * 100 + int(m.group(3)))] = {
                "name": m.group(2), "cdta": cdta, "match": m.group(4).lower()}
    if not out:
        raise SystemExit("9nt8-h7nd: no 'JIA nn' names in cdtaname; read the data dictionary before trusting it")
    return dict(sorted(out.items()))


def nta_boroughs(con: duckdb.DuckDBPyConnection, geojson: pathlib.Path) -> dict:
    """Each 2020 NTA name's borough, from the layer's own `boroname` field ("Borough Name." in
    9nt8-h7nd's column metadata, read 2026-12-04 from /api/views/9nt8-h7nd.json). The site shows
    neighborhoods as "Name (Borough)", as Crash Mapper does; the name stays the identifier."""
    rows = con.execute(f"SELECT DISTINCT ntaname, boroname FROM ST_Read('{geojson}')").fetchall()
    out: dict[str, str] = {}
    for name, boro in rows:
        name, boro = (name or "").strip(), (boro or "").strip()
        if not name or not boro:
            raise SystemExit(f"9nt8-h7nd: an NTA without a name or boroname ({name!r}, {boro!r})")
        if out.get(name, boro) != boro:
            raise SystemExit(f"9nt8-h7nd: NTA name {name!r} in two boroughs; names are not unique")
        out[name] = boro
    return dict(sorted(out.items()))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--release", default=RELEASE, help=f"NYC Planning release every layer must be on (default {RELEASE})")
    args = ap.parse_args()
    want = args.release.lower()
    token = soda.token_from_env()
    log("start", release=want, app_token="set" if token else "unset")
    portal = soda.Portal(token, "fetch_boundaries")

    # Every layer's metadata first, so a mixed release stops the run before anything is written.
    metas = {t: json.loads(portal.get(f"/api/views/{LAYERS[t][0]}.json")) for t in LAYERS}
    for t, m in metas.items():
        check_meta(t, m, want)

    con = duckdb.connect()
    con.execute("INSTALL spatial; LOAD spatial;")
    record = {"release": want, "publisher": "NYC Department of City Planning, on NYC Open Data",
              "fetched": dt.date.today().isoformat(), "layers": {}}
    with tempfile.TemporaryDirectory() as tmp:
        for t, (ds, field, name, _) in LAYERS.items():
            gj = pathlib.Path(tmp) / f"{ds}.geojson"
            body = portal.get(f"/resource/{ds}.geojson?$limit=5000")
            doc = json.loads(body)
            if doc.get("type") != "FeatureCollection" or not doc.get("features"):
                raise SystemExit(f"{ds} did not return a GeoJSON FeatureCollection")
            gj.write_bytes(body)
            info = write_table(con, t, gj)
            if t == "nyc_neighborhood":
                record["jia_names"] = jia_names(con, gj)
                record["nta_boroughs"] = nta_boroughs(con, gj)
            meta = metas[t]
            record["layers"][t] = {
                "dataset": ds, "name": meta["name"], "id_field": field,
                "url": f"{PORTAL}/d/{ds}",
                "rowsUpdatedAt": dt.datetime.fromtimestamp(meta["rowsUpdatedAt"], dt.UTC).isoformat(timespec="seconds"),
                **info,
            }
            log("wrote", table=t, dataset=ds, features=info["features"])
    ids = {r[0] for r in con.execute(
        f"SELECT identifier FROM read_csv('{OUT / 'nyc_community_board.csv'}', all_varchar=true)"
        " WHERE CAST(identifier AS INTEGER) % 100 > 18").fetchall()}
    unnamed = sorted(ids - set(record.get("jia_names", {})))
    if unnamed:  # not fatal: the site falls back to the number
        log("jia_without_name", ids=unnamed)
    (OUT / "boundaries.json").write_text(json.dumps(record, indent=1) + "\n")
    log("done", release=want, tables=len(LAYERS))


if __name__ == "__main__":
    main()
