"""
Pack one year of summonses into the small file the site counts from (`packed/summons-<year>.bin`), and
write the year's CSV (`summons/<year>.csv`), which the site reads only for "Download these summonses (CSV)".

The file's layout is map-core/packed.js. What is in it, one number per place or per row:
  meta      year, ntas (neighborhood names), codes ([law, code]), cmds (issuing commands)
  places    sorted by lat5, lon5, districts:
    lat5, lon5            the map point, degrees x 100,000 (0 = no usable location)
    cb, cc, asm, sen, pct community district, council, Assembly, Senate, precinct (0 = none)
    nta                   neighborhood: 0 = none, else ntas[nta - 1]
  rows      summonses alike in place, month, vehicle, code and command, added up; sorted in that order:
    place                 index of the place
    code                  index in codes
    n                     how many summonses
    month, veh            1..12; 0..4 in CATEGORIES order
    cmd                   0 = none, else cmds[cmd - 1]
    dmin, dmax            first and last day of the month they were given
"""
import json
import pathlib
import struct
import sys

import duckdb

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "map-core"))
from packed import pack  # noqa: E402

CATEGORIES = ("BIKE", "EBIKE", "ESCOOTER", "DBIKE", "MOPED")
VEH_IDX = {v: i for i, v in enumerate(CATEGORIES)}
PLATES = ("reg_plate_num", "reg_state_cd")
# NYPD gives whole feet for x and y; written as 994794, never 994794.0.
DOWNLOAD_COLS = (
    "evnt_key, CAST(violation_date AS VARCHAR) AS violation_date, violation_time, chg_law_cd, "
    "violation_code, veh_category, city_nm, rpt_owning_cmd, CAST(x_coord_cd AS BIGINT) AS x_coord_cd, "
    "CAST(y_coord_cd AS BIGINT) AS y_coord_cd, latitude, longitude, juris_cd, community_board, city_council, assembly, senate, nypd_precinct, "
    "neighborhood, source_dataset"
)


def year_columns(con: duckdb.DuckDBPyConnection, source_sql: str, year: int) -> tuple[dict, list[tuple]]:
    """One year's summonses from `source_sql`: the meta and the columns for pack()."""
    places = con.execute(f"""
        SELECT lat5, lon5, community_board, city_council, assembly, senate, nypd_precinct, neighborhood
        FROM ({source_sql})
        GROUP BY ALL
        ORDER BY lat5 NULLS FIRST, lon5 NULLS FIRST, community_board NULLS FIRST,
                 city_council NULLS FIRST, assembly NULLS FIRST, senate NULLS FIRST,
                 nypd_precinct NULLS FIRST, neighborhood NULLS FIRST
    """).fetchall()
    place_idx = {r: i for i, r in enumerate(places)}

    ntas = sorted({r[7] for r in places if r[7] is not None})
    nta_idx = {v: i + 1 for i, v in enumerate(ntas)}

    codes = con.execute(f"""
        SELECT CASE WHEN chg_law_cd IN ('NYC', 'NYCTRR') THEN 'NYC' ELSE coalesce(chg_law_cd, '') END AS law,
               coalesce(violation_code, '') AS code
        FROM ({source_sql})
        GROUP BY ALL
        ORDER BY 1, 2
    """).fetchall()
    code_idx = {r: i for i, r in enumerate(codes)}

    cmds = [r[0] for r in con.execute(f"""
        SELECT DISTINCT rpt_owning_cmd FROM ({source_sql}) WHERE rpt_owning_cmd IS NOT NULL ORDER BY 1
    """).fetchall()]
    cmd_idx = {v: i + 1 for i, v in enumerate(cmds)}

    rows = con.execute(f"""
        SELECT
            lat5, lon5, community_board, city_council, assembly, senate, nypd_precinct, neighborhood,
            month::INTEGER AS month,
            veh_category,
            CASE WHEN chg_law_cd IN ('NYC', 'NYCTRR') THEN 'NYC' ELSE coalesce(chg_law_cd, '') END AS law,
            coalesce(violation_code, '') AS code,
            rpt_owning_cmd,
            count(*)::INTEGER AS n,
            min(day(violation_date))::INTEGER AS dmin,
            max(day(violation_date))::INTEGER AS dmax
        FROM ({source_sql})
        GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13
    """).fetchall()

    # by place first, so the differences between places are small and gzip well
    rows.sort(key=lambda r: (place_idx[r[:8]], r[8], VEH_IDX[r[9]], code_idx[(r[10], r[11])], cmd_idx.get(r[12], 0)))

    col = lambda i, src=places: [r[i] or 0 for r in src]  # noqa: E731
    return {"year": int(year), "ntas": ntas, "codes": [list(c) for c in codes], "cmds": cmds}, [
        ("lat5", "i32", col(0), "differences"),
        ("lon5", "i32", col(1)),
        ("cb", "u16", col(2)),
        ("nta", "u16", [nta_idx.get(r[7], 0) for r in places]),
        ("cc", "u8", col(3)),
        ("asm", "u8", col(4)),
        ("sen", "u8", col(5)),
        ("pct", "u8", col(6)),
        ("place", "u32", [place_idx[r[:8]] for r in rows], "differences"),
        ("code", "u16", [code_idx[(r[10], r[11])] for r in rows]),
        ("n", "u16", [r[13] for r in rows]),
        ("month", "u8", [r[8] for r in rows]),
        ("veh", "u8", [VEH_IDX[r[9]] for r in rows]),
        ("cmd", "u8", [cmd_idx.get(r[12], 0) for r in rows]),
        ("dmin", "u8", [r[14] for r in rows]),
        ("dmax", "u8", [r[15] for r in rows]),
    ]


def encode_year(con: duckdb.DuckDBPyConnection, source_sql: str, year: int) -> bytes:
    """One year's summonses from `source_sql`, packed."""
    return pack(*year_columns(con, source_sql, year))


def pack_for_1_1(meta: dict, columns: list[tuple]) -> bytes:
    """The same year as BikeStat 1.1 reads it (BKS1), for a page that was open when 2.0 came: it asks for
    summons/<year>.bin, and without it shows the old total next to the new dates. The same columns in the same order;
    only the place of a row is the step from the row before. #45 takes it out."""
    col = {c[0]: c[2] for c in columns}
    n_places, n_rows = len(col["lat5"]), len(col["n"])
    head = json.dumps({"y": meta["year"], "nP": n_places, "nF": n_rows, **{k: meta[k] for k in ("ntas", "codes", "cmds")}}, separators=(",", ":")).encode()
    out = b"BKS1" + struct.pack("<I", len(head)) + head
    out += bytes(-len(out) % 4)
    for name, kind, values, *_ in columns:
        if name == "place":
            out += bytes(len(out) % 2)
            kind, values = "u16", [b - a for a, b in zip([0, *values], values)]
        out += struct.pack(f"<{len(values)}{ {'i32': 'i', 'u16': 'H', 'u8': 'B'}[kind] }", *values)
    return out


def write_year_files(con: duckdb.DuckDBPyConnection, source_sql: str, year: int, site: pathlib.Path) -> None:
    """Write `packed/summons-<year>.bin` and `summons/<year>.csv` under `site`, the published data folder, and for
    now `summons/<year>.bin` for pages of 1.1 that are still open (#45 says when they can go)."""
    cols = {r[0] for r in con.execute(f"DESCRIBE SELECT * FROM ({source_sql})").fetchall()}
    leaked = [c for c in cols if "plate" in c.lower() or c.lower() in PLATES]
    if leaked:
        raise SystemExit(f"year {year} has plate column(s) {leaked}; refusing to pack")
    for d in ("packed", "summons"):
        (site / d).mkdir(parents=True, exist_ok=True)
    (site / "packed" / f"summons-{year}.bin").write_bytes(pack(*(year_data := year_columns(con, source_sql, year))))
    (site / "summons" / f"{year}.bin").write_bytes(pack_for_1_1(*year_data))
    con.execute(f"""
        COPY (SELECT {DOWNLOAD_COLS} FROM ({source_sql}) ORDER BY violation_date, evnt_key)
        TO '{site / "summons" / f"{year}.csv"}' (HEADER, DELIMITER ',')
    """)
