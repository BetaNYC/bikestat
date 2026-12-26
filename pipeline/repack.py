# /// script
# requires-python = ">=3.11"
# dependencies = ["duckdb>=1.1,<3"]
# ///
"""
Make the packed files again from data the site already published (its Parquet and GeoJSON files), with
no request to the City. For local work, the browser tests, and a published site from before there were any.

Usage: uv run pipeline/repack.py [data folder, default site/static/data]
"""
import json
import pathlib
import sys

import duckdb

import build


def main(site: pathlib.Path) -> None:
    con = duckdb.connect()
    years = sorted((site / "summons").glob("*.parquet"))
    if not years:
        sys.exit(f"no Parquet files in {site / 'summons'}")
    for f in years:
        build.pack_summons.write_year_files(con, f"SELECT * FROM read_parquet('{f}')", int(f.stem), site)
    for f in sorted((site / "routes").glob("*.geojson")):
        build.pack_routes.write_routes(site, f.stem, json.loads(f.read_text())["features"], build.ROUTE_PROPS)
    for f in (site / "boundaries").glob("*.geojson"):
        doc = json.loads(f.read_text())
        for x in doc["features"]:
            x["geometry"] = build.round_geom(x["geometry"], 6)
        f.write_text(json.dumps(doc, separators=(",", ":")))
    meta = json.loads((site / "meta.json").read_text())
    meta["bytes"] = build.file_sizes(site)
    (site / "meta.json").write_text(json.dumps(meta, indent=1) + "\n")
    print(f"packed {len(years)} year(s) in {site}")


if __name__ == "__main__":
    main(pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else build.SITE)
