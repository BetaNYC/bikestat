"""
The two context layers (#5), built by build.py after the summonses:

  context/cyclist_deaths.geojson   crashes in which at least one cyclist was killed (#2), from
                                   NYPD's Motor Vehicle Collisions - Crashes (h9gi-nx95)
  context/ghost_bikes.geojson      ghost bikes from OpenStreetMap (#3), (c) OpenStreetMap
                                   contributors, ODbL; context/ghost_bikes.LICENSE.txt beside it

Each point is placed in the same NYC Planning 26c districts as the summonses (build.place), so the
map's area filter works on all three. Each function stops the build when its raw pull is missing
or empty, rather than shipping an empty layer.

What BetaNYC changes:
  crashes      only rows with number_of_cyclist_killed > 0 (filtered on the portal); Socrata's
               `location` column left out (latitude and longitude hold the same point); numbers
               read as integers and crash_date as a date; rows with no usable point are counted
               (meta.json) but not drawn; district columns added.
  ghost bikes  nodes and ways tagged memorial=ghost_bike in NYC's OSM boundary; a way is drawn at
               the center Overpass gives it; every tag kept as published; district columns added.
"""
import datetime as dt
import json
import math
import pathlib
import re
import sys

CRASHES = "h9gi-nx95"
GHOSTS = "osm-ghost-bikes"
# New York City's extent with a margin (WGS 84), as build.NYC_BOX.
NYC_BOX = (-74.30, 40.45, -73.65, 40.95)
COUNTS = ("number_of_persons_injured", "number_of_persons_killed", "number_of_pedestrians_injured",
          "number_of_pedestrians_killed", "number_of_cyclist_injured", "number_of_cyclist_killed",
          "number_of_motorist_injured", "number_of_motorist_killed")
DISTRICTS = ("community_board", "city_council", "assembly", "senate", "neighborhood", "nypd_precinct")
OSM_LICENSE = "Open Data Commons Open Database License (ODbL) 1.0"
OSM_LICENSE_URL = "https://opendatacommons.org/licenses/odbl/1-0/"
OSM_COPYRIGHT_URL = "https://www.openstreetmap.org/copyright"
OSM_CREDIT = "© OpenStreetMap contributors"


def in_box(lat, lon) -> bool:
    w, s, e, n = NYC_BOX
    return lat is not None and lon is not None and w <= lon <= e and s <= lat <= n


def _num(v):
    v = (v or "").strip()
    if not v:
        return None
    return int(float(v))


def _text(v):
    v = (v or "").strip()
    return v or None


def crash_rows(csv_path: pathlib.Path) -> list[dict]:
    """Rows of the raw crash pull as dicts: text trimmed (empty is None), counts as integers,
    crash_date as YYYY-MM-DD, latitude/longitude as floats (None when missing or unparseable)."""
    import csv
    out = []
    with csv_path.open(newline="") as fh:
        for r in csv.DictReader(fh):
            row = {k: _text(v) for k, v in r.items()}
            for c in COUNTS:
                row[c] = _num(r.get(c))
            row["crash_date"] = (row.get("crash_date") or "")[:10] or None
            for c in ("latitude", "longitude"):
                try:
                    row[c] = float(row[c]) if row.get(c) else None
                except ValueError:
                    row[c] = None
            out.append(row)
    return out


def _place_points(con, place, name: str, key: str, pts: list[tuple]) -> dict:
    """Place (key, lat, lon) points; returns {key: {district: value}}."""
    con.execute(f"CREATE OR REPLACE TEMP TABLE {name} ({key} VARCHAR, geom GEOMETRY)")
    con.executemany(f"INSERT INTO {name} VALUES (?, CASE WHEN ? IS NULL THEN NULL ELSE ST_Point(?, ?) END)",
                    [(k, lat, lon, lat) for k, lat, lon in pts])
    tbl = place(con, name, key)
    cols = [r[0] for r in con.execute(f"DESCRIBE {tbl}").fetchall()]
    return {r[0]: dict(zip(cols[1:], r[1:])) for r in con.execute(f"SELECT * FROM {tbl}").fetchall()}


def write_fc(path: pathlib.Path, features: list[dict], **extra) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"type": "FeatureCollection", **extra, "features": features}, separators=(",", ":")))


def crash_layer(con, raw: pathlib.Path, place) -> tuple[list[dict], dict]:
    folder = raw / CRASHES
    if not (folder / "crashes.csv").exists():
        sys.exit(f"no {folder / 'crashes.csv'}; run pipeline/fetch_crashes.py first")
    rec = json.loads((folder / "fetch.json").read_text())
    rows = crash_rows(folder / "crashes.csv")
    if not rows:
        sys.exit(f"{folder / 'crashes.csv'} has no rows; not shipping an empty cyclist-deaths layer")
    bad = [r["collision_id"] for r in rows if not (r["number_of_cyclist_killed"] or 0) > 0]
    if bad:
        sys.exit(f"crashes without a cyclist killed in the pull: {bad[:5]}; the portal filter did not hold")
    mapped = [r for r in rows if in_box(r["latitude"], r["longitude"])]
    where = _place_points(con, place, "ctx_crash", "collision_id",
                          [(r["collision_id"], r["latitude"], r["longitude"]) for r in mapped])
    feats = []
    for r in sorted(mapped, key=lambda r: (r["crash_date"] or "", r["collision_id"])):
        props = {k: v for k, v in r.items() if k not in ("latitude", "longitude") and v is not None}
        props["latitude"], props["longitude"] = r["latitude"], r["longitude"]
        props.update({k: v for k, v in where.get(r["collision_id"], {}).items() if v is not None})
        props["ym"] = int(r["crash_date"][:4]) * 100 + int(r["crash_date"][5:7]) if r["crash_date"] else None
        feats.append({"type": "Feature", "properties": props,
                      "geometry": {"type": "Point", "coordinates": [round(r["longitude"], 6), round(r["latitude"], 6)]}})
    by_year: dict[str, dict] = {}
    for r in rows:
        y = (r["crash_date"] or "")[:4] or "unknown"
        e = by_year.setdefault(y, {"crashes": 0, "cyclists_killed": 0, "not_mapped": 0})
        e["crashes"] += 1
        e["cyclists_killed"] += r["number_of_cyclist_killed"] or 0
        e["not_mapped"] += 0 if in_box(r["latitude"], r["longitude"]) else 1
    unplaced = sum(1 for f in feats if "community_board" not in f["properties"])
    info = {k: rec.get(k) for k in ("dataset", "name", "rowsUpdatedAt", "url", "where", "attachments")}
    info.update({"crashes": len(rows), "mapped": len(feats), "not_mapped": len(rows) - len(feats),
                 "outside_districts": unplaced, "cyclists_killed": sum(r["number_of_cyclist_killed"] for r in rows),
                 "min_date": min(r["crash_date"] for r in rows if r["crash_date"]),
                 "max_date": max(r["crash_date"] for r in rows if r["crash_date"]), "by_year": dict(sorted(by_year.items()))})
    print(f"cyclist deaths: {info['crashes']} crashes, {info['mapped']} mapped, {info['not_mapped']} with no usable point")
    return feats, info


def ghost_features(doc: dict) -> list[dict]:
    """Ghost bikes from an Overpass JSON answer (fetch_ghost_bikes.check), as GeoJSON features
    with every OSM tag kept as published under `tags`."""
    sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
    import fetch_ghost_bikes
    feats = []
    for b in fetch_ghost_bikes.check(doc):
        feats.append({"type": "Feature", "properties": {"osm_type": b["osm_type"], "osm_id": b["osm_id"], "tags": b["tags"]},
                      "geometry": {"type": "Point", "coordinates": [round(b["lon"], 7), round(b["lat"], 7)]}})
    return sorted(feats, key=lambda f: (f["properties"]["osm_type"], f["properties"]["osm_id"]))


LICENSE_TEXT = f"""ghost_bikes.geojson: ghost bikes in New York City, from OpenStreetMap.

Contains information from OpenStreetMap, {OSM_CREDIT} ({OSM_COPYRIGHT_URL}),
which is made available under the {OSM_LICENSE} ({OSM_LICENSE_URL}).

This file is a derived database. It is published under the same license, the ODbL: you may
share, change and use it, if you credit OpenStreetMap contributors and keep anything you publish
from it under the ODbL. It is not under BikeStat's MIT code license.

Made by BetaNYC BikeStat (https://github.com/BetaNYC/bikestat): every node and way tagged
memorial=ghost_bike inside OSM relation 175905 (City of New York), read through the Overpass API,
tags kept as published, plus NYC Planning district ids added by BetaNYC.
OpenStreetMap has only the ghost bikes that mappers have added. It is not a complete list.
"""


def ghost_layer(con, raw: pathlib.Path, place) -> tuple[list[dict], dict]:
    folder = raw / GHOSTS
    if not (folder / "overpass.json").exists():
        sys.exit(f"no {folder / 'overpass.json'}; run pipeline/fetch_ghost_bikes.py first")
    rec = json.loads((folder / "fetch.json").read_text())
    feats = ghost_features(json.loads((folder / "overpass.json").read_text()))
    key = lambda f: f"{f['properties']['osm_type']}/{f['properties']['osm_id']}"
    where = _place_points(con, place, "ctx_ghost", "osm_key",
                          [(key(f), f["geometry"]["coordinates"][1], f["geometry"]["coordinates"][0]) for f in feats])
    for f in feats:
        f["properties"].update({k: v for k, v in where.get(key(f), {}).items() if v is not None})
    unplaced = sum(1 for f in feats if "community_board" not in f["properties"])
    print(f"ghost bikes: {len(feats)} ({unplaced} outside the 26c community districts)")
    return feats, {"source": rec.get("source"), "endpoint": rec.get("endpoint"), "fetched_at": rec.get("fetched_at"),
            "osm_base": rec.get("osm_base"), "ghost_bikes": len(feats), "outside_districts": unplaced,
            "nodes": sum(f["properties"]["osm_type"] == "node" for f in feats),
            "ways": sum(f["properties"]["osm_type"] == "way" for f in feats),
            "license": OSM_LICENSE, "license_url": OSM_LICENSE_URL, "copyright_url": OSM_COPYRIGHT_URL,
            "relation": 175905}


# ---- Linking crashes and ghost bikes (Noel, 2026-12-04, epic #5)
# Crash records carry no names, so a link is a match on place and time, never proof.
# 1. "tag": the ghost bike's own text (inscription, description, subject, note) gives a date that
#    is the crash date, and the crash is within TAG_MAX_M (no start_date check: the text names the day). No ghost bike in NYC carried
#    wikidata, subject:wikidata or wikipedia on 2026-12-04, and no tag names an NYPD collision,
#    so a date in the memorial's text is the most explicit link the data has.
# 2. "nearby": otherwise, a crash within NEAR_MAX_M whose date is no later than the ghost bike's
#    start_date, and no more than WINDOW_DAYS before it, when the ghost bike has a start_date
#    (a month-only start_date, "2023-01", is any day of that month). Shown as a
#    possible match.
# Distance from each of the 74 ghost bikes to its nearest crash with a cyclist killed (2026-12-04):
# 35 within 39 m, then none until 56 m, then a long tail (60 m to 2.5 km). NEAR_MAX_M sits in that
# gap. Pairs are taken best first (tag before nearby, then the shorter distance), each crash and
# each ghost bike at most once; every link records how many candidates each side had.
NEAR_MAX_M = 50
TAG_MAX_M = 300
WINDOW_DAYS = 120
TEXT_TAGS = ("inscription", "description", "subject", "note")

_FULL = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october",
         "november", "december"]
# Month names a memorial's text may use: the full name, its first three letters, and "sept".
MONTHS = {**{m: i + 1 for i, m in enumerate(_FULL)}, **{m[:3]: i + 1 for i, m in enumerate(_FULL)}, "sept": 9}


def meters(a: tuple[float, float], b: tuple[float, float]) -> float:
    """Distance between two (lon, lat) points in meters (equirectangular; fine at these distances)."""
    (x1, y1), (x2, y2) = a, b
    dx = (x2 - x1) * 111320 * math.cos(math.radians((y1 + y2) / 2))
    dy = (y2 - y1) * 110574
    return math.hypot(dx, dy)


def text_dates(text: str) -> set[str]:
    """Dates written in a memorial's text, as YYYY-MM-DD: 2021-10-20, 7/7/2014, October 11, 2021,
    Nov. 28, 2017, Sep 7, 2020."""
    out = set()

    def add(y, m, d):
        try:
            out.add(dt.date(int(y), int(m), int(d)).isoformat())
        except ValueError:
            pass
    for y, m, d in re.findall(r"\b(\d{4})-(\d{1,2})-(\d{1,2})\b", text):
        add(y, m, d)
    for m, d, y in re.findall(r"\b(\d{1,2})/(\d{1,2})/(\d{4})\b", text):
        add(y, m, d)
    for name, d, y in re.findall(r"\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})\b", text):
        m = MONTHS.get(name.lower())
        if m:
            add(y, m, d)
    return out


def start_range(v) -> tuple[dt.date, dt.date] | None:
    """An OSM start_date as the first and last day it can mean: YYYY-MM-DD is one day, YYYY-MM the
    whole month. Anything else is None (no time check)."""
    m = re.fullmatch(r"(\d{4})-(\d{2})(?:-(\d{2}))?", (v or "").strip())
    if not m:
        return None
    try:
        if m[3]:
            d = dt.date(int(m[1]), int(m[2]), int(m[3]))
            return d, d
        first = dt.date(int(m[1]), int(m[2]), 1)
        nxt = dt.date(first.year + first.month // 12, first.month % 12 + 1, 1)
        return first, nxt - dt.timedelta(days=1)
    except ValueError:
        return None


def match(crashes: list[dict], ghosts: list[dict]) -> list[dict]:
    """Links between crashes {id, date (YYYY-MM-DD), lon, lat} and ghost bikes {id, lon, lat, tags}.
    Returns one dict per link: crash, ghost, method ("tag" or "nearby"), distance_m, days_apart
    (start_date minus crash date in days; None without a full start_date), crash_candidates, ghost_candidates."""
    pairs = []
    for g in ghosts:
        tags = g.get("tags") or {}
        dates = set().union(*(text_dates(tags[k]) for k in TEXT_TAGS if tags.get(k))) if any(tags.get(k) for k in TEXT_TAGS) else set()
        start = start_range(tags.get("start_date"))
        for c in crashes:
            d = meters((c["lon"], c["lat"]), (g["lon"], g["lat"]))
            cday = dt.date.fromisoformat(c["date"])
            # days from the crash to the placing: exact for a full date, None for a month only
            days = (start[0] - cday).days if start and start[0] == start[1] else None
            in_window = start is None or ((start[1] - cday).days >= 0 and (start[0] - cday).days <= WINDOW_DAYS)
            if c["date"] in dates and d <= TAG_MAX_M:
                pairs.append((0, d, c["id"], g["id"], "tag", days))
            elif d <= NEAR_MAX_M and in_window:
                pairs.append((1, d, c["id"], g["id"], "nearby", days))
    cand_c, cand_g = {}, {}
    for _, _, ci, gi, _, _ in pairs:
        cand_c[ci] = cand_c.get(ci, 0) + 1
        cand_g[gi] = cand_g.get(gi, 0) + 1
    links, used_c, used_g = [], set(), set()
    for rank, d, ci, gi, method, days in sorted(pairs, key=lambda p: (p[0], p[1], p[2], str(p[3]))):
        if ci in used_c or gi in used_g:
            continue
        used_c.add(ci)
        used_g.add(gi)
        links.append({"crash": ci, "ghost": gi, "method": method, "distance_m": round(d), "days_apart": days,
                      "crash_candidates": cand_c[ci], "ghost_candidates": cand_g[gi]})
    return links


def build_context(con, raw: pathlib.Path, site: pathlib.Path, place) -> dict:
    """Both layers, linked where they can be, written to site/context/. Returns meta.json's `context`."""
    cfeats, cinfo = crash_layer(con, raw, place)
    gfeats, ginfo = ghost_layer(con, raw, place)
    gid = lambda f: f"{f['properties']['osm_type']}/{f['properties']['osm_id']}"
    links = match(
        [{"id": f["properties"]["collision_id"], "date": f["properties"]["crash_date"], "lon": f["geometry"]["coordinates"][0],
          "lat": f["geometry"]["coordinates"][1]} for f in cfeats if f["properties"].get("crash_date")],
        [{"id": gid(f), "lon": f["geometry"]["coordinates"][0], "lat": f["geometry"]["coordinates"][1],
          "tags": f["properties"]["tags"]} for f in gfeats])
    by_c = {l["crash"]: l for l in links}
    by_g = {l["ghost"]: l for l in links}
    for f in cfeats:
        l = by_c.get(f["properties"]["collision_id"])
        if l:
            f["properties"]["ghost_link"] = {k: l[k] for k in ("ghost", "method", "distance_m", "days_apart", "crash_candidates")}
    cdate = {f["properties"]["collision_id"]: f["properties"]["crash_date"] for f in cfeats}
    for f in gfeats:
        l = by_g.get(gid(f))
        if l:
            f["properties"]["crash_link"] = {"crash": l["crash"], "crash_date": cdate[l["crash"]],
                                             **{k: l[k] for k in ("method", "distance_m", "days_apart", "ghost_candidates")}}
    write_fc(site / "context" / "cyclist_deaths.geojson", cfeats)
    write_fc(site / "context" / "ghost_bikes.geojson", gfeats, license=OSM_LICENSE, license_url=OSM_LICENSE_URL,
             attribution=f"{OSM_CREDIT}, {OSM_COPYRIGHT_URL}")
    (site / "context" / "ghost_bikes.LICENSE.txt").write_text(LICENSE_TEXT)
    methods = {m: sum(l["method"] == m for l in links) for m in ("tag", "nearby")}
    info = {"links": len(links), "by_method": methods, "near_max_m": NEAR_MAX_M, "tag_max_m": TAG_MAX_M,
            "window_days": WINDOW_DAYS, "crashes_without_ghost_bike": len(cfeats) - len(links),
            "crashes_not_mapped": cinfo["not_mapped"], "ghost_bikes_without_crash": len(gfeats) - len(links),
            "more_than_one_candidate": sum(1 for l in links if l["crash_candidates"] > 1 or l["ghost_candidates"] > 1)}
    print(f"links: {info}")
    return {"cyclist_deaths": cinfo, "ghost_bikes": ginfo, "links": info}
