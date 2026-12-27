"""
Pack the bike routes into two small files (layout: map-core/packed.js), so the map can draw the lines
without waiting for the words on their cards.

  packed/routes-<current|retired>.bin   the lines, their facility class and whether they are a greenway
  packed/route-words-<...>.bin          street, from, to, dates and so on, for the card a tap opens

Both keep the order of the GeoJSON, so route i in one is route i in the other. Nothing is left out: the
two together give back every field and every point of routes/<...>.geojson (tests/test_pipeline.py).
"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "map-core"))
from packed import pack  # noqa: E402

SCALE = 100_000  # the GeoJSON has 5 decimals
DRAWN = ("facilitycl", "grnwy")


def small(numbers: list[int]) -> str:
    """The smallest type that holds these counts."""
    top = max(numbers, default=0)
    return "u8" if top < 2**8 else "u16" if top < 2**16 else "u32"


def words(features: list[dict], fields: tuple | list) -> tuple[dict, list[tuple]]:
    """Each field as a list of its values and, for each route, 0 for none or the value's place in the list + 1."""
    lists, columns = {}, []
    for f in fields:
        seen: dict[str, int] = {}
        at = [0 if (v := x["properties"].get(f)) is None else seen.setdefault(v, len(seen) + 1) for x in features]
        lists[f] = list(seen)
        columns.append((f, small(at), at))
    return lists, columns


def pack_routes(features: list[dict], fields: list[str]) -> tuple[bytes, bytes]:
    parts, points, x0, y0, dx, dy = [], [], [], [], [], []
    for f in features:
        g = f["geometry"]
        many = g["type"] == "MultiLineString"
        if not many and g["type"] != "LineString":
            raise SystemExit(f"a bike route is a {g['type']}, not a line")
        lines = g["coordinates"] if many else [g["coordinates"]]
        parts.append(len(lines) + 1 if many else 0)  # a few of the City's shapes have no parts at all
        for line in lines:
            xs, ys = ([round(p[i] * SCALE) for p in line] for i in (0, 1))
            points.append(len(line))
            x0.append(xs[0])
            y0.append(ys[0])
            dx += [b - a for a, b in zip(xs, xs[1:])]
            dy += [b - a for a, b in zip(ys, ys[1:])]
    lists, drawn = words(features, DRAWN)
    lines_file = pack(lists, [
        ("parts", small(parts), parts),                                     # 0 = one line; else its parts + 1
        ("points", small(points), points),                                  # points in each part
        ("x0", "i32", x0), ("y0", "i32", y0),                               # where each part starts
        ("dx", "i16", dx), ("dy", "i16", dy), *drawn])                      # steps to its other points
    lists, rest = words(features, [f for f in fields if f not in DRAWN])
    return lines_file, pack(lists, rest)


def write_routes(site: pathlib.Path, status: str, features: list[dict], fields: list[str]) -> None:
    (site / "packed").mkdir(parents=True, exist_ok=True)
    for name, data in zip(("routes", "route-words"), pack_routes(features, fields)):
        (site / "packed" / f"{name}-{status}.bin").write_bytes(data)
