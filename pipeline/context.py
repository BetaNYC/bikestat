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
import json
import pathlib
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


def build_crashes(con, raw: pathlib.Path, site: pathlib.Path, place) -> dict:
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
    write_fc(site / "context" / "cyclist_deaths.geojson", feats)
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
    return info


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


def build_ghost_bikes(con, raw: pathlib.Path, site: pathlib.Path, place) -> dict:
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
    write_fc(site / "context" / "ghost_bikes.geojson", feats, license=OSM_LICENSE, license_url=OSM_LICENSE_URL,
             attribution=f"{OSM_CREDIT}, {OSM_COPYRIGHT_URL}")
    (site / "context" / "ghost_bikes.LICENSE.txt").write_text(LICENSE_TEXT)
    unplaced = sum(1 for f in feats if "community_board" not in f["properties"])
    print(f"ghost bikes: {len(feats)} ({unplaced} outside the 26c community districts)")
    return {"source": rec.get("source"), "endpoint": rec.get("endpoint"), "fetched_at": rec.get("fetched_at"),
            "osm_base": rec.get("osm_base"), "ghost_bikes": len(feats), "outside_districts": unplaced,
            "nodes": sum(f["properties"]["osm_type"] == "node" for f in feats),
            "ways": sum(f["properties"]["osm_type"] == "way" for f in feats),
            "license": OSM_LICENSE, "license_url": OSM_LICENSE_URL, "copyright_url": OSM_COPYRIGHT_URL,
            "relation": 175905}
