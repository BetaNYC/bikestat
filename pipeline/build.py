# /// script
# requires-python = ">=3.11"
# dependencies = ["duckdb>=1.1,<3"]
# ///
"""
Build BikeStat's data files from the raw downloads.

Inputs
  data/raw/57p3-pdcj/part-*.csv      summonses, year to date (fetch_summons.py)
  data/raw/summons-kept/<year>/      our last whole copy of a year that NYPD's files do not have, or hardly, now
                                     (fetch_summons.py)
  data/raw/bme5-7ty4/part-*.csv      summonses, 2018 to last year (optional: without it, YTD only)
  data/raw/mzxg-pwib/*.geojson       NYC DOT bike routes, Current and Retired (fetch_routes.py)
  data/reference/boundaries_wkb/     NYC Planning district lines, release 26c (fetch_boundaries.py)

Output (site/static/data/, published with the site, never committed)
  packed/*.bin             what the map loads: summonses by year (pack_summons.py) and bike routes
                           (pack_routes.py), the same facts as the files below in far fewer bytes
  summons/<year>.parquet   one row per summons; every field NYPD publishes except the plate number
                           and plate state, plus the districts each point falls in
  summons/<year>.csv       the fields of the CSV download, read only when someone presses the button
  summons/<year>.bin       for a page of BikeStat 1.1 that is still open; 2.0 does not read it (#45)
  meta.json                dates, counts, codes, sources, what BetaNYC changed
  boundaries/<type>.geojson district outlines for the map (simplified for drawing only)
  routes/current.geojson, routes/retired.geojson   bike routes, fewer fields and lighter lines
  context/cyclist_deaths.geojson, context/ghost_bikes.geojson   the context layers (context.py)
  context/station_houses.geojson   NYPD precinct station houses (fetch_station_houses.py, #8)

What BetaNYC changes, in order (also written to meta.json `modified` for the About text):
  1. Only veh_category BIKE, EBIKE, ESCOOTER, DBIKE, MOPED (filtered on the portal).
  2. reg_plate_num and reg_state_cd are never downloaded (fetch_summons.py) and, as a second
     guard, this script stops if its input has any column that is not in fetch_summons.COLUMNS.
  3. Each year comes whole from one place (choose_years): the historic dataset if it has that year, else the
     year-to-date one, else our last copy. A summons (evnt_key) is counted once.
  4. Points outside New York City's box, or at 0/0, are kept as rows but not mapped.
  5. Each mapped point is placed in NYC Planning's 26c districts (community district, council,
     Assembly, Senate, NTA, police precinct). Socrata's computed region columns are not used.
"""
import argparse
import hashlib
import json
import os
import pathlib
import shutil
import sys

import duckdb

import context
import fetch_station_houses
import fetch_summons
import pack_routes
import pack_summons

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW = ROOT / "data/raw"
REF = ROOT / "data/reference/boundaries_wkb"
SITE = ROOT / "site/static/data"

YTD, HIST, ROUTES = "57p3-pdcj", "bme5-7ty4", "mzxg-pwib"
CATEGORIES = ("BIKE", "EBIKE", "ESCOOTER", "DBIKE", "MOPED")
PLATES = ("reg_plate_num", "reg_state_cd")
# New York City's extent with a margin (WGS 84). NYPD codes some summonses with no place at 0/0.
NYC_BOX = (-74.30, 40.45, -73.65, 40.95)

BOUNDARIES = {
    # column : (boundary table, SQL cast of identifier)
    "community_board": ("nyc_community_board", "CAST(identifier AS INTEGER)"),
    "city_council": ("nyc_city_council", "CAST(identifier AS INTEGER)"),
    "assembly": ("nyc_assembly", "CAST(identifier AS INTEGER)"),
    "senate": ("nyc_senate", "CAST(identifier AS INTEGER)"),
    "neighborhood": ("nyc_neighborhood", "CAST(identifier AS VARCHAR)"),
    "nypd_precinct": ("nyc_nypd_precinct", "CAST(identifier AS INTEGER)"),
}

# The fields the map's legend and route popup use (site/src/routes/+page.svelte routePopup).
ROUTE_PROPS = ["street", "fromstreet", "tostreet", "facilitycl", "ft_facilit", "tf_facilit", "instdate", "ret_date",
               "grnwy", "gwsystem"]
# Line simplification for the route files, in degrees (about 1 m in NYC). Changes the drawing only.
ROUTE_TOLERANCE = 0.00001


def assign_sql(points: str, tbl: str, cast: str, key: str = "evnt_key") -> str:
    """One district per point (key, v): inside a polygon first, then on its line; on a tie
    the lowest cartodb_id. From Crash Mapper's build.py (assign_sql), keyed on evnt_key (the
    context layers key on their own ids)."""
    return f"""
        SELECT c.{key},
          arg_min({cast}, [CASE WHEN ST_Within(c.geom, t.geom) THEN 0 ELSE 1 END, t.cartodb_id]) AS v
        FROM {points} c JOIN {tbl} t ON ST_Intersects(c.geom, t.geom) GROUP BY 1"""


def place(con: duckdb.DuckDBPyConnection, points: str, key: str) -> str:
    """Put the points of table `points` (columns `key` and `geom`, a POINT or NULL) in the same
    26c districts as the summonses, with the same rule (assign_sql). Returns the name of a table
    with `key` and one column per district type (NULL where a point is in none). The boundary
    tables must be loaded (load_boundaries)."""
    for col, (tbl, cast) in BOUNDARIES.items():
        con.execute(f"CREATE OR REPLACE TEMP TABLE {points}_{col} AS {assign_sql(f'(SELECT * FROM {points} WHERE geom IS NOT NULL)', tbl, cast, key)}")
    joins = " ".join(f"LEFT JOIN {points}_{c} USING ({key})" for c in BOUNDARIES)
    picks = ", ".join(f"{points}_{c}.v AS {c}" for c in BOUNDARIES)
    con.execute(f"CREATE OR REPLACE TEMP TABLE {points}_placed AS SELECT {points}.{key}, {picks} FROM {points} {joins}")
    return f"{points}_placed"


def load_boundaries(con: duckdb.DuckDBPyConnection) -> None:
    for tbl, _ in BOUNDARIES.values():
        con.execute(f"""CREATE OR REPLACE TABLE {tbl} AS
          SELECT * EXCLUDE (the_geom, cartodb_id), CAST(cartodb_id AS INTEGER) AS cartodb_id,
                 ST_GeomFromHEXEWKB(the_geom) AS geom
          FROM read_csv('{REF / (tbl + '.csv')}', all_varchar=true)""")


def choose_years(con: duckdb.DuckDBPyConnection, accept_fewer: bool) -> dict[str, str]:
    """Make the table `raw` from `every` (each file we have, with its source): each year whole from one source, never
    a mix. Historic if it has the year, else Year to Date. If that is far fewer than our last copy
    (fetch_summons.fewer), our copy, unless a person accepts the drop. A year that is all gone is never accepted.
    Returns {year: when our copy is from} for the years taken from it, and deletes the copies nobody needs now."""
    counts: dict[str, dict[str, int]] = {}
    for y, src, n in con.execute("SELECT left(violation_date, 4), src, count(*) FROM every GROUP BY ALL ORDER BY ALL").fetchall():
        counts.setdefault(y, {})[src] = n
    chosen, kept_years = [], {}
    for y, n in counts.items():
        hist, ytd, ours = n.get(HIST, 0), n.get(YTD, 0), n.get("kept", 0)
        src = HIST if hist and not fetch_summons.fewer(hist, ytd) else YTD
        city = n.get(src, 0)
        if ours and fetch_summons.fewer(city, ours):
            if city and accept_fewer:
                print(f"::warning::{y}: NYPD's {city:,} summonses, not the {ours:,} in our last copy, as a person accepted")
            else:
                print(f"::warning::{y}: NYPD's files have {city:,} summonses now and our last copy has {ours:,}, so our copy is used")
                src = "kept"
                kept_years[y] = json.loads((RAW / fetch_summons.KEPT / y / "fetch.json").read_text())["rowsUpdatedAt"]
        if ours and src != "kept":
            shutil.rmtree(RAW / fetch_summons.KEPT / y)
        chosen.append((y, src))
    con.execute("CREATE OR REPLACE TEMP TABLE chosen (y VARCHAR, src VARCHAR)")
    if chosen:
        con.executemany("INSERT INTO chosen VALUES (?, ?)", chosen)
    # NYPD can move a summons to another year: then it can be in two of them, and NYPD's own row wins
    con.execute(f"""CREATE OR REPLACE TABLE raw AS SELECT every.* EXCLUDE (src)
      FROM every JOIN chosen ON chosen.y IS NOT DISTINCT FROM left(violation_date, 4) AND chosen.src = every.src
      QUALIFY row_number() OVER (PARTITION BY evnt_key ORDER BY CASE every.src WHEN '{YTD}' THEN 0 WHEN '{HIST}' THEN 1 ELSE 2 END) = 1""")
    return kept_years


def clean_sql() -> str:
    """Typed columns, plus year, month and the point. violation_date is a Socrata floating
    timestamp ("2026-01-01T00:00:00.000"); only its date part is used."""
    w, s, e, n = NYC_BOX
    lat, lon = "TRY_CAST(nullif(trim(latitude), '') AS DOUBLE)", "TRY_CAST(nullif(trim(longitude), '') AS DOUBLE)"
    inbox = f"({lon} BETWEEN {w} AND {e} AND {lat} BETWEEN {s} AND {n})"
    return f"""
    SELECT evnt_key,
      CAST(left(violation_date, 10) AS DATE) AS violation_date,
      nullif(trim(violation_time), '') AS violation_time,
      nullif(trim(chg_law_cd), '') AS chg_law_cd,
      nullif(trim(violation_code), '') AS violation_code,
      trim(veh_category) AS veh_category,
      nullif(trim(city_nm), '') AS city_nm,
      TRY_CAST(nullif(trim(rpt_owning_cmd), '') AS INTEGER) AS rpt_owning_cmd,
      TRY_CAST(nullif(trim(x_coord_cd), '') AS DOUBLE) AS x_coord_cd,
      TRY_CAST(nullif(trim(y_coord_cd), '') AS DOUBLE) AS y_coord_cd,
      {lat} AS latitude, {lon} AS longitude,
      nullif(trim(juris_cd), '') AS juris_cd,
      source_dataset,
      CAST(year(CAST(left(violation_date, 10) AS DATE)) AS INTEGER) AS year,
      CAST(month(CAST(left(violation_date, 10) AS DATE)) AS INTEGER) AS month,
      {inbox} AS has_geom,
      CASE WHEN {inbox} THEN ST_Point({lon}, {lat}) END AS geom
    FROM raw"""


# Map points this close (lat5/lon5 units, 1e-5 degrees: about 3.3 m north-south, 3.4 m east-west)
# are one NYPD point. For the same block or corner, NYPD's latitude/longitude for 2018-2021 and for 2022 on
# often differ by one in the fifth decimal (about a meter), and its x/y feet by a foot or two, which
# drew two piles with two totals on top of each other (Noel's Williamsburg screenshot, 2026-12-04).
# x/y alone can't join them: some x/y points carry latitudes hundreds of meters apart in NYPD's data.
# latitude and longitude stay as published; only the map point (lat5, lon5) moves, at most ~5 m.
MERGE_LAT5, MERGE_LON5 = 3, 4


def merge_points(points: list[tuple[int, int, int]]) -> dict[tuple[int, int], tuple[int, int]]:
    """Join map points within MERGE_LAT5/MERGE_LON5 of each other (and chains of them) into one,
    at the point with the most summonses (ties: the larger lat5, then lon5). `points` is
    (lat5, lon5, count); returns {point: kept point} for the points that move."""
    parent = {(a, o): (a, o) for a, o, _ in points}
    count = {(a, o): n for a, o, n in points}

    def find(k):
        while parent[k] != k:
            parent[k] = parent[parent[k]]
            k = parent[k]
        return k

    buckets: dict[tuple[int, int], list[tuple[int, int]]] = {}
    for a, o, _ in points:
        buckets.setdefault((a // (MERGE_LAT5 + 1), o // (MERGE_LON5 + 1)), []).append((a, o))
    for (ba, bo), ks in buckets.items():
        near = [k for da in (-1, 0, 1) for do in (-1, 0, 1) for k in buckets.get((ba + da, bo + do), [])]
        for k in ks:
            for m in near:
                if m != k and abs(m[0] - k[0]) <= MERGE_LAT5 and abs(m[1] - k[1]) <= MERGE_LON5:
                    parent[find(m)] = find(k)
    groups: dict[tuple[int, int], list[tuple[int, int]]] = {}
    for k in parent:
        groups.setdefault(find(k), []).append(k)
    out = {}
    for ks in groups.values():
        if len(ks) > 1:
            keep = max(ks, key=lambda k: (count[k], k))
            out.update({k: keep for k in ks if k != keep})
    return out


def build_summons(con: duckdb.DuckDBPyConnection) -> dict:
    files = {ds: sorted((RAW / ds).glob("part-*.csv")) for ds in (YTD, HIST)}
    files = {k: v for k, v in files.items() if v}
    if YTD not in files:
        sys.exit(f"no raw files in {RAW / YTD}; run pipeline/fetch_summons.py first")
    kept = [(json.loads((f.parent / "fetch.json").read_text())["dataset"], "kept", [f]) for f in sorted((RAW / fetch_summons.KEPT).glob("*/part-*.csv"))]
    con.execute("CREATE OR REPLACE TEMP TABLE every AS " + " UNION ALL BY NAME ".join(
        f"SELECT *, '{ds}' AS source_dataset, '{src}' AS src FROM read_csv({[str(f) for f in fs]}, all_varchar=true, header=true, union_by_name=true)"
        for ds, src, fs in [*((ds, ds, fs) for ds, fs in files.items()), *kept]))
    extra = sorted({r[0] for r in con.execute("DESCRIBE every").fetchall()} - {*fetch_summons.COLUMNS, "source_dataset", "src"})
    if extra:
        sys.exit(f"raw input has {extra}, which fetch_summons.py never asks for; it may hold plates")
    kept_years = choose_years(con, os.environ.get("ACCEPT_FEWER") == "true")
    bad = con.execute(f"SELECT DISTINCT veh_category FROM raw WHERE veh_category NOT IN {CATEGORIES}").fetchall()
    if bad:
        sys.exit(f"raw input has other vehicle categories {bad}; the portal filter did not hold")
    con.execute(f"CREATE OR REPLACE TABLE s AS {clean_sql()}")
    load_boundaries(con)
    for col, (tbl, cast) in BOUNDARIES.items():
        con.execute(f"CREATE OR REPLACE TABLE j_{col} AS {assign_sql('(SELECT * FROM s WHERE geom IS NOT NULL)', tbl, cast)}")
    joins = " ".join(f"LEFT JOIN j_{c} USING (evnt_key)" for c in BOUNDARIES)
    picks = ", ".join(f"j_{c}.v AS {c}" for c in BOUNDARIES)
    con.execute(f"""CREATE OR REPLACE TABLE summons AS
      SELECT s.* EXCLUDE (geom),
        CASE WHEN has_geom THEN CAST(round(latitude * 1e5) AS INTEGER) END AS lat5,
        CASE WHEN has_geom THEN CAST(round(longitude * 1e5) AS INTEGER) END AS lon5,
        {picks}
      FROM s {joins}""")
    moved = merge_points(con.execute(
        "SELECT lat5, lon5, count(*) FROM summons WHERE lat5 IS NOT NULL GROUP BY 1, 2").fetchall())
    if moved:
        con.execute("CREATE OR REPLACE TEMP TABLE mv (lat5 INTEGER, lon5 INTEGER, to_lat5 INTEGER, to_lon5 INTEGER)")
        con.executemany("INSERT INTO mv VALUES (?, ?, ?, ?)", [(a, o, b, p) for (a, o), (b, p) in moved.items()])
        con.execute("""UPDATE summons SET lat5 = mv.to_lat5, lon5 = mv.to_lon5 FROM mv
          WHERE summons.lat5 = mv.lat5 AND summons.lon5 = mv.lon5""")
    print(f"map points within {MERGE_LAT5}/{MERGE_LON5} lat5/lon5 units joined: {len(moved):,} moved")
    n, dmin, dmax, mapped = con.execute(
        "SELECT count(*), min(violation_date), max(violation_date), count(*) FILTER (WHERE has_geom) FROM summons").fetchone()
    print(f"summonses {n:,}  dates {dmin} .. {dmax}  mapped {mapped:,}")
    # Months with none at all, between the first and the last: NYPD can start a new year before it gave out the end of
    # the old one. The page says so, because a zero would look like nobody got a summons.
    gaps = [r[0] for r in con.execute("""SELECT strftime(unnest(generate_series(date_trunc('month', min(violation_date)), max(violation_date), INTERVAL 1 MONTH)), '%Y-%m') AS ym
      FROM summons EXCEPT SELECT strftime(violation_date, '%Y-%m') FROM summons ORDER BY ym""").fetchall()]
    if gaps:
        print(f"::warning::no summonses at all in {', '.join(gaps)}")
    out = SITE / "summons"
    out.mkdir(parents=True, exist_ok=True)
    for old in [*out.glob("*.parquet"), *out.glob("*.csv"), *out.glob("*.bin"), *(SITE / "packed").glob("summons-*.bin")]:
        old.unlink()
    years = [r[0] for r in con.execute("SELECT DISTINCT year FROM summons ORDER BY 1").fetchall()]
    for y in years:
        con.execute(f"""COPY (SELECT * FROM summons WHERE year = {y} ORDER BY violation_date, evnt_key)
          TO '{out / f'{y}.parquet'}' (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE 100000)""")
        pack_summons.write_year_files(con, f"SELECT * FROM summons WHERE year = {y}", y, SITE)
    sizes = {y: round((out / f"{y}.parquet").stat().st_size / 1e6, 2) for y in years}
    print(f"wrote {out}/<year>.parquet: {sizes} MB")
    counts = {}
    for y, c, k in con.execute("SELECT year, veh_category, count(*) FROM summons GROUP BY ALL ORDER BY ALL").fetchall():
        counts.setdefault(str(y), {})[c] = k
    codes = [{"law": law, "code": code, "n": k} for law, code, k in con.execute(
        "SELECT coalesce(chg_law_cd, ''), coalesce(violation_code, ''), count(*) FROM summons GROUP BY ALL ORDER BY 3 DESC, 2").fetchall()]
    commands = [r[0] for r in con.execute("SELECT DISTINCT rpt_owning_cmd FROM summons WHERE rpt_owning_cmd IS NOT NULL ORDER BY 1").fetchall()]
    unplaced = {c: con.execute(f"SELECT count(*) FROM summons WHERE has_geom AND {c} IS NULL").fetchone()[0] for c in BOUNDARIES}
    sources = {}
    for ds in files:
        rec = json.loads((RAW / ds / "fetch.json").read_text())
        sources[ds] = {k: rec[k] for k in ("dataset", "name", "rowsUpdatedAt", "rows", "url")}
    return {"rows": n, "mapped": mapped, "min_date": str(dmin), "max_date": str(dmax),
            "min_month": str(dmin)[:7], "max_month": str(dmax)[:7], "years": years, "sizes_mb": sizes,
            "counts": counts, "codes": codes, "commands": commands, "unplaced": unplaced, "summons_sources": sources,
            "history": HIST in files, "points_merged": len(moved), "kept_years": kept_years, "gaps": gaps}


def build_boundaries(con: duckdb.DuckDBPyConnection) -> None:
    """Outlines for the map, dissolved by identifier, simplified for drawing (as Crash Mapper) to about
    10 m, with coordinates rounded to 6 decimals (about 10 cm), so the files stay small."""
    bdir = SITE / "boundaries"
    bdir.mkdir(parents=True, exist_ok=True)
    for key, (tbl, _) in BOUNDARIES.items():
        rows = con.execute(f"""
          WITH u AS (SELECT CAST(identifier AS VARCHAR) AS id, ST_Union_Agg(geom) AS g FROM {tbl} GROUP BY 1)
          SELECT id, ST_AsGeoJSON(ST_SimplifyPreserveTopology(g, 0.0001)) FROM u ORDER BY 1""").fetchall()
        fc = {"type": "FeatureCollection", "features": [
            {"type": "Feature", "properties": {"identifier": i}, "geometry": round_geom(json.loads(g), 6)} for i, g in rows]}
        (bdir / f"{key}.geojson").write_text(json.dumps(fc, separators=(",", ":")))
    # Boroughs: the community districts by their first digit (101 -> 1, Manhattan), so a borough on
    # this map is exactly the community districts in it (data/summons.js).
    rows = con.execute("""
      WITH u AS (SELECT CAST(CAST(identifier AS INTEGER) // 100 AS VARCHAR) AS id, ST_Union_Agg(geom) AS g
                 FROM nyc_community_board GROUP BY 1)
      SELECT id, ST_AsGeoJSON(ST_SimplifyPreserveTopology(g, 0.0001)) FROM u ORDER BY 1""").fetchall()
    fc = {"type": "FeatureCollection", "features": [
        {"type": "Feature", "properties": {"identifier": i}, "geometry": round_geom(json.loads(g), 6)} for i, g in rows]}
    (bdir / "borough.geojson").write_text(json.dumps(fc, separators=(",", ":")))
    print(f"wrote boundaries to {bdir}")


def build_routes(con: duckdb.DuckDBPyConnection) -> dict:
    """Bike routes: the fields the map shows, lines simplified to about 1 m and coordinates rounded
    to 5 decimals (about 1 m), so the files stay small. Changes the drawing only."""
    rdir = SITE / "routes"
    rdir.mkdir(parents=True, exist_ok=True)
    info = {}
    for st in ("current", "retired"):
        src = RAW / ROUTES / f"{st}.geojson"
        if not src.exists():
            sys.exit(f"no {src}; run pipeline/fetch_routes.py first")
        doc = json.loads(src.read_text())
        feats = []
        for f in doc["features"]:
            g = f.get("geometry")
            if not g:
                continue
            p = f.get("properties") or {}
            feats.append({"type": "Feature", "properties": {k: p.get(k) for k in ROUTE_PROPS if p.get(k) not in (None, "")},
                          "geometry": g})
        # Simplify each line in DuckDB, keyed by its position. A line too short to survive the
        # tolerance (simplified to nothing) keeps its original shape.
        con.execute("CREATE OR REPLACE TEMP TABLE rin (i INTEGER, g VARCHAR)")
        if feats:
            con.executemany("INSERT INTO rin VALUES (?, ?)", [(i, json.dumps(f["geometry"])) for i, f in enumerate(feats)])
        elif st == "current":
            sys.exit(f"no bike routes in {src}; not shipping an empty map")
        geoms = con.execute(f"""SELECT i, ST_AsGeoJSON(CASE WHEN ST_IsEmpty(s) THEN o ELSE s END) FROM (
            SELECT i, ST_GeomFromGeoJSON(g) AS o, ST_SimplifyPreserveTopology(ST_GeomFromGeoJSON(g), {ROUTE_TOLERANCE}) AS s
            FROM rin) ORDER BY i""").fetchall()
        if [i for i, _ in geoms] != list(range(len(feats))):
            sys.exit(f"routes {st}: {len(geoms)} shapes back for {len(feats)} features")
        out = [{"type": "Feature", "properties": f["properties"], "geometry": round_geom(json.loads(g))}
               for f, (_, g) in zip(feats, geoms)]
        path = rdir / f"{st}.geojson"
        path.write_text(json.dumps({"type": "FeatureCollection", "features": out}, separators=(",", ":")))
        pack_routes.write_routes(SITE, st, out, ROUTE_PROPS)
        info[st] = {"features": len(out), "fields": ROUTE_PROPS, "dropped_no_geometry": len(doc["features"]) - len(feats),
                    "mb": round(path.stat().st_size / 1e6, 2)}
    rec = json.loads((RAW / ROUTES / "fetch.json").read_text())
    print(f"wrote routes: {info}")
    return {**{k: rec[k] for k in ("dataset", "name", "rowsUpdatedAt", "url")}, "files": info,
            "tolerance_deg": ROUTE_TOLERANCE}


def round_geom(g: dict, nd: int = 5) -> dict:
    def r(c):
        if not c:
            return c
        return [round(c[0], nd), round(c[1], nd)] if isinstance(c[0], (int, float)) else [r(x) for x in c]
    return {"type": g["type"], "coordinates": r(g["coordinates"])}


def about_files(site: pathlib.Path) -> dict[str, dict]:
    """Each file the site loads, for meta.json. `bytes`: its size before gzip; a browser does not tell a page how
    big a gzipped file will be, so the site needs these to show true progress. `sums`: a checksum (the first 16
    of SHA-256), so a page left open while the data was updated never joins an old file with a new one."""
    files = {f.relative_to(site).as_posix(): f.read_bytes() for f in sorted(site.rglob("*")) if f.suffix in (".bin", ".csv", ".geojson")}
    return {"bytes": {k: len(b) for k, b in files.items()}, "sums": {k: hashlib.sha256(b).hexdigest()[:16] for k, b in files.items()}}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.parse_args()
    con = duckdb.connect()
    con.execute("INSTALL spatial; LOAD spatial;")
    SITE.mkdir(parents=True, exist_ok=True)
    meta = build_summons(con)
    build_boundaries(con)
    meta["routes"] = build_routes(con)
    bnd = json.loads((REF / "boundaries.json").read_text())
    meta["boundaries"] = {"release": bnd["release"], "publisher": bnd["publisher"],
                          "datasets": {k.removeprefix("nyc_"): v["dataset"] for k, v in bnd["layers"].items()},
                          "jia_names": bnd.get("jia_names", {}), "nta_boroughs": bnd.get("nta_boroughs", {})}
    meta["categories"] = list(CATEGORIES)
    # Context layers (#5): cyclist deaths (#2) and ghost bikes (#3). Each stops the build if its
    # raw pull is missing or empty, rather than shipping an empty layer.
    meta["context"] = context.build_context(con, RAW, SITE, place)
    # NYPD station houses (#8): their own layer, apart from the context layer. From the cached
    # pull, or the committed copy in data/reference when there is none.
    meta["station_houses"] = fetch_station_houses.layer(RAW, SITE)
    meta.update(about_files(SITE))
    (SITE / "meta.json").write_text(json.dumps(meta, indent=1, default=str) + "\n")
    print(f"wrote {SITE / 'meta.json'}")


if __name__ == "__main__":
    main()
