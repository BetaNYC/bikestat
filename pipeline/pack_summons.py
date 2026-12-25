# /// script
# requires-python = ">=3.11"
# dependencies = ["duckdb>=1.1,<3"]
# ///
"""
Pack BikeStat's per-year summons tables into compact columnar binary cubes (`<year>.bin`)
for the browser's plain-JS query engine (no DuckDB-WASM needed) plus per-year CSV files
(`<year>.csv`) loaded lazily only when a visitor clicks "Download these summonses (CSV)".

Format `BKS1` (little-endian, 4-byte aligned typed arrays):
  0..4    magic b"BKS1"
  4..8    uint32 header_len
  8..     UTF-8 JSON header: {y, nP, nF, ntas, codes, cmds}
          padded with NUL bytes to a 4-byte boundary
  Places (length nP, sorted by lat5, lon5, districts):
    lat5  int32[nP]   (0 = unmapped / has_geom false)
    lon5  int32[nP]   (0 = unmapped / has_geom false)
    cb    uint16[nP]  (0 = null)
    nta   uint16[nP]  (0 = null, 1..len(ntas) -> ntas[v-1])
    cc    uint8[nP]   (0 = null)
    asm   uint8[nP]   (0 = null)
    sen   uint8[nP]   (0 = null)
    pct   uint8[nP]   (0 = null)
    padded to 2-byte boundary
  Facts (length nF, sorted by pt_id, month, veh, code, cmd):
    dpt   uint16[nF]  (delta-encoded pt_id: pt[0]=dpt[0], pt[i]=pt[i-1]+dpt[i])
    code  uint16[nF]  (index into header.codes)
    n     uint16[nF]  (exact summons count in bucket)
    month uint8[nF]   (1..12)
    veh   uint8[nF]   (0..4 in CATEGORIES order)
    cmd   uint8[nF]   (0 = null, 1..len(cmds) -> cmds[v-1])
    dmin  uint8[nF]   (min day-of-month 1..31)
    dmax  uint8[nF]   (max day-of-month 1..31)

Can be called by pipeline/build.py directly from an in-memory DuckDB table `summons`,
or run standalone to convert existing `site/static/data/summons/*.parquet` files.
"""
import argparse
import json
import pathlib
import struct
import sys

import duckdb

ROOT = pathlib.Path(__file__).resolve().parent.parent
DEFAULT_DIR = ROOT / "site/static/data/summons"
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


def encode_year(con: duckdb.DuckDBPyConnection, source_sql: str, year: int) -> bytes:
    """Encode one year's summons rows from `source_sql` into the BKS1 binary format."""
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

    # Sort by place index first so delta-encoded pt_id compresses tightly with gzip
    rows.sort(key=lambda r: (place_idx[r[:8]], r[8], VEH_IDX[r[9]], code_idx[(r[10], r[11])], cmd_idx.get(r[12], 0)))

    nP, nF = len(places), len(rows)
    if nP > 65535:
        raise ValueError(f"year {year}: {nP} distinct places exceeds uint16 limit")
    if len(codes) > 65535 or len(ntas) > 65534 or len(cmds) > 254:
        raise ValueError(f"year {year}: dictionary overflow (codes={len(codes)}, ntas={len(ntas)}, cmds={len(cmds)})")

    hdr = json.dumps(
        {"y": int(year), "nP": nP, "nF": nF, "ntas": ntas, "codes": [list(c) for c in codes], "cmds": cmds},
        separators=(",", ":"),
    ).encode("utf-8")
    pad1 = (4 - ((8 + len(hdr)) % 4)) % 4

    p_buf = b"".join([
        struct.pack(f"<{nP}i", *(r[0] if r[0] is not None else 0 for r in places)),
        struct.pack(f"<{nP}i", *(r[1] if r[1] is not None else 0 for r in places)),
        struct.pack(f"<{nP}H", *(r[2] or 0 for r in places)),
        struct.pack(f"<{nP}H", *(nta_idx.get(r[7], 0) for r in places)),
        struct.pack(f"<{nP}B", *(r[3] or 0 for r in places)),
        struct.pack(f"<{nP}B", *(r[4] or 0 for r in places)),
        struct.pack(f"<{nP}B", *(r[5] or 0 for r in places)),
        struct.pack(f"<{nP}B", *(r[6] or 0 for r in places)),
    ])
    pad2 = len(p_buf) % 2

    pts = [place_idx[r[:8]] for r in rows]
    dpts = [pts[0]] + [pts[i] - pts[i - 1] for i in range(1, nF)] if nF else []
    counts = [r[13] for r in rows]
    if counts and max(counts) > 65535:
        raise ValueError(f"year {year}: bucket count {max(counts)} exceeds uint16 limit")

    f_buf = b"".join([
        struct.pack(f"<{nF}H", *dpts),
        struct.pack(f"<{nF}H", *(code_idx[(r[10], r[11])] for r in rows)),
        struct.pack(f"<{nF}H", *counts),
        struct.pack(f"<{nF}B", *(r[8] for r in rows)),
        struct.pack(f"<{nF}B", *(VEH_IDX[r[9]] for r in rows)),
        struct.pack(f"<{nF}B", *(cmd_idx.get(r[12], 0) for r in rows)),
        struct.pack(f"<{nF}B", *(r[14] for r in rows)),
        struct.pack(f"<{nF}B", *(r[15] for r in rows)),
    ])
    return b"BKS1" + struct.pack("<I", len(hdr)) + hdr + (b"\x00" * pad1) + p_buf + (b"\x00" * pad2) + f_buf


def write_year_files(con: duckdb.DuckDBPyConnection, source_sql: str, year: int, out_dir: pathlib.Path, write_csv: bool = True) -> dict:
    """Write `<year>.bin` (and optionally `<year>.csv` for lazy CSV download) into `out_dir`."""
    cols = {r[0] for r in con.execute(f"DESCRIBE SELECT * FROM ({source_sql})").fetchall()}
    leaked = [c for c in PLATES if c in cols]
    if leaked:
        raise SystemExit(f"year {year} has plate column(s) {leaked}; refusing to pack")
    out_dir.mkdir(parents=True, exist_ok=True)
    blob = encode_year(con, source_sql, year)
    bin_path = out_dir / f"{year}.bin"
    bin_path.write_bytes(blob)
    info = {"bin_kb": round(len(blob) / 1e3, 1)}
    if write_csv:
        csv_path = out_dir / f"{year}.csv"
        con.execute(f"""
            COPY (SELECT {DOWNLOAD_COLS} FROM ({source_sql}) ORDER BY violation_date, evnt_key)
            TO '{csv_path}' (HEADER, DELIMITER ',')
        """)
        info["csv_kb"] = round(csv_path.stat().st_size / 1e3, 1)
    return info


def main() -> None:
    ap = argparse.ArgumentParser(description="Pack per-year summons Parquet files into BKS1 binary cubes + lazy CSV files.")
    ap.add_argument("summons_dir", nargs="?", type=pathlib.Path, default=DEFAULT_DIR)
    ap.add_argument("--no-csv", action="store_true", help="skip writing per-year CSV files")
    args = ap.parse_args()
    parquets = sorted(args.summons_dir.glob("*.parquet"))
    if not parquets:
        sys.exit(f"no *.parquet files in {args.summons_dir}")
    con = duckdb.connect()
    summary = {}
    for fp in parquets:
        year = int(fp.stem)
        summary[year] = write_year_files(con, f"SELECT * FROM read_parquet('{fp}')", year, args.summons_dir, write_csv=not args.no_csv)
    print(f"packed {len(summary)} year(s) in {args.summons_dir}: {summary}")


if __name__ == "__main__":
    main()
